# Stock Hold

Variant stock is held at PaymentIntent creation time inside a serializable transaction. Without this, two concurrent checkouts for the last unit of a size could both succeed — both reads see stock > 0 before either write commits.

The transaction does:
1. `SELECT stock FROM ProductVariant WHERE id = ? FOR UPDATE`
2. Check `stock >= quantity`, return 409 if not
3. `UPDATE ProductVariant SET stock = stock - quantity WHERE id = ?`
4. Create the `Order` and `OrderItem` records

All four steps commit atomically or not at all.
