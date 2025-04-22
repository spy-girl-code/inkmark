# Checkout Flow

Checkout turns an active cart of graphic tees into a paid order through Stripe, with **atomic stock reservation**, **idempotency per cart**, and **exactly-once** payment capture. No Stripe keys? It degrades cleanly — a demo completion path keeps the flow clickable for local work.

Backend: [`backend/src/checkout`](../backend/src/checkout), [`backend/src/orders/orders.service.ts`](../backend/src/orders/orders.service.ts), [`backend/src/stripe`](../backend/src/stripe). Frontend: [`frontend/src/pages/store/checkout-page.tsx`](../frontend/src/pages/store/checkout-page.tsx).

## Happy path

```mermaid
sequenceDiagram
  participant U as Browser
  participant API as Backend
  participant DB as Postgres
  participant S as Stripe
  U->>API: POST /checkout {email, shippingAddress} (+ x-cart-token)
  API->>DB: resolve ACTIVE cart (user or guest)
  API->>DB: BEGIN — reserve stock per item (atomic), create Order(PENDING)+items+event
  API->>DB: create Payment row (REQUIRES_PAYMENT)
  API->>S: create PaymentIntent (idempotencyKey = pi:orderId)
  API->>DB: store PaymentIntent id on Payment
  API-->>U: {orderId, orderNumber, amount, clientSecret}
  U->>S: confirmPayment(clientSecret) via Stripe Elements
  S-->>API: webhook payment_intent.succeeded
  API->>DB: mark Order PAID, decrement stock, convert cart, log event
  U->>U: navigate to /order-confirmation
```

## Step by step

1. **Resolve the cart** (`CheckoutService.resolveCart`) — by `userId` if signed in, otherwise by `x-cart-token`. Missing identity or an empty cart → `400`. That guard stops a token-less request from latching onto some random cart.

2. **Idempotency check** — one order per cart (`Order.cartId` unique). If an order already exists, checkout **resumes** it (same order + client secret) instead of minting a duplicate. Already paid → rejected.

3. **Draft + reservation** (`OrdersService.createDraftFromCart`, one transaction):
   - Snapshot each cart line into an `OrderItem` (`productName`, `variantName`, `sku`, `unitAmount`, `quantity`) so renaming a drop later doesn’t rewrite history.
   - **Reserve stock atomically** per size/color variant: `reservedQuantity += qty WHERE inventoryQuantity - reservedQuantity >= qty`. Zero rows → out of stock, whole transaction rolls back (`400`). This is the real oversell guard for limited drops.
   - Create the `Order` (`PENDING` / `REQUIRES_PAYMENT`) with totals (today `total = subtotal`; tax/shipping columns exist but are 0) and an `ORDER_CREATED` event.

4. **Payment intent** (`CheckoutService.attachPaymentIntent`) — create a `Payment` row first (so a Stripe blip can’t strand an order with no payment record), then:
   - **Stripe configured** → PaymentIntent with idempotency key `pi:<orderId>`, store its id, return `client_secret`.
   - **Stripe not configured** → `clientSecret: null`; the storefront runs demo completion so you can still walk the path without keys.

5. **Pay on the client** — Stripe Elements + `confirmPayment(..., { redirect: 'if_required' })`. On success: clear cart token, invalidate cart query, route to confirmation.

6. **Confirm server-side via webhook** — only the webhook marks the order paid. The client never does that.

## Webhook & payment capture

`POST /checkout/webhook` verifies the Stripe signature against the **raw** body (`rawBody: true` in `main.ts`) and dispatches through `handleStripeEvent`:

```mermaid
sequenceDiagram
  participant S as Stripe
  participant API as Backend
  participant DB as Postgres
  S-->>API: payment_intent.succeeded
  API->>DB: seen this event id before? (webhook_events) — if yes, skip
  API->>DB: UPDATE order SET PAID WHERE paymentStatus<>SUCCEEDED AND status<>CANCELLED
  alt updated 1 row (first time)
    API->>DB: payment SUCCEEDED; decrement inventory & release reservation; cart CONVERTED; log event
    API->>API: track ORDER_PLACED
  else updated 0 rows (duplicate / cancelled)
    API->>DB: no-op
  end
  API->>DB: record webhook event id
```

- **Exactly-once**: one conditional `updateMany`; only the first delivery flips the order and runs side effects. Dupes no-op.
- **Dedup ledger**: `webhook_events` (unique `provider+eventId`) short-circuits repeats; we process before recording, so a crash just means a safe Stripe retry.
- **Stock conversion**: on capture, `inventoryQuantity -= qty` and `reservedQuantity -= qty` (clamped at 0) — the hold becomes a real sale of that tee size.
- **`payment_intent.payment_failed`** → `markPaymentFailed` flips payment/order to `FAILED` (guards out-of-order delivery); reservation stays until the expiry sweep.

## Inventory reservation lifecycle

```mermaid
stateDiagram-v2
  [*] --> Reserved: checkout draft (reservedQuantity += qty)
  Reserved --> Sold: payment succeeds (inventory -= qty, reserved -= qty)
  Reserved --> Released: expiry sweep (reserved -= qty, order CANCELLED)
  Sold --> [*]
  Released --> [*]
```

Available stock shoppers see is always `inventoryQuantity - reservedQuantity` (cart service and add-to-cart validation use the same formula).

## Stale order expiry

A scheduled sweep (`OrderMaintenanceScheduler`, every 5 min) cancels orders still `PENDING` / `REQUIRES_PAYMENT` past `ORDER_RESERVATION_TTL_MINUTES` (default 30):

- mark `CANCELLED`, stamp `cancelledAt`, **detach the cart** (`cartId = null`) so the shopper can check out again,
- **release** the reservation (`reservedQuantity -= qty`),
- log `ORDER_EXPIRED`,
- **cancel the Stripe PaymentIntent** so a late confirm can’t charge a dead order.

## Idempotency & failure handling

| Scenario | Behavior |
| --- | --- |
| Double-submit / refresh | Same cart → same order resumed (no duplicate order/charge). |
| Concurrent first checkout | Loser hits `cartId` unique (P2002) and resumes the winner’s order. |
| Stripe PaymentIntent create fails | Payment row already exists; resume recreates the intent (`pi:<orderId>`). |
| Duplicate `succeeded` webhook | Conditional update no-ops; dedup ledger short-circuits. |
| Out of stock at reservation | Transaction rolls back; `400`. |
| No Stripe keys (local dev) | `clientSecret: null` → demo completion; order + reservation still created. |

## Related

- Fulfillment, refunds, returns after payment → [`orders.md`](./orders.md).
- Building the cart and guest→user merge → [`cart.md`](./cart.md).

## Webhook Endpoint

`POST /api/checkout/webhook` receives Stripe events. The signature is verified with `STRIPE_WEBHOOK_SECRET` before any processing. Supported events:

- `payment_intent.succeeded` — captures the order, marks payment, decrements stock
- `payment_intent.payment_failed` — releases the stock hold and marks the order failed
- `charge.refunded` — records the refund and transitions order status

For local development: `stripe listen --forward-to localhost:4000/api/checkout/webhook`

## Idempotent Refunds

Stripe can deliver the same webhook more than once. The refund handler checks whether a `Refund` record already exists for the `charge.id` before writing. Duplicate events are acknowledged with a 200 and skipped silently — no double-credit.

All money values are stored and compared as integer cents (minor units) to avoid floating-point drift.
