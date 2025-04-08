# Stripe Integration

Inkmark uses Stripe PaymentIntents for checkout.

## Flow

1. `POST /api/checkout/create-intent` — creates a PaymentIntent and returns `client_secret` to the frontend.
2. Frontend calls `stripe.confirmPayment()` with the secret.
3. On success, Stripe sends a `payment_intent.succeeded` webhook.
4. The backend webhook handler captures the order and decrements variant stock atomically.

Set `STRIPE_SECRET_KEY` (backend) and `VITE_STRIPE_PUBLISHABLE_KEY` (frontend) in `.env`. Without keys, checkout falls back to a demo completion path.

## Atomic Stock Hold

When a PaymentIntent is created, the ordered quantity is deducted from `ProductVariant.stock` inside a Prisma transaction. If stock is insufficient the transaction is rolled back and a 409 is returned to the frontend.

The hold is released automatically if the PaymentIntent expires (Stripe TTL) and the `payment_intent.cancelled` webhook is received.
