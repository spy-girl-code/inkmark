# Background Jobs, Schedulers, Analytics & Observability

Everything that runs *outside* a request/response: the **job queue** (email + catalog indexing, with an inline fallback so work never drops when Redis is missing), the **cron schedulers** that sweep stale tee-order holds and pending refunds, the **analytics event stream**, and the **observability** stack (structured logging, health probes, Sentry).

Backend: [`backend/src/jobs`](../backend/src/jobs), [`backend/src/orders`](../backend/src/orders), [`backend/src/analytics`](../backend/src/analytics), [`backend/src/observability`](../backend/src/observability), [`backend/src/health`](../backend/src/health). Wired in [`backend/src/app.module.ts`](../backend/src/app.module.ts) and bootstrapped in [`backend/src/main.ts`](../backend/src/main.ts).

## Queue architecture

Two BullMQ queues sit behind one producer surface. Important design choice: **the queue is optional**. When `QUEUE_ENABLED=false` (or Redis is simply down), the producer runs work **inline** in-process — verification emails still go out, and newly authored tees still get indexed.

| Queue | Constant | Jobs | Worker | Inline fallback |
| --- | --- | --- | --- | --- |
| `email` | `EMAIL_QUEUE` | `verification`, `password-reset` | `EmailProcessor` | `MailService.send*` |
| `catalog-index` | `CATALOG_INDEX_QUEUE` | `reindex` | `CatalogIndexProcessor` | `IndexingService.reindexProduct` |

Constants, the `QUEUE_ENABLED` switch, and Redis URL parsing live in [`queue.constants.ts`](../backend/src/jobs/queue.constants.ts).

### Conditional wiring

[`JobsModule`](../backend/src/jobs/jobs.module.ts) is `@Global` and uses `static register(): DynamicModule` so BullMQ only loads when enabled:

- `JobsService` and `IndexingService` are **always** registered and exported; `AiModule` is always imported (the indexer needs `EmbeddingService`).
- Only when `isQueueEnabled()` is true does it add `BullModule.forRootAsync` (Redis), `BullModule.registerQueue(...)` for both queues, and the two `@Processor` workers.
- `redisConnectionFromUrl` parses `REDIS_URL` into host/port/user/password, picks the **db index** from the path, and enables **TLS** for `rediss:`.

### Producers vs. workers, and the inline fallback

[`JobsService`](../backend/src/jobs/jobs.service.ts) is the single producer. Queues inject with `@Optional() @InjectQueue(...)`, so when queues were never registered the constructor params are `undefined` instead of a boot failure. Every public method funnels into `dispatch(queue, jobName, data, inline)`:

```ts
private async dispatch(queue, jobName, data, inline) {
  if (queue) {
    try {
      await queue.add(jobName, data, {
        attempts: 5,
        backoff: { type: 'exponential', delay: 2000 },
        removeOnComplete: 1000, removeOnFail: 5000,
      });
      return;
    } catch (error) {
      this.logger.warn(`Enqueue of "${jobName}" failed, running inline: ...`);
    }
  }
  await inline();   // queue unbound OR enqueue threw → do the work now
}
```

Work runs inline in **two** cases: queue unbound (disabled), or `queue.add` throws (Redis blip). Enqueued jobs retry up to **5×** with exponential backoff and trim completed/failed sets.

```mermaid
flowchart TD
  P["Caller<br/>(AuthService, ProductsService)"] --> J["JobsService.dispatch()"]
  J -->|"queue bound?"| Q{"@Optional queue<br/>injected?"}
  Q -->|"yes"| ADD["queue.add(job, ...)"]
  ADD -->|"ok"| W["Worker (WorkerHost.process)<br/>EmailProcessor / CatalogIndexProcessor"]
  ADD -->|"throws"| INLINE
  Q -->|"no (QUEUE_ENABLED=false)"| INLINE["inline(): run MailService / IndexingService now"]
  W --> DONE["side effect performed"]
  INLINE --> DONE
```

Producer call sites:

- **Email** — [`auth.service.ts`](../backend/src/auth/auth.service.ts) calls `sendVerificationEmail` (register/resend) and `sendPasswordResetEmail` (forgot-password). See [`auth.md`](./auth.md).
- **Reindex** — [`products.service.ts`](../backend/src/products/products.service.ts) calls `reindexProduct` after create/update so tee search stays fresh. See [`catalog.md`](./catalog.md).

### What the indexer does

[`IndexingService`](../backend/src/jobs/indexing.service.ts) recomputes the weighted full-text `searchVector` for a product (name `A` > brand `B` > description `C`, stamps `indexedAt`) and regenerates its semantic embedding via `EmbeddingService.embedProduct` when a model is configured. `reindexAll()` rebuilds every non-deleted product’s vector and (if embeddings are on) re-embeds each — for bulk backfills after you dump a new drop into the catalog.

## Cron schedulers

[`ScheduleModule.forRoot()`](../backend/src/app.module.ts) (`@nestjs/schedule`) enables `@Cron` jobs. Both order schedulers run **every 5 minutes**, register in [`orders.module.ts`](../backend/src/orders/orders.module.ts), and share a defensive shape: `private running` **re-entrancy guard** so a slow sweep never overlaps itself, plus `try/catch/finally` so failures log and the guard always resets.

| Scheduler | Cadence | Calls | What it does |
| --- | --- | --- | --- |
| [`OrderMaintenanceScheduler`](../backend/src/orders/order-maintenance.scheduler.ts) | every 5 min | `OrdersService.expireStalePendingOrders(ttl)` | Cancels orders still `PENDING`/`REQUIRES_PAYMENT` past `ORDER_RESERVATION_TTL_MINUTES` (default 30), releasing size holds and cancelling the Stripe intent. |
| [`RefundReconciliationScheduler`](../backend/src/orders/refund-reconciliation.scheduler.ts) | every 5 min | `OrdersService.reconcilePendingRefunds()` | Reconciles `PENDING` refunds against Stripe by metadata (not blind replay) so an already-issued refund is recorded, not double-issued. No-op without Stripe. |

Maintenance reads TTL from config (`getOrThrow('checkout').reservationTtlMinutes`) each run. Expiry details: [`checkout.md`](./checkout.md#stale-order-expiry). Refund details: [`orders.md`](./orders.md).

## Analytics event stream

An append-only behavioral stream for (future) recommendation/personalization and warehouse export. Defining guarantee: **tracking is best-effort and never throws** — a failed insert is swallowed with a warning so it can’t break the checkout that emitted it.

[`AnalyticsService.track`](../backend/src/analytics/analytics.service.ts) wraps `analyticsEvent.create` in `try/catch`; on error it only `logger.warn`s.

### Ingestion

Events arrive two ways:

1. **HTTP ingest** — `POST /events` ([`analytics.controller.ts`](../backend/src/analytics/analytics.controller.ts)) is `@Public`, so the storefront can post anonymously. It still reads `@CurrentUser()` (global `JwtAuthGuard` attaches a decoded user on public routes when a valid token is present), so signed-in shoppers get `userId` stamped **server-side**. Frontend [`frontend/src/lib/analytics.ts`](../frontend/src/lib/analytics.ts) `trackEvent` is fire-and-forget (`.catch(() => undefined)`) with a `localStorage` `anonymousId`; [`product-detail-page.tsx`](../frontend/src/pages/store/product-detail-page.tsx) emits `PRODUCT_VIEWED`.
2. **Server-side emit** — backend flows call `AnalyticsService.track` directly at meaningful transitions (no HTTP round-trip).

```mermaid
flowchart LR
  FE["Storefront trackEvent()"] -->|"POST /events (@Public)"| C["AnalyticsController.ingest"]
  C -->|"+ userId from optional auth"| T["AnalyticsService.track"]
  CART["CartService.addItem"] -->|"CART_ITEM_ADDED"| T
  CHK["CheckoutService"] -->|"CHECKOUT_STARTED"| T
  ORD["OrdersService (webhook paid)"] -->|"ORDER_PLACED"| T
  T -->|"best-effort insert"| DB[("analytics_events")]
  T -. "on failure" .-> LOG["logger.warn (never throws)"]
```

### Event types

`AnalyticsEventType` ([`schema.prisma`](../backend/prisma/schema.prisma)):

| Type | Emitted from | Notes |
| --- | --- | --- |
| `PRODUCT_VIEWED` | storefront `product-detail-page.tsx` | client-side, anonymous-friendly |
| `PRODUCT_SEARCHED` | (reserved) | enum value defined; emit point for storefront/search |
| `CART_ITEM_ADDED` | [`cart.service.ts`](../backend/src/cart/cart.service.ts) | carries `productId`, `variantId`, `{ quantity }` |
| `CHECKOUT_STARTED` | [`checkout.service.ts`](../backend/src/checkout/checkout.service.ts) | `{ orderId, amount }` |
| `ORDER_PLACED` | [`orders.service.ts`](../backend/src/orders/orders.service.ts) | only after webhook captures payment (`placed === true`) |

### Decoupled, append-only design

[`AnalyticsEvent`](../backend/prisma/schema.prisma) holds **scalar references with no foreign keys** (`userId`, `anonymousId`, `sessionId`, `productId`, `variantId`, plus free-form `data` JSON). Deliberate: events **survive entity deletion** (archiving a tee never cascades away its view history) and the table can stream to a warehouse without join-time coupling. Indexed on `(type, createdAt)`, `userId`, `productId`, and `anonymousId`. `AnalyticsModule` is `@Global` so any module can inject the service.

## Observability

### Structured logging + request correlation

[`logger.module.ts`](../backend/src/observability/logger.module.ts) configures `nestjs-pino`. [`main.ts`](../backend/src/main.ts) boots with `bufferLogs: true` and `app.useLogger(app.get(Logger))` so Nest’s own startup logs flow through pino too.

- **`x-request-id` propagation** — `genReqId` reuses an inbound `x-request-id` or mints a `randomUUID()`, **echoes it on the response**, and attaches it to every log line for that request.
- **Redaction** — `req.headers.authorization`, `req.headers.cookie`, and response `set-cookie` are stripped so credentials never land in logs.
- **Level** from `LOG_LEVEL` (default `info`); `autoLogging` records each HTTP request.
- **Dev ergonomics** — outside production, `pino-pretty` (single-line, colorized); in production, raw JSON for aggregators.

### Health & readiness

[`HealthController`](../backend/src/health/health.controller.ts) exposes two `@Public` endpoints (`@nestjs/terminus`):

| Path | Type | Checks | Healthy | Unhealthy |
| --- | --- | --- | --- | --- |
| `GET /health` | liveness | none — `{ status: 'ok' }` | `200` | (only down if the process is dead) |
| `GET /health/ready` | readiness | `database` always; `redis` only when `redis.enabled` | `200` | `503` |

- [`DatabaseHealthIndicator`](../backend/src/health/database.health.ts) runs `SELECT 1` via Prisma.
- [`RedisHealthIndicator`](../backend/src/health/redis.health.ts) opens a short-lived `ioredis` client (lazy connect, 2 s timeout) and `ping`s — **only** on the readiness check when Redis is enabled, so a queue-less deploy still reports ready.

Liveness = “process is up”; readiness = “dependencies are reachable.”

### Error reporting (Sentry)

[`sentry.ts`](../backend/src/observability/sentry.ts) `initSentry()` runs **first** in `bootstrap()`. No-op unless `SENTRY_DSN` is set; when configured it initializes `@sentry/node` with `NODE_ENV` and a 10% `tracesSampleRate`. `captureException` is exported for manual reporting.

## Environment variables

| Var | Default | Used by | Effect |
| --- | --- | --- | --- |
| `QUEUE_ENABLED` | `true` | `JobsModule`, `redis.enabled`, readiness | `false` disables BullMQ → all jobs run inline; drops Redis from readiness. |
| `REDIS_URL` | `redis://localhost:6379` | `redisConnectionFromUrl`, `RedisHealthIndicator` | Queue/health connection. `rediss://` enables TLS; URL path selects db index. |
| `ORDER_RESERVATION_TTL_MINUTES` | `30` | `OrderMaintenanceScheduler` | Age past which a `PENDING` order expires and its size hold is released. |
| `LOG_LEVEL` | `info` | pino logger | Minimum log level. |
| `SENTRY_DSN` | _(unset)_ | `initSentry` | Enables Sentry error/trace reporting when present. |

## Related

- Checkout, stock reservation, stale-order expiry → [`checkout.md`](./checkout.md).
- Order lifecycle, refunds, refund reconciliation → [`orders.md`](./orders.md).
- Product search vectors and embeddings from the catalog-index queue → [`catalog.md`](./catalog.md).

## BullMQ

Set `QUEUE_ENABLED=true` and point `REDIS_URL` at a running Redis instance to enable the BullMQ job queue. Two queues are used:

- `email` — transactional emails (verification, password reset, order confirmation)
- `catalog-index` — triggers a semantic re-index of the product catalog after bulk changes

With `QUEUE_ENABLED=false` (the default) both processors run inline and synchronously — useful for development without Redis.
