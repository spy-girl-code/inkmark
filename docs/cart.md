# Cart Flow

Before checkout, shoppers fill a cart. Inkmark uses a **dual-identity** setup: a signed-in customer’s cart keys off `userId`, while an anonymous browser gets an **opaque guest token** on the `x-cart-token` header. Cart routes are `@Public()`, so guests and customers hit the same endpoints — the server prefers the JWT when it’s there, otherwise it falls back to the guest token. Carts are created **lazily** on first add, and a guest cart **merges into the user cart** on sign-in so nothing in the bag gets lost.

Backend: [`backend/src/cart`](../backend/src/cart). Frontend: [`frontend/src/hooks/use-cart.ts`](../frontend/src/hooks/use-cart.ts), [`frontend/src/lib/cart-token.ts`](../frontend/src/lib/cart-token.ts), [`frontend/src/lib/api.ts`](../frontend/src/lib/api.ts), [`frontend/src/pages/store/cart-page.tsx`](../frontend/src/pages/store/cart-page.tsx).

## Identity model

Every cart request resolves to a `CartContext` of **either** a `userId` **or** a `guestToken` ([`cart.service.ts`](../backend/src/cart/cart.service.ts)). The controller builds that context: valid JWT → `{ userId }` (guest header ignored); otherwise `{ guestToken }` from the header ([`cart.controller.ts`](../backend/src/cart/cart.controller.ts)).

| Identity | Key | Where the key lives | How it travels |
| --- | --- | --- | --- |
| **Customer** | `Cart.userId` | server-side (the account) | `Authorization: Bearer` JWT |
| **Guest** | `Cart.guestToken` | `localStorage['inkmark_cart_token']` | `x-cart-token` header |

- Guest token: opaque CSPRNG (`generateOpaqueToken(24)`), minted when a guest’s first tee lands in a cart, returned as `token` on the serialized cart.
- Frontend stores it under `inkmark_cart_token` ([`cart-token.ts`](../frontend/src/lib/cart-token.ts)). An axios **request interceptor** attaches `x-cart-token` on every call ([`api.ts`](../frontend/src/lib/api.ts)). `useCart` and mutations call `setCartToken` whenever a response includes `token`.

## Endpoints

All routes are `@Public()` ([`cart.controller.ts`](../backend/src/cart/cart.controller.ts)). Each accepts an optional `x-cart-token` (except `merge`, which needs auth).

| Method | Path | Purpose | Service method |
| --- | --- | --- | --- |
| `GET` | `/cart` | Fetch the active cart (or `null`) | `getCart` |
| `POST` | `/cart/items` | Add a variant / bump its quantity | `addItem` |
| `PATCH` | `/cart/items/:id` | Set a line’s quantity (`0` deletes) | `updateItem` |
| `DELETE` | `/cart/items/:id` | Remove a line | `removeItem` |
| `POST` | `/cart/merge` | Fold guest cart into user cart (**auth required**) | `mergeGuestCartIntoUser` |

DTOs ([`cart.dto.ts`](../backend/src/cart/dto/cart.dto.ts)): `AddCartItemDto` wants a UUID `variantId` and integer `quantity >= 1`; `UpdateCartItemDto` wants `quantity >= 0` (0 = delete). Path `:id` goes through `ParseUUIDPipe`.

## Lazy creation & add-to-cart

No cart row until the first add. `addItem` checks the variant and stock, then `resolveOrCreateCart` returns the existing `ACTIVE` cart or **creates** one — `{ userId }` for customers, `{ guestToken }` for guests (minting a token if needed).

```mermaid
sequenceDiagram
  participant U as Browser
  participant API as Backend
  participant DB as Postgres
  U->>API: POST /cart/items {variantId, quantity} (+ x-cart-token if guest)
  API->>DB: find variant WHERE id AND isActive
  API->>API: reject if missing (404) or inventory-reserved < qty (400)
  API->>DB: resolveOrCreateCart (ACTIVE user/guest cart, else create)
  API->>DB: upsert cartItem on (cartId, variantId)
  API->>API: analytics.track CART_ITEM_ADDED
  API-->>U: serialized cart (incl. token for guests)
  U->>U: setCartToken(cart.token) → localStorage
```

What `addItem` does ([`cart.service.ts`](../backend/src/cart/cart.service.ts)):

1. **Variant must be active** — otherwise `404 Product variant not found`.
2. **Availability check** — `inventoryQuantity - reservedQuantity < quantity` → `400 Not enough inventory available`. See [Availability vs reservation](#availability-vs-reservation).
3. **Resolve or create** the cart for this identity.
4. **Upsert the line** on `(cartId, variantId)` — create or `increment`. Either way `unitAmount` snapshots the variant’s current `priceAmount`.
5. **Track** `CART_ITEM_ADDED` (with `userId` / `anonymousId`, product, variant, quantity).
6. Return the re-serialized cart.

## Quantity semantics

| Operation | Behavior |
| --- | --- |
| Add an existing variant | Quantity is **incremented** (upsert update branch). |
| `PATCH .../:id` with `quantity > 0` | Quantity is **set** to that absolute value. |
| `PATCH .../:id` with `quantity = 0` | The line is **deleted**. |
| `DELETE .../:id` | The line is **deleted** (`deleteMany` scoped to the cart). |

`updateItem` / `removeItem` call `requireActiveCart` first (404 if none) and scope lookups to that cart, so you can’t mutate someone else’s line by guessing an id. The cart UI ([`cart-page.tsx`](../frontend/src/pages/store/cart-page.tsx)) uses +/- (floored at 1) and a remove button wired to those mutations.

## Availability vs reservation

The add-to-cart stock check is **advisory**: `available = inventoryQuantity - reservedQuantity`. That number also shows up per line as `availableQuantity`. It helps shoppers early, but it does **not** hold inventory — nothing is reserved when a tee hits the cart.

The real oversell guard is at **checkout**: a conditional `reservedQuantity += qty WHERE inventoryQuantity - reservedQuantity >= qty`. Zero rows updated → transaction rolls back. Two guests can both bag the last Medium; only the first checkout wins. Full reservation lifecycle: [`checkout.md`](./checkout.md).

## Serialized cart shape

`serialize` ([`cart.service.ts`](../backend/src/cart/cart.service.ts)) is what every cart endpoint returns. Items sort by `createdAt asc`; each joins variant → product → first image.

```jsonc
{
  "id": "cart-uuid",
  "token": "<guestToken or null for a user cart>",
  "currency": "usd",
  "items": [
    {
      "id": "cartItem-uuid",
      "variantId": "variant-uuid",
      "quantity": 2,
      "unitAmount": 4500,          // snapshot price (minor units)
      "lineTotal": 9000,           // unitAmount * quantity
      "name": "Product name",
      "variantName": "Variant name",
      "sku": "SKU-123",
      "imageUrl": "https://… or null",
      "availableQuantity": 7       // inventoryQuantity - reservedQuantity
    }
  ],
  "subtotal": 9000,                // Σ lineTotal
  "itemCount": 2                   // Σ quantity
}
```

- `token` is the cart’s `guestToken` — set for guests (client persists it), `null` for user carts.
- `GET /cart` returns `null` when there’s no `ACTIVE` cart for that identity.

## Guest → user cart merge

When a guest signs in, their bag folds into the account cart:

- **Credential login** — `AuthService` calls `mergeGuestCartIntoUser` during `POST /auth/login` (see [`auth.md`](./auth.md)).
- **After OAuth** — Google’s redirect can’t carry `x-cart-token`, so the frontend hits `POST /cart/merge` once the session is back on `/auth/callback`. Unauthenticated → 401; no guest token → no-op.

```mermaid
sequenceDiagram
  participant U as Browser
  participant API as Backend
  participant DB as Postgres
  U->>API: POST /cart/merge (Bearer JWT + x-cart-token)
  API->>DB: find guest cart WHERE guestToken AND status=ACTIVE
  alt no guest cart or it's empty
    API-->>U: user cart unchanged
  else has items
    API->>DB: resolveOrCreateCart({ userId })
    loop each guest item
      API->>DB: upsert (userCartId, variantId): create or increment qty
    end
    API->>DB: guest cart status → ABANDONED
    API-->>U: serialized user cart
  end
```

Merge details (`mergeGuestCartIntoUser`):

- Lines **upsert** onto the user cart by `(cartId, variantId)` — overlapping sizes/colors sum quantities; new lines keep the guest’s `unitAmount`.
- Guest cart becomes `ABANDONED` so it won’t be resolved again. User cart is the single source of truth.
- Empty / missing guest cart → no-op.

## Cart status lifecycle

```mermaid
stateDiagram-v2
  [*] --> ACTIVE: first add (lazy create)
  ACTIVE --> CONVERTED: checkout payment captured
  ACTIVE --> ABANDONED: guest cart merged into user cart
  CONVERTED --> [*]
  ABANDONED --> [*]
```

| Status | Meaning | Set by |
| --- | --- | --- |
| `ACTIVE` | Live cart; the only status `findActiveCart` resolves. | Creation (default) |
| `CONVERTED` | Paid order came from this cart. | Checkout webhook capture ([`checkout.md`](./checkout.md)) |
| `ABANDONED` | Guest cart whose items moved into a user cart. | `mergeGuestCartIntoUser` |

Lookups filter `status = ACTIVE`, so converted/abandoned carts disappear and the next add creates a fresh `ACTIVE` one.

## Frontend data flow

- `useCart` ([`use-cart.ts`](../frontend/src/hooks/use-cart.ts)) queries `GET /cart` under `['cart']` and syncs `setCartToken(data.token)` on every fetch.
- `useCartMutations` exposes `addItem` / `updateItem` / `removeItem`; each writes the returned cart into the query cache and re-syncs the token — no extra refetch.
- The interceptor in [`api.ts`](../frontend/src/lib/api.ts) attaches `x-cart-token` and the bearer token (if any), so guests and customers share one code path.

## Related

- Reservation, payment capture, and `ACTIVE → CONVERTED` → [`checkout.md`](./checkout.md).
- Session model and when merge fires on login/OAuth → [`auth.md`](./auth.md).

## Session Token

Guest carts are tied to a random opaque token stored in `localStorage` on the frontend and sent in an `X-Cart-Token` header. The backend attaches the cart to the authenticated user on first login.

Once attached, the `cartToken` field on the `User` record is the source of truth. Requests without a token receive an anonymous cart that persists for 30 days.
