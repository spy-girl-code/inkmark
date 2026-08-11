# Database Schema

Inkmark stores everything in **PostgreSQL** through **Prisma**. If you want the machine-readable truth, open [`backend/prisma/schema.prisma`](../backend/prisma/schema.prisma). This page is the human walkthrough — what’s in each table and how the pieces hang together for a graphic tee shop.

## Conventions

- **Identifiers** — every table gets a `uuid` primary key named `id`.
- **Money** — prices, totals, refunds: always **integer cents** (minor units) next to an ISO `currency` string. No floats on the money path, period.
- **Soft deletes** — anything that historical orders still need to point at gets a nullable `deletedAt` (`User`, `Category`, `Product`). Active queries filter `deletedAt IS NULL`.
- **`metadata` / `attributes`** — `Json` columns we leave open for AI facets, experiments, and integrations without a migration every time.
- **Snapshots** — order line items copy product/variant fields at purchase time, so last month’s tee order still looks right after you rename a drop or change a size chart.
- **Timestamps** — `createdAt` / `updatedAt` on anything mutable.

## Postgres extensions

| Extension | Used for |
| --- | --- |
| `citext` | Case-insensitive emails (`User.email`, `Order.email`). |
| `vector` (pgvector) | `Product.embedding` for “tees like this” semantic search. |

Two columns on `Product` sit outside Prisma’s type system: `searchVector` (`tsvector`, full-text, GIN) and `embedding` (`vector(384)`). Prisma maps them as `Unsupported(...)`; we read and write them with raw SQL.

## Enums

| Enum | Values |
| --- | --- |
| `Role` | `GUEST`, `CUSTOMER`, `ADMIN` |
| `UserStatus` | `ACTIVE`, `INVITED`, `SUSPENDED`, `DEACTIVATED` |
| `AuthProvider` | `CREDENTIALS`, `GOOGLE` |
| `ProductStatus` | `DRAFT`, `ACTIVE`, `ARCHIVED` |
| `AddressType` | `SHIPPING`, `BILLING` |
| `CartStatus` | `ACTIVE`, `CONVERTED`, `ABANDONED` |
| `OrderStatus` | `PENDING`, `PAID`, `FULFILLED`, `COMPLETED`, `CANCELLED` |
| `PaymentStatus` | `REQUIRES_PAYMENT`, `PROCESSING`, `SUCCEEDED`, `FAILED`, `REFUNDED`, `PARTIALLY_REFUNDED` |
| `FulfillmentStatus` | `UNFULFILLED`, `PARTIALLY_FULFILLED`, `FULFILLED` |
| `RefundStatus` | `PENDING`, `SUCCEEDED`, `FAILED` |
| `ReturnStatus` | `REQUESTED`, `APPROVED`, `REJECTED`, `RECEIVED`, `REFUNDED` |
| `VerificationPurpose` | `EMAIL_VERIFICATION`, `PASSWORD_RESET` |
| `AnalyticsEventType` | `PRODUCT_VIEWED`, `PRODUCT_SEARCHED`, `CART_ITEM_ADDED`, `CHECKOUT_STARTED`, `ORDER_PLACED` |

## Relationship overview

```mermaid
erDiagram
  User ||--o{ OAuthAccount : has
  User ||--o{ RefreshToken : has
  User ||--o{ VerificationToken : has
  User ||--o{ Address : has
  User ||--o{ Cart : owns
  User ||--o{ Order : places
  User ||--o{ ProductReview : writes

  Category ||--o{ Category : parent_of
  Category ||--o{ Product : contains
  Product ||--o{ ProductImage : has
  Product ||--o{ ProductVariant : has
  Product ||--o{ ProductReview : has

  Cart ||--o{ CartItem : has
  ProductVariant ||--o{ CartItem : in
  Cart ||--o| Order : converts_to

  Order ||--o{ OrderItem : has
  Order ||--o{ Payment : has
  Order ||--o{ Refund : has
  Order ||--o{ Return : has
  Order ||--o{ OrderEvent : logs
  ProductVariant ||--o{ OrderItem : snapshot_of
  Payment ||--o{ Refund : refunded_by
  Return ||--o{ ReturnItem : has
  OrderItem ||--o{ ReturnItem : returned_as
```

---

## Identity & auth

### `users`
One table for customers and admins — the auth principal plus profile.

| Field | Type | Notes |
| --- | --- | --- |
| `id` | uuid (PK) | |
| `email` | citext, unique | Case-insensitive. |
| `passwordHash` | string? | Null for OAuth-only accounts (argon2id when set). |
| `role` | `Role` | Defaults to `CUSTOMER`; `ADMIN` for staff. `GUEST` is “not signed in,” not a row. |
| `status` | `UserStatus` | `INVITED` until email verified; admins can `SUSPEND` / `DEACTIVATE`. |
| `firstName`, `lastName`, `phone`, `avatarUrl` | string? | Profile bits. |
| `emailVerifiedAt`, `lastLoginAt` | datetime? | |
| `metadata` | json | |
| `deletedAt` | datetime? | Soft delete. |

Relations: `oauthAccounts`, `refreshTokens`, `verificationTokens`, `addresses`, `carts`, `orders`, `reviews`, `auditLogs` (as actor). Indexes: `(role, status)`, `(deletedAt)`.

### `oauth_accounts`
Ties a `User` to Google (or another provider). Unique on `(provider, providerAccountId)`. Cascades when the user goes away.

### `refresh_tokens`
Long-lived **opaque** session tokens. We only store the SHA-256 `tokenHash`. Rotation tracks via `replacedById`; replaying a revoked token burns the whole lineage (theft detection). Also: `userAgent`, `ipAddress`, `expiresAt`, `revokedAt`. Cascades on user delete.

### `verification_tokens`
Single-use, expiring, hashed. `purpose` is `EMAIL_VERIFICATION` or `PASSWORD_RESET`. `consumedAt` marks redemption; consumption is atomic so two tabs can’t both succeed.

### `addresses`
Shipping/billing rows (`type`, `isDefault`, name + lines + city/region/postal/country). `SetNull` on user delete so an old order’s address reference can survive.

---

## Catalog

### `categories`
A self-referencing tree (`parentId` → `children`) — think department → “oversized tees” → “collaboration drops.” Fields: `name`, unique `slug`, `description`, `imageUrl`, `position`, `isActive`, `metadata`, soft `deletedAt`. Indexes: `(parentId)`, `(isActive)`.

### `products`
The catalog entry for a graphic tee (or related apparel). Pricing lives on variants (size / color / fit), not on the product row itself. Seed data fills this with streetwear drops; the table stays generic.

| Field | Type | Notes |
| --- | --- | --- |
| `id` | uuid (PK) | |
| `name`, `slug` (unique), `description`, `brand` | | `slug` gets a random suffix so collisions don’t bite. |
| `status` | `ProductStatus` | `DRAFT` / `ACTIVE` / `ARCHIVED`. |
| `categoryId` | uuid? | `SetNull` if the category is removed. |
| `attributes` | json | Facets like color, fit, print style — feeds search & AI. |
| `metadata` | json | |
| `publishedAt` | datetime? | |
| `searchVector` | tsvector* | Full-text vector, kept fresh by the indexing worker. GIN-indexed. |
| `embedding` | vector(384)* | Semantic embedding (bge-small family). |
| `embeddingModel`, `indexedAt` | | Where the last index/embed came from. |
| `deletedAt` | datetime? | Soft delete / archive. |

\*Non-Prisma-typed; raw SQL. Relations: `images`, `variants`, `reviews`. Indexes: `(status)`, `(categoryId)`, `(deletedAt)`, GIN on `searchVector`.

### `product_images`
Gallery per tee (`url`, `alt`, `position`). Cascades when the product is deleted.

### `product_variants`
The actual SKU you add to a cart — typically size, color, or fit for a graphic tee.

| Field | Type | Notes |
| --- | --- | --- |
| `sku` | string, unique | |
| `name` | string | e.g. `"Black / L"`, `"Oversized / M"`. |
| `priceAmount` | int | Minor units. |
| `compareAtAmount` | int? | Strike-through / sale reference. |
| `currency` | string | |
| `inventoryQuantity` | int | Units on hand. |
| `reservedQuantity` | int | Held by unpaid checkouts; **available = inventory − reserved**. |
| `weightGrams`, `barcode` | | |
| `options` | json | e.g. `{ "size": "L", "color": "Black" }`. |
| `isActive` | bool | |

Relations: `cartItems`, `orderItems`. Index: `(productId)`.

### `product_reviews`
Star rating plus optional `title` / `body` from a `User` (`SetNull` if the author is removed). `metadata` is reserved for moderation / sentiment later.

---

## Cart & checkout

### `carts`
Belongs to **either** a signed-in `User` (`userId`) **or** an anonymous guest (unique `guestToken`). Status is `ACTIVE` / `CONVERTED` / `ABANDONED`, plus `currency` and `metadata`. At most one `order` (1:1 via `Order.cartId`).

### `cart_items`
One row per variant in a cart. Unique on `(cartId, variantId)`. Holds `quantity` and `unitAmount` (price captured when added; reconciled at checkout). `Restrict` on variant delete so you can’t yank a SKU out from under an open cart.

---

## Orders, payments & fulfillment

### `orders`
The order aggregate. Three status axes move independently:

| Field | Type | Notes |
| --- | --- | --- |
| `orderNumber` | string, unique | Human-friendly (`ORD-…`). |
| `customerId` | uuid? | `SetNull` — guest checkouts have none; `email` is always set (citext). |
| `cartId` | uuid?, unique | Source cart (cleared on expiry so the cart can be reused). |
| `status` | `OrderStatus` | PENDING → PAID → FULFILLED → COMPLETED (or CANCELLED). |
| `paymentStatus` | `PaymentStatus` | |
| `fulfillmentStatus` | `FulfillmentStatus` | |
| `subtotalAmount`, `discountAmount`, `taxAmount`, `shippingAmount`, `totalAmount`, `refundedAmount` | int | All minor units. |
| `shippingAddress`, `billingAddress` | json? | Snapshotted at checkout. |
| `customerNote`, `metadata` | | |
| `placedAt`, `cancelledAt` | datetime? | |

Relations: `items`, `payments`, `refunds`, `returns`, `events`. Indexes: `(customerId)`, `(status)`, `(paymentStatus)`, `(createdAt)`.

### `order_items`
Immutable line snapshot: `productName`, `variantName`, `sku`, `unitAmount`, `quantity`, `totalAmount`. Keeps a nullable `variantId` (`SetNull`) for analytics without tying history to the live catalog.

### `payments`
A payment attempt on an order. `provider` (default `stripe`), unique `providerRef` (Stripe PaymentIntent id), `status`, `amount`, `currency`. An order can have several (retries). Cascades on order delete.

### `refunds`
A refund against a payment/order. `amount`, `reason`, `status`, unique `providerRef` (Stripe refund id) and unique `idempotencyKey` (guards retries; cleared on failure so you can try again). Indexes: `(orderId)`, `(status)`.

### `returns` / `return_items`
An RMA (`ReturnStatus`, `reason`, `note`) with per-line `return_items` pointing at `order_items` and a `quantity`. `Restrict` on the order item so a returned line can’t disappear.

### `order_events`
Append-only timeline (`type`, `message`, `data`). Feeds the admin activity view and is handy grounding for the AI assistant. Cascades on order delete.

---

## Operational & AI signal

### `audit_logs`
Who did what in admin: `actor` (`User`, `SetNull`), `action`, `entityType`, `entityId`, `data`. Indexes: `(entityType, entityId)`, `(actorId)`.

### `analytics_events`
Append-only **behavioral stream** for recommendations and personalization. Intentionally **decoupled** (scalar `userId` / `productId` / `variantId`, **no FKs**) so deleting a tee doesn’t erase its view history, and you can export to a warehouse cleanly. `type` (`AnalyticsEventType`), `anonymousId`, `sessionId`, `data`. Indexes: `(type, createdAt)`, `(userId)`, `(productId)`, `(anonymousId)`.

### `webhook_events`
Dedup ledger for inbound provider webhooks. Unique `(provider, eventId)` turns Stripe’s at-least-once delivery into exactly-once handling on our side.

---

## AI-readiness summary

The schema leaves room for AI without a rewrite:

- `Product.embedding` (`vector(384)`) + pgvector → semantic search & “you might also like” (ANN index via [`backend/prisma/sql/ai-indexes.sql`](../backend/prisma/sql/ai-indexes.sql)).
- `Product.searchVector` (`tsvector`, GIN) → ranked keyword search / fallback when embeddings are off.
- `analytics_events` → behavioral signal for personalization.
- `order_events` + `audit_logs` → history agents and auditors can ground on.
- `metadata` / `attributes` Json columns → schema-free extension points across entities.

## Key Relations

- `Product` has many `ProductVariant` (size/colour combinations, each with its own stock count)
- `Order` has many `OrderItem` linked to specific `ProductVariant` records
- `CartItem` links a session token to a `ProductVariant` with a quantity
- `User` has roles `GUEST | CUSTOMER | ADMIN` stored as a Postgres enum

See the full Prisma schema in `backend/prisma/schema.prisma`.
