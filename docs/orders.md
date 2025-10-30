# Order Management (post-payment)

Once a graphic tee order is paid, admins list and inspect orders, move them through fulfillment, issue full or partial refunds, and record returns. The interesting bit is a **two-phase reserve-then-execute refund**: concurrent partial refunds stay correct (row lock + live balance check) without holding a DB lock across the Stripe network call, and a **reconciliation sweep** repairs refunds interrupted by a crash. Every mutation appends to the order’s **event timeline** and writes an **audit log**.

Backend: [`backend/src/orders/orders.service.ts`](../backend/src/orders/orders.service.ts), [`backend/src/orders/orders.controller.ts`](../backend/src/orders/orders.controller.ts), [`backend/src/orders/refund-reconciliation.scheduler.ts`](../backend/src/orders/refund-reconciliation.scheduler.ts), [`backend/src/orders/order-maintenance.scheduler.ts`](../backend/src/orders/order-maintenance.scheduler.ts), [`backend/src/stripe/stripe.service.ts`](../backend/src/stripe/stripe.service.ts). Order creation and payment capture happen earlier — see [`checkout.md`](./checkout.md).

## Routes

`admin/*` routes require `@Roles(Role.ADMIN)`. Customer routes are `@Roles(Role.CUSTOMER, Role.ADMIN)` and scoped to the caller’s own orders.

| Method & path | Handler | Who | Purpose |
| --- | --- | --- | --- |
| `GET /admin/orders` | `findManyForAdmin` | ADMIN | Paginated list; filter by `status` / `customerId` / `search` (order number) |
| `GET /admin/orders/:id` | `findOneForAdmin` | ADMIN | Full detail (items, payments, refunds, returns, events, customer) |
| `PATCH /admin/orders/:id/status` | `updateStatus` | ADMIN | Move the order through the lifecycle |
| `POST /admin/orders/:id/refund` | `refund` | ADMIN | Full or partial refund (`amount?`, `reason?`) |
| `POST /admin/orders/:id/returns` | `createReturn` | ADMIN | Record an RMA against order items |
| `GET /orders` | `findManyForCustomer` | CUSTOMER/ADMIN | Caller’s own order history |
| `GET /orders/:id` | `findOneForCustomer` | CUSTOMER/ADMIN | Caller’s own order detail |

## List & detail (admin vs customer scoping)

- **Admin list** (`findManyForAdmin`) — builds `where` from `status`, `customerId`, and a case-insensitive `orderNumber` `contains` search; `findMany` + `count` in one `$transaction`, returned via `paginate(...)`. Rows include a `customer` summary and an `_count` of items.
- **Admin detail** (`findOneForAdmin`) — loads `ORDER_DETAIL_INCLUDE`: `items`, `payments`, `refunds`, `returns` (+ their items), `events` (newest first), `customer`. Missing → `404`.
- **Customer scoping** — `findManyForCustomer` calls the admin list helper with `customerId` **forced** to the caller’s `userId`, so nobody can widen the filter. `findOneForCustomer` uses `findFirst({ where: { id, customerId } })` (foreign id → `404`, not a leak) and a **narrower** include (`items`, `refunds`, `returns`, `events`) — no `payments`, no other-customer PII.

## Status transitions

`PATCH /admin/orders/:id/status` (`updateStatus`) sets `OrderStatus` from [`UpdateOrderStatusDto`](../backend/src/orders/dto/order.dto.ts) (`status`, optional `note`). Values: `PENDING`, `PAID`, `FULFILLED`, `COMPLETED`, `CANCELLED`.

The handler doesn’t enforce a rigid state machine — it sets a couple of side fields and records the change:

- **`fulfillmentStatus`** → `FULFILLED` when status is `FULFILLED` or `COMPLETED`; otherwise left alone.
- **`cancelledAt`** stamped when status becomes `CANCELLED`.
- A `STATUS_CHANGED` **order event** (`message` = note, or `Status changed to <status>`; `data: { status }`).
- An **audit log** `order.status_changed` with the actor and `{ status }`.
- Returns the full order via `ORDER_DETAIL_INCLUDE`.

```mermaid
stateDiagram-v2
  PENDING --> PAID: payment captured (webhook, see checkout.md)
  PENDING --> CANCELLED: expiry sweep / admin
  PAID --> FULFILLED: admin (fulfillmentStatus=FULFILLED)
  FULFILLED --> COMPLETED: admin (fulfillmentStatus=FULFILLED)
  PAID --> CANCELLED: admin (cancelledAt set)
```

> The `PENDING → PAID` edge belongs to the checkout webhook, not this route — see [`checkout.md`](./checkout.md). Refunds change `paymentStatus`, **not** `OrderStatus`.

## Refunds — two-phase reserve-then-execute

A naive “lock row, call Stripe, commit” would hold a DB lock across a network hop. Instead `refund` splits into **reserve** and **execute**: concurrent refunds serialize briefly on the lock, then see the updated balance, while Stripe runs with no lock held.

```mermaid
sequenceDiagram
  participant A as Admin
  participant API as OrdersService
  participant DB as Postgres
  participant S as Stripe
  A->>API: POST /admin/orders/:id/refund {amount?, reason?}
  rect rgb(235,245,255)
  note over API,DB: Phase 1 — reserveRefund (one transaction)
  API->>DB: SELECT refundedAmount,totalAmount,currency FROM orders WHERE id=:id FOR UPDATE
  API->>DB: find SUCCEEDED payment (needs providerRef)
  API->>API: amount = dto.amount ?? (total - refundedBefore); reject if <=0 or > remaining
  API->>DB: INSERT Refund(PENDING, idempotencyKey = refund:id:refundedBefore:amount)
  API->>DB: UPDATE orders SET refundedAmount += amount, paymentStatus = derived
  end
  rect rgb(235,255,235)
  note over API,S: Phase 2 — execute (no DB lock held)
  API->>S: refunds.create({payment_intent, amount, metadata.refundId}, {idempotencyKey})
  alt Stripe succeeds
    API->>DB: finalizeRefund — Refund SUCCEEDED + providerRef; event REFUND_ISSUED
    API->>DB: audit order.refunded {amount}
  else Stripe throws
    API->>DB: releaseRefund — refundedAmount -= amount; Refund FAILED + idempotencyKey=null; event REFUND_FAILED
    API-->>A: 400 "Refund failed at the payment provider"
  end
  end
```

### Phase 1 — `reserveRefund` (lock + balance check)

1. `SELECT "refundedAmount","totalAmount","currency" FROM "orders" WHERE "id"=:id FOR UPDATE` — pessimistic lock. Concurrent refunds on the same order **block here**, then read the already-bumped `refundedAmount`.
2. Need a `SUCCEEDED` payment with `providerRef` (PaymentIntent), else `400 No captured payment to refund`.
3. `amount = dto.amount ?? (total - refundedBefore)`. Reject if `amount <= 0` or `amount > remaining` → `400 Invalid refund amount`. Over-refund guard against the **live** locked balance.
4. Insert `Refund` `PENDING` with deterministic `idempotencyKey = refund:<orderId>:<refundedBefore>:<amount>`.
5. Bump `refundedAmount` and set `paymentStatus` via `refundPaymentStatus`. Commit — reservation is durable before Stripe.

### Phase 2 — execute, then finalize or release

- **`finalizeRefund`** (success) — flip `Refund` to `SUCCEEDED` with Stripe `providerRef`, append `REFUND_ISSUED`, then audit `order.refunded`.
- **`releaseRefund`** (Stripe threw) — re-lock `FOR UPDATE`, subtract `amount` from `refundedAmount` (clamped at 0), recompute `paymentStatus`, mark `Refund` `FAILED`, **null `idempotencyKey`**. Append `REFUND_FAILED`. Freeing the unique key lets an identical retry be inserted again instead of colliding (P2002).

### `refundPaymentStatus` helper

| Condition | `paymentStatus` |
| --- | --- |
| `refundedTotal <= 0` | `SUCCEEDED` (back to fully paid) |
| `0 < refundedTotal < total` | `PARTIALLY_REFUNDED` |
| `refundedTotal >= total` | `REFUNDED` |

### Stripe idempotency

`StripeService.refund` passes the reservation’s `idempotencyKey` as Stripe’s request key and stamps `metadata.refundId`. Retried creates become no-ops at Stripe; metadata lets reconciliation **match** an existing refund instead of blindly re-issuing.

## Refund reconciliation sweep

Crash between Phase 1 and Phase 2? You get a `PENDING` refund with `refundedAmount` already reserved. `reconcilePendingRefunds` (via `RefundReconciliationScheduler`) repairs it without double-refunding.

```mermaid
sequenceDiagram
  participant Cron as RefundReconciliationScheduler
  participant API as OrdersService
  participant S as Stripe
  Cron->>API: reconcilePendingRefunds() (every 5 min)
  API->>API: load Refunds status=PENDING AND createdAt < now-2min
  loop each pending refund (needs payment.providerRef + idempotencyKey)
    API->>S: findRefundByMetadata(paymentIntent, refund.id)
    alt found & succeeded
      API->>API: finalizeRefund (record it; do NOT re-issue)
    else found & failed/canceled
      API->>API: releaseRefund (give the funds back)
    else not found
      API->>S: refunds.create(... same idempotencyKey ...)
      API->>API: finalizeRefund
    end
  end
```

- **Cadence**: `@Cron(EVERY_5_MINUTES)`; only refunds older than `olderThanMs` (default 2 min) so an in-flight Phase 2 isn’t pre-empted. No-op when Stripe isn’t configured.
- **Re-entrancy**: `private running` boolean — overlapping ticks return immediately. Per-refund errors are caught and logged; the next sweep retries.
- **Matching, not replay**: `findRefundByMetadata` lists refunds on the PaymentIntent and matches `metadata.refundId`. Succeeded → record; failed/canceled → release; missing → idempotent create.

## Returns / RMA

`POST /admin/orders/:id/returns` (`createReturn`) records a return from [`CreateReturnDto`](../backend/src/orders/dto/order.dto.ts) (`items[] = { orderItemId, quantity>=1 }`, optional `reason`, `note`):

- Loads the order with `items`; missing → `404`.
- **Ownership check**: every `orderItemId` must belong to this order — else `400 Return references an item not on this order`.
- Creates `Return` (`REQUESTED` by default) with nested `ReturnItem` rows.
- Appends `RETURN_REQUESTED` and audits `order.return_requested` with `{ returnId }`.

A return is a **record only** — it doesn’t move money or restock tees by itself. Admins issue the matching refund on the refund route.

## Order event timeline & audit log

Two append-only trails, different audiences:

| | `OrderEvent` (`order_events`) | `AuditLog` (`audit_logs`) |
| --- | --- | --- |
| Scope | Per-order timeline (activity feed) | Operational record of admin actions |
| Key fields | `orderId`, `type`, `message`, `data` | `actorId`, `action`, `entityType`, `entityId`, `data` |
| Written by | every lifecycle step | admin-initiated mutations |
| Actor | not attributed | `actorId` = the admin |

Events from this module: `STATUS_CHANGED`, `REFUND_ISSUED`, `REFUND_FAILED`, `RETURN_REQUESTED` (plus `ORDER_CREATED` / `PAYMENT_SUCCEEDED` / `PAYMENT_FAILED` / `ORDER_EXPIRED` from checkout/maintenance — see [`checkout.md`](./checkout.md)). Audit actions: `order.status_changed`, `order.refunded`, `order.return_requested` via private `audit(...)`, `entityType: 'order'`. Detail queries return `events` newest-first.

## Concurrency & idempotency

| Scenario | Behavior |
| --- | --- |
| Concurrent partial refunds (same order) | Each `reserveRefund` takes `FOR UPDATE`; the second blocks, then validates against the bumped balance. Sum **can’t exceed** `totalAmount`. |
| Refund Stripe call fails | `releaseRefund` restores balance, marks `FAILED`, nulls `idempotencyKey`; `400` to caller. |
| Crash between reserve and execute | Left `PENDING`; 5-min sweep matches Stripe by `metadata.refundId` and finalizes or releases — never double-refunds. |
| Double-clicked refund (distinct reservations) | Each reservation lowers remaining under the lock; a second full refund finds nothing left. |
| Stripe retry of one `refunds.create` | Stripe `idempotencyKey` makes the retry a no-op. |
| Overlapping reconciliation / maintenance ticks | `private running` drops the overlapping run. |
| Customer requests another customer’s order | `customerId` forced server-side; foreign id → `404`. |

## Related

- Order creation, stock holds, payment capture → [`checkout.md`](./checkout.md).
- Roles/guards on `@Roles(Role.ADMIN)` routes → [`auth.md`](./auth.md).

## Order Fulfillment

Admins can transition orders through the following states:

`pending → processing → shipped → delivered`

Refunds and returns move orders to `refunded` or `return_requested`. The admin panel shows the full order timeline and allows manual status overrides with a note.

A scheduled job runs nightly to auto-close orders that have been in `delivered` status for more than 30 days.
