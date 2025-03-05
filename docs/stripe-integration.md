# Stripe Integration

Inkmark uses Stripe PaymentIntents for checkout.

## Flow

1. `POST /api/checkout/create-intent` — creates a PaymentIntent and returns `client_secret` to the frontend.
2. Frontend calls `stripe.confirmPayment()` with the secret.
3. On success, Stripe sends a `payment_intent.succeeded` webhook.
4. The backend webhook handler captures the order and decrements variant stock atomically.

Set `STRIPE_SECRET_KEY` (backend) and `VITE_STRIPE_PUBLISHABLE_KEY` (frontend) in `.env`. Without keys, checkout falls back to a demo completion path.
