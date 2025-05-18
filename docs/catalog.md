# Catalog

The catalog is the heart of the Inkmark storefront: a hierarchical **category tree**, **products** (graphic tees and related apparel) with sellable **variants** (price / SKU / inventory — typically size and color) and ordered **images**, plus a **retrieval layer** (`searchVector` for keywords, `embedding` for vibe-based search) that rebuilds on every write. Admins author drops; the storefront browses the active subset and searches it.

Seed data stocks graphic tees and streetwear, but the schema stays generic — `Product` / `ProductVariant` don’t hard-code apparel types. That keeps the model flexible while the content is merch-focused.

Backend: [`backend/src/categories`](../backend/src/categories), [`backend/src/products`](../backend/src/products), [`backend/src/jobs/indexing.service.ts`](../backend/src/jobs/indexing.service.ts), [`backend/src/ai/embedding.service.ts`](../backend/src/ai/embedding.service.ts). Frontend: [`frontend/src/hooks/use-catalog.ts`](../frontend/src/hooks/use-catalog.ts), [`frontend/src/pages/store/home-page.tsx`](../frontend/src/pages/store/home-page.tsx), [`frontend/src/pages/admin/product-form-page.tsx`](../frontend/src/pages/admin/product-form-page.tsx).

## Data model

```mermaid
erDiagram
  Category ||--o{ Category : "parent/children"
  Category ||--o{ Product : categorizes
  Product  ||--o{ ProductVariant : has
  Product  ||--o{ ProductImage : has
```

| Model | Key fields | Notes |
| --- | --- | --- |
| `Category` | `name`, `slug` (unique), `parentId`, `position`, `isActive`, `deletedAt` | Self-referential tree; `onDelete: SetNull` so removing a parent orphans kids instead of cascading deletes. |
| `Product` | `name`, `slug` (unique), `status`, `categoryId`, `brand`, `attributes` (JSON), `publishedAt`, `searchVector`, `embedding`, `deletedAt` | Soft-deleted via `deletedAt`. Category is `SetNull` on delete. |
| `ProductVariant` | `sku` (unique), `name`, `priceAmount`, `compareAtAmount`, `currency`, `inventoryQuantity`, `reservedQuantity`, `options` (JSON), `isActive` | The sellable unit (e.g. Black / L). **Money is integer cents.** Available stock = `inventoryQuantity - reservedQuantity`. |
| `ProductImage` | `url`, `alt`, `position` | Ordered by `position`; `onDelete: Cascade`. |

`ProductStatus`: `DRAFT` (default) → `ACTIVE` → `ARCHIVED` ([`schema.prisma`](../backend/prisma/schema.prisma)). Retrieval columns: `searchVector Unsupported("tsvector")` with a **GIN index**, and `embedding Unsupported("vector(384)")` plus `embeddingModel` / `indexedAt`. Prisma can’t type them, so indexing/embedding services write via raw SQL.

## Category tree

`CategoriesService` ([`categories.service.ts`](../backend/src/categories/categories.service.ts)) exposes two read shapes plus admin CRUD:

- **`findActiveTree()`** (storefront) — `deletedAt: null AND isActive: true`, ordered by `position` then `name`, assembled with `buildTree` (one query, bucket by `parentId`, recurse from roots — no N+1).
- **`findAllForAdmin()`** — flat list of non-deleted categories with `_count.products`.
- **`create` / `update`** — `slug` from `name` via `toSlug` (re-derived when `name` changes). `update` maps `parentId` to Prisma `connect` / `disconnect` (`null` detaches).
- **`remove`** — **soft delete**: `deletedAt` + `isActive = false` (returns `"Category archived"`). Row stays for FKs but drops out of queries.

| Route | Auth | Handler |
| --- | --- | --- |
| `GET /categories` | `@Public()` | `findActiveTree` — nested active tree |
| `GET /admin/categories` | `ADMIN` | `findAllForAdmin` |
| `POST /admin/categories` | `ADMIN` | `create` |
| `PATCH /admin/categories/:id` | `ADMIN` | `update` |
| `DELETE /admin/categories/:id` | `ADMIN` | `remove` (soft delete) |

([`categories.controller.ts`](../backend/src/categories/categories.controller.ts), [`category.dto.ts`](../backend/src/categories/dto/category.dto.ts))

## Products: admin authoring

`ProductsService` ([`products.service.ts`](../backend/src/products/products.service.ts)) owns writes. Create and update both **enqueue a reindex** afterward.

### Create

`create(dto)` writes the tee and nested children in one Prisma `create`:

- `slug` via `toUniqueSlug(dto.name)`; `status` defaults to `DRAFT`; `publishedAt` set to *now* only when `status === ACTIVE`.
- `variants: { create: ... }` — each through `toVariantCreate` (defaults `inventoryQuantity` 0, `isActive` true, `options` `{}`).
- `images: { create: ... }` — `position` defaults to array index when omitted.
- Then `await this.jobs.reindexProduct(product.id)`.

`CreateProductDto` requires a non-empty `variants` array; `images` optional. Variant money/inventory fields are integers `>= 0` ([`product.dto.ts`](../backend/src/products/dto/product.dto.ts)) — the admin form sends cents (`Math.round(price * 100)`).

### Update — transactional variant/image sync

`update(id, dto)` runs inside `prisma.$transaction` so scalars and children commit together:

1. Update product scalars (`name`, `description`, `status`, `brand`, `attributes`, `categoryId`; `publishedAt = now` when flipping to `ACTIVE`).
2. **`syncVariants`** (if `dto.variants` provided) — diff by `id`: delete variants not in the keep set, **update** rows with an `id`, **create** rows without. Preserves variant ids (and cart/order FKs) across edits — important when you’re tweaking sizes, not replacing the whole SKU set.
3. **`syncImages`** (if `dto.images` provided) — full replace: `deleteMany` then `createMany` with `position` from index.
4. Re-read with `PRODUCT_INCLUDE`, commit, then `await this.jobs.reindexProduct(id)`.

### Remove

`remove(id)` soft-archives: `deletedAt` + `status = ARCHIVED` (`"Product archived"`). Archived tees drop out of storefront and admin lists (`deletedAt: null` filters).

| Route | Auth | Handler |
| --- | --- | --- |
| `GET /products` | `@Public()` | `findManyForStorefront` (search + pagination) |
| `GET /products/:slug` | `@Public()` | `findBySlug` (ACTIVE only) |
| `GET /admin/products` | `ADMIN` | `findManyForAdmin` |
| `GET /admin/products/:id` | `ADMIN` | `findOneForAdmin` |
| `POST /admin/products` | `ADMIN` | `create` |
| `PATCH /admin/products/:id` | `ADMIN` | `update` |
| `DELETE /admin/products/:id` | `ADMIN` | `remove` (archive) |
| `POST /admin/catalog/reindex` | `ADMIN` | `IndexingService.reindexAll` (backfill) |

([`products.controller.ts`](../backend/src/products/products.controller.ts))

The admin form ([`product-form-page.tsx`](../frontend/src/pages/admin/product-form-page.tsx)) edits details, a repeatable variant list (SKU / name / price / inventory), images, status, and category in one screen; existing variants keep their `id` so submit feeds `syncVariants` in place. Prices are entered in dollars and converted to integer cents on submit.

## Storefront browsing & search

`findManyForStorefront(query)` branches on whether a search term is present:

- **No search term** → `runPaginatedQuery` over `deletedAt: null AND status: ACTIVE` (optional `categoryId`), `createdAt desc`. Default grid + category chips.
- **Search term** → `searchStorefront` (full-text path).

`findBySlug` returns one product only when `ACTIVE` and not deleted (else 404), images by `position`, variants by `createdAt`.

### Keyword (full-text) search

`searchStorefront` hits the maintained `searchVector` via raw SQL ([`products.service.ts`](../backend/src/products/products.service.ts)):

- Builds a tsquery with `websearch_to_tsquery('english', term)` and matches `searchVector @@ tsquery` against `ACTIVE`, non-deleted rows (optional `categoryId`).
- Orders by `ts_rank(...) DESC, createdAt DESC`, `LIMIT/OFFSET`, plus a `count(*)` for pagination meta.
- Ranked **ids** hydrate through Prisma and re-order to match rank so you still get the standard `PRODUCT_INCLUDE` shape. No hits → empty page.

### Pagination

List endpoints use `PaginationQueryDto` (`page` default 1, `pageSize` default 20, max 100) and return `{ data, meta: { page, pageSize, total, totalPages } }` via `paginate()` ([`pagination.dto.ts`](../backend/src/common/dto/pagination.dto.ts)). The storefront grid reads `meta.totalPages` for the pager ([`home-page.tsx`](../frontend/src/pages/store/home-page.tsx)).

### Semantic (AI) search

Keyword search is exact-match relevance. A separate **semantic** path uses `embedding` for meaning (“oversized black graphic tee with a retro print”) and only runs when an embedding model is configured. See [`ai.md`](./ai.md).

## Index-on-write

Retrieval columns are derived data — rebuilt whenever a product changes. Writes enqueue through `JobsService`, which uses the BullMQ catalog-index queue when available and otherwise **runs inline** so the index never silently goes stale ([`jobs.service.ts`](../backend/src/jobs/jobs.service.ts), [`catalog-index.processor.ts`](../backend/src/jobs/processors/catalog-index.processor.ts)).

```mermaid
sequenceDiagram
  participant Svc as ProductsService (create/update)
  participant Jobs as JobsService
  participant Q as BullMQ catalog-index queue
  participant Idx as IndexingService
  participant Emb as EmbeddingService
  participant DB as Postgres
  Svc->>Jobs: reindexProduct(productId)
  alt queue available
    Jobs->>Q: enqueue Reindex {productId} (retries, backoff)
    Q->>Idx: process job
  else no queue / enqueue fails
    Jobs->>Idx: reindexProduct (inline)
  end
  Idx->>DB: UPDATE searchVector = weighted tsvector (name>brand>desc), indexedAt=now
  Idx->>Emb: embedProduct(productId)
  alt embedding model configured
    Emb->>DB: UPDATE embedding = vector(384), embeddingModel, indexedAt
  else not configured
    Emb-->>Idx: no-op
  end
```

- **`searchVector` (always)** — `IndexingService.updateSearchVector` ([`indexing.service.ts`](../backend/src/jobs/indexing.service.ts)) builds a **weighted** tsvector: name `A` > brand `B` > description `C`. Maintained on every create/update; GIN makes `@@` fast.
- **`embedding` (when AI configured)** — `EmbeddingService.embedProduct` ([`embedding.service.ts`](../backend/src/ai/embedding.service.ts)) no-ops unless `provider.isConfigured()`. When on, it builds a text blob (name, brand, category, description, attributes), calls the provider, writes `vector(384)` + `embeddingModel` via raw SQL. Embedding failures are logged and swallowed — they never fail the product write.

### Backfill / reindex endpoint

`POST /admin/catalog/reindex` → `IndexingService.reindexAll`: recomputes `searchVector` for **all** non-deleted products in one `UPDATE`, and — if embeddings are enabled — re-embeds each product. Returns `{ reindexed: <count> }`. Use after bulk imports, after enabling/changing the embedding model, or to repair drift.

## Soft-delete & status semantics

| State | `deletedAt` | `status` / `isActive` | Visible to storefront? | Visible to admin? |
| --- | --- | --- | --- | --- |
| Product DRAFT | null | `DRAFT` | No (needs `ACTIVE`) | Yes |
| Product ACTIVE | null | `ACTIVE` | Yes | Yes |
| Product archived | set | `ARCHIVED` | No | No (filtered by `deletedAt`) |
| Category active | null | `isActive: true` | Yes (in tree) | Yes |
| Category hidden | null | `isActive: false` | No | Yes |
| Category archived | set | `isActive: false` | No | No |

Deletes are never hard — rows stick around so cart lines, order snapshots, and FKs stay valid; they just fall out of active queries.

## Related

- Semantic vector search, embeddings, recommendations → [`ai.md`](./ai.md).
- How variant stock is reserved and sold → [`checkout.md`](./checkout.md).

## Search

The catalog endpoint supports two search modes:

- **Keyword** — Postgres `ILIKE` across product name, description, and tags. Always available.
- **Semantic** — cosine similarity over pgvector embeddings. Enabled when `AI_EMBEDDING_PROVIDER` is set and the catalog has been indexed via `POST /api/admin/catalog/reindex`.

The frontend falls back to keyword search automatically if the semantic index is not available.
