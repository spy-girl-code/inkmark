# Authentication & Authorization

Shoppers can get into Inkmark two ways — email/password or Google OAuth — and both land on the same session shape: **short-lived JWT access tokens** paired with **long-lived opaque, rotating refresh tokens**. Roles (`GUEST`, `CUSTOMER`, `ADMIN`) decide what each route will allow, enforced by global guards.

Backend code sits in [`backend/src/auth`](../backend/src/auth) and [`backend/src/common/guards`](../backend/src/common/guards). On the storefront, the client and session glue live in [`frontend/src/lib/api.ts`](../frontend/src/lib/api.ts) and [`frontend/src/providers/auth-provider.tsx`](../frontend/src/providers/auth-provider.tsx).

## Token model

| Token | Lifetime | Storage | Transport |
| --- | --- | --- | --- |
| **Access** (JWT) | short (`JWT_ACCESS_TTL`, default 15 min) | in-memory on the client | `Authorization: Bearer` header |
| **Refresh** (opaque) | long (`REFRESH_TOKEN_TTL_DAYS`, default 30 days) | **SHA-256 hash** in `refresh_tokens` | `httpOnly` cookie |

- Access JWT payload: `{ sub: userId, email, role }`, signed with `JWT_ACCESS_SECRET`.
- Refresh token: 48 bytes of CSPRNG (`generateOpaqueToken`). The raw value only lives in the cookie; the DB keeps `sha256(token)` so a dump can’t be replayed.
- Cookie flags: `httpOnly`, `sameSite=lax`, `secure` in production, path `/`.
- `TokenService` (`token.service.ts`) issues / rotates / revokes; `AuthService` (`auth.service.ts`) owns credentials, OAuth, and verification.

## Registration + email verification

```mermaid
sequenceDiagram
  participant U as Shopper
  participant API as Backend
  participant M as Mailer (queue)
  U->>API: POST /auth/register {email,password,name}
  API->>API: reject if email already taken
  API->>API: create User (CUSTOMER, emailVerifiedAt=null)
  API->>API: create VerificationToken (sha256, 24h, EMAIL_VERIFICATION)
  API->>M: enqueue verification email (link with raw token)
  API-->>U: "Check your email to verify"
  U->>API: POST /auth/verify-email {token}
  API->>API: atomically consume token (single-use)
  API->>API: set emailVerifiedAt; activate if INVITED
  API-->>U: "Email verified, you can sign in"
```

- Passwords go through **argon2id** before they hit the database.
- Verification tokens are single-use: an atomic conditional `updateMany` (`consumedAt IS NULL AND expiresAt > now`) stops concurrent redemptions from double-spending.
- Unverified accounts exist but **cannot log in** — `validateCredentials` waits for `emailVerifiedAt`.
- Verifying will activate `INVITED` accounts; it will **not** revive `SUSPENDED` or `DEACTIVATED` ones.

## Credential login

```mermaid
sequenceDiagram
  participant U as Browser
  participant API as Backend
  U->>API: POST /auth/login {email,password} (+ x-cart-token if guest)
  API->>API: argon2.verify; require verified + active account
  API->>API: merge guest cart into the user account
  API->>API: issue access JWT + create refresh token
  API-->>U: 200 {accessToken, user} + Set-Cookie: refresh_token (httpOnly)
```

- On success, any guest cart (`x-cart-token`) folds into the user’s cart via `CartService.mergeGuestCartIntoUser` — so the tees they picked before signing in don’t vanish.
- Login errors stay generic (`Invalid email or password`) so we don’t leak which emails exist.

## Google OAuth

```mermaid
sequenceDiagram
  participant U as Browser
  participant API as Backend
  participant G as Google
  U->>API: GET /auth/google
  API->>G: redirect to consent screen
  G-->>API: GET /auth/google/callback?code=...
  API->>API: find-or-create user, link OAuthAccount, mark verified
  API->>API: issue access JWT + refresh token (Set-Cookie)
  API-->>U: 302 redirect to {WEB_APP_URL}/auth/callback
  U->>API: POST /auth/refresh  (restores access token from cookie)
  U->>API: POST /cart/merge    (folds guest cart into account)
```

- `findOrCreateGoogleUser` matches on `(provider, providerAccountId)` and upserts by email; Google logins count as email-verified.
- The OAuth redirect can’t carry `x-cart-token`, so after `/auth/callback` restores the session the frontend calls `POST /cart/merge`.
- Missing Google credentials? The strategy boots with placeholders and only fails at the real handshake — the rest of the shop keeps running.

## Refresh-token rotation & reuse detection

```mermaid
sequenceDiagram
  participant U as Browser
  participant API as Backend
  U->>API: POST /auth/refresh (cookie: refresh_token)
  API->>API: hash token, look up record
  alt valid & not revoked & not expired
    API->>API: create NEW refresh token
    API->>API: revoke old (revokedAt, replacedById = new)
    API-->>U: {accessToken, user} + new refresh cookie
  else revoked token replayed (theft)
    API->>API: revoke ALL tokens for the user (kill lineage)
    API-->>U: 401
  end
```

- **Every** refresh rotates (single-use). The old token points at its replacement through `replacedById`.
- Presenting an already-revoked token looks like theft — we revoke the user’s entire refresh lineage and force a fresh login everywhere.

## Logout & password reset

- **Logout** (`POST /auth/logout`): revokes the presented refresh token and clears the cookie.
- **Forgot** (`POST /auth/password/forgot`): always returns success (no enumeration); emails a reset token (1 h TTL) only when the account actually has a password.
- **Reset** (`POST /auth/password/reset`): consumes the token, updates the argon2 hash, and **revokes every session** (`revokeAllForUser`) so a stolen refresh cookie can’t outlive the reset. New password must be 8–72 characters.

## Authorization

Three global guards run in order on every request ([`app.module.ts`](../backend/src/app.module.ts)):

1. **`ThrottlerGuard`** — rate limiting (120 req / 60 s by default).
2. **`JwtAuthGuard`** — validates the bearer JWT. On `@Public()` routes a missing/invalid token is fine, but a *valid* one still gets decoded and attached (public endpoints can personalize). `JwtStrategy.validate` reloads the user and rejects suspended/deleted accounts.
3. **`RolesGuard`** — checks `@Roles(...)` against `user.role`.

| Decorator | Effect |
| --- | --- |
| `@Public()` | No auth required (token attached if present). |
| `@Roles(Role.ADMIN)` | Caller needs that role (or one of the listed ones). |
| `@CurrentUser()` | Injects `{ id, email, role }` for the signed-in user. |

What the roles mean in practice:

- **GUEST** — not signed in; can browse tees, hold a guest cart, and check out.
- **CUSTOMER** — has an account, order history, and personalized AI recommendations.
- **ADMIN** — full catalog / order / customer management and dashboard.

Default is **deny** — if a route isn’t `@Public()`, you need a role that matches.

## Frontend session handling

- Access token lives **in memory only** (`api.ts`) — never in `localStorage`, so XSS can’t scoop it from storage.
- An axios interceptor does a **single-flight** `/auth/refresh` on `401` and retries once; concurrent 401s share that one refresh.
- `AuthProvider` restores the session on load by calling `/auth/refresh` (the cookie is the durable credential).
- `RequireAuth` (`components/route-guards.tsx`) gates routes by auth and role — unsigned shoppers go to `/login`, wrong-role shoppers bounce to `/`.

## Security properties (summary)

- argon2id password hashing; opaque refresh tokens stored only as SHA-256 hashes.
- Single-use rotating refresh tokens with stolen-token lineage revocation.
- Email verification before login; password reset kills all sessions.
- No user enumeration on login / forgot-password / resend-verification.
- `httpOnly` refresh cookie; access token in memory only.
- Production refuses to boot with the default `JWT_ACCESS_SECRET`.
- Global rate limiting on all routes.

## JWT Tokens

Access tokens expire in 15 minutes. Refresh tokens are opaque random strings stored in the `RefreshToken` table with a 30-day TTL. On refresh, the old token is rotated out and a new one is issued — reuse of a consumed token is treated as a compromise and all tokens for that user are revoked.

Email verification is required before a new account can place an order.
