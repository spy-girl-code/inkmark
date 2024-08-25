# Documentation

This folder is the “how does this actually work?” guide for Inkmark — a graphic tee storefront and admin API. Each doc zooms in on one slice of the system: what it does, why it’s shaped that way, and which files to open when you’re debugging.

| Doc | What’s inside |
| --- | --- |
| [schema.md](./schema.md) | Tables, enums, relations, indexes, and the naming habits we stuck to. |
| [auth.md](./auth.md) | Sign-in, JWT + rotating refresh tokens, OAuth, email verify, password reset, roles. |
| [cart.md](./cart.md) | Guest vs signed-in carts, line edits, stock checks, merge when someone logs in. |
| [checkout.md](./checkout.md) | Cart → order, inventory holds, Stripe PaymentIntent, webhooks, and expiry. |
| [orders.md](./orders.md) | Admin fulfillment, refunds (reserve-then-charge + cleanup job), returns, timeline. |
| [catalog.md](./catalog.md) | Categories, tees & apparel, size/color variants, images, search indexing. |
| [ai.md](./ai.md) | Chat assistant, recommendations, pluggable models, what happens with no API keys. |
| [background-jobs.md](./background-jobs.md) | Queue + inline fallback, cron sweeps, analytics, logging and health. |

Setup and “how do I run this locally?” live in the [root README](../README.md).
