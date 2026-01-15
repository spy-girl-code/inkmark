# AI Features

Inkmark ships two AI features — a streaming **Inkmark Assistant** (tee recommendations and shopping help) and **"You might also like" product recommendations** — on a **pluggable provider abstraction**. Every provider is optional: with nothing configured, chat falls back to full-text search + templated answers and recommendations fall back to category browsing. The shop always works.

Backend: [`backend/src/ai`](../backend/src/ai); providers in [`backend/src/ai/providers`](../backend/src/ai/providers); wiring in [`backend/src/ai/ai.module.ts`](../backend/src/ai/ai.module.ts). Frontend: [`frontend/src/components/ai/chat-panel.tsx`](../frontend/src/components/ai/chat-panel.tsx), [`frontend/src/lib/ai.ts`](../frontend/src/lib/ai.ts), [`frontend/src/components/store/recommendations.tsx`](../frontend/src/components/store/recommendations.tsx).

## Provider abstraction

Two narrow interfaces keep AI services off any specific vendor ([`providers/types.ts`](../backend/src/ai/providers/types.ts)):

| Interface | Methods | Used by |
| --- | --- | --- |
| `ChatProvider` | `isConfigured()`, `complete(messages, opts)`, `stream(messages, opts)` | intent extraction, chat answers |
| `EmbeddingProvider` | `isConfigured()`, `embed(texts) → number[][]`, `dimension` | product/query embeddings |

Services inject `CHAT_PROVIDER` and `EMBEDDING_PROVIDER` (symbols), never a concrete class. Three implementations:

| Provider | File | Chat transport | Embedding transport | "Configured" when |
| --- | --- | --- | --- | --- |
| **HuggingFace** | [`huggingface.provider.ts`](../backend/src/ai/providers/huggingface.provider.ts) | Inference API `POST /models/{chatModel}` | `POST /models/{embeddingModel}/pipeline/feature-extraction` | `HF_API_KEY` set |
| **OpenAI-compatible** | [`openai-compatible.provider.ts`](../backend/src/ai/providers/openai-compatible.provider.ts) | `POST /chat/completions` | `POST /embeddings` | `OPENAI_BASE_URL` set |
| **None (null)** | [`null.provider.ts`](../backend/src/ai/providers/null.provider.ts) | — | — (empty vectors) | never (`isConfigured()` always `false`) |

Notes on the real implementations:

- **HuggingFace** flattens `ChatMessage[]` into a `System / User: / Assistant:` prompt, sets `wait_for_model: true`, and floors temperature at `0.01` on `complete()` because TGI rejects `temperature: 0`. The explicit feature-extraction pipeline returns sentence embeddings on both `api-inference.huggingface.co` and the HF router. Implements **both** interfaces.
- **OpenAI-compatible** works with any OpenAI-shaped server (vLLM, TGI `/v1`, Ollama, TEI, HF router). Streaming reads SSE and stops on `[DONE]`; non-JSON keep-alives are ignored. `complete()` can pass `response_format: { type: 'json_object' }` when `options.json` is set. Embeddings are re-sorted by response `index`. Authorization header only when a key is present (keyless local servers work).
- Both streamers share [`readSseData`](../backend/src/ai/providers/sse.ts), which buffers the fetch stream and yields each `data:` payload on `\n\n` boundaries.
- **Null** is the fallback when nothing is wired. Every AI service checks `isConfigured()` first — see [Graceful degradation](#graceful-degradation).

### Selection by environment

The module factory ([`ai.module.ts`](../backend/src/ai/ai.module.ts)) builds chat and embedding providers **independently** from `AiConfig` ([`configuration.ts`](../backend/src/config/configuration.ts)), so you can mix vendors (e.g. OpenAI-compatible chat + HuggingFace embeddings):

```mermaid
flowchart LR
  Cfg[AiConfig] -->|chatProvider| CF{kind?}
  Cfg -->|embeddingProvider| EF{kind?}
  CF -->|huggingface| HF1[HuggingFaceProvider]
  CF -->|openai| OC1[OpenAiCompatibleProvider]
  CF -->|none| N1[NullProvider]
  EF -->|huggingface| HF2[HuggingFaceProvider]
  EF -->|openai| OC2[OpenAiCompatibleProvider]
  EF -->|none| N2[NullProvider]
  HF1 & OC1 & N1 --> CHAT[(CHAT_PROVIDER)]
  HF2 & OC2 & N2 --> EMB[(EMBEDDING_PROVIDER)]
```

Embedding **dimension** (`AI_EMBEDDING_DIM`, default **384**) is injected into whichever embedding provider is built and exposed as `provider.dimension`. It must match the `bge-small` family (`BAAI/bge-small-en-v1.5`) and the `embedding Unsupported("vector(384)")` column — see [catalog.md](./catalog.md). Changing dimension means changing both the env var and the column type.

## Inkmark Assistant (chat)

The assistant is a floating panel on the storefront — it helps shoppers find graphic tees and apparel that match a vibe. A query goes through LLM intent extraction, optional semantic retrieval, and a streamed answer over one SSE response.

```mermaid
sequenceDiagram
  participant U as Browser (chat-panel)
  participant API as AiController (POST /ai/chat, SSE)
  participant CS as ChatService.run()
  participant IX as IntentExtractionService
  participant SS as SemanticSearchService
  participant DB as Postgres (pgvector)
  participant LLM as CHAT_PROVIDER
  U->>API: POST /ai/chat {message, history} (+ Bearer, x-cart-token)
  API->>CS: run({message, history, actor})
  CS->>IX: extract(message) → intent + facets + orderRef
  CS-->>U: event: intent
  alt product_search
    CS->>SS: search(query, facets, 8)
    SS->>DB: pgvector <=> (or full-text fallback) + facet filters
    CS-->>U: event: products [cards]
    CS->>LLM: stream(system+context, history, user)
    LLM-->>CS: tokens
    CS-->>U: event: token (repeated)
  else order_status (signed-in only)
    CS->>DB: find customer's orders (by orderRef or recent)
    CS->>LLM: stream(answer from order data)
    CS-->>U: event: token (repeated)
  else general
    CS->>LLM: stream(persona answer)
    CS-->>U: event: token (repeated)
  end
  CS-->>U: event: done
```

### SSE event protocol

`run()` is an async generator yielding `ChatEvent`s; the controller serializes each as `data: <json>\n\n` ([`chat.service.ts`](../backend/src/ai/chat.service.ts), [`ai.controller.ts`](../backend/src/ai/ai.controller.ts)):

| Event | Shape | Meaning |
| --- | --- | --- |
| `intent` | `{ type, intent }` | Classified intent (`product_search` / `order_status` / `general`). First event. |
| `products` | `{ type, products: ProductCard[] }` | Retrieved tee cards (id, name, slug, brand, cheapest price, image). Only for `product_search`. |
| `token` | `{ type, value }` | Answer chunk. Repeated as the model streams (or once for a fallback). |
| `done` | `{ type }` | Terminal; always emitted (in `run()`’s `finally`). |
| `error` | `{ type, message }` | User-safe error; stream still ends with `done`. |

`POST /ai/chat` is `@Public()` so guests can chat. The controller writes SSE manually (`res.write`), sets `Content-Type: text/event-stream`, and watches a **client-disconnect** flag: `req.on('close')` sets `closed`, and the loop / `send()` stop once the client is gone or `res.writableEnded`. Body validated by [`dto/chat.dto.ts`](../backend/src/ai/dto/chat.dto.ts) (`message` ≤ 2000 chars, optional `history` of `{role: user|assistant, content ≤ 4000}`).

### Intent + facet extraction

[`IntentExtractionService.extract`](../backend/src/ai/intent-extraction.service.ts) asks the chat provider (`json: true, temperature: 0`) for a strict JSON object:

```json
{ "intent": "product_search|order_status|general",
  "query": "concise search phrase",
  "facets": { "category", "color", "style", "useCase", "priceMin", "priceMax" },
  "orderRef": "ORD-… or null" }
```

Parsing slices from the first `{` to the last `}` (tolerant of prose around JSON) and normalizes (unknown intent → `product_search`, missing query → raw message). `priceMin` / `priceMax` are **in dollars**. No model or extraction throw → **heuristic fallback**: `ORD-…` regex or order/tracking/status keywords ⇒ `order_status`; otherwise `product_search` with empty facets.

### The three intents

- **`product_search`** — semantic search, emit `products`, stream an answer grounded in those cards. Zero matches → one “couldn’t find anything” token, skip the model. Prompt says recommend **only** from the list — never invent tees or prices.
- **`order_status`** — **signed-in customers only**. Guests get: *"Please sign in to your account so I can look up your orders."* Authenticated customers get their orders (`customerId = actor.id`), narrowed by `orderRef` when present, else the 3 most recent; answer streams from that data only. See [orders.md](./orders.md).
- **`general`** — short persona reply that steers back to shopping help.

### Semantic search

[`SemanticSearchService.search`](../backend/src/ai/semantic-search.service.ts) turns a query + hard facets into ranked product IDs, then hydrates cards:

1. **Facet filters** as raw SQL `AND` fragments: `category` matches category or parent department via `ILIKE`; `priceMin` / `priceMax` are `EXISTS` checks on `product_variants.priceAmount` (dollars → cents). Hard filters on both retrieval paths.
2. **Vector path** (embeddings on): embed `query + color + style + useCase`, then `ORDER BY p.embedding <=> $vector::vector LIMIT n` over `ACTIVE`, non-deleted, embedded products plus facets.
3. **Full-text fallback** (no embeddings or embed failed): OR-match salient words (`to_tsquery('english', 'a | b | c')`, up to 8) against `searchVector`, ranked by `ts_rank`. OR is deliberate — `websearch_to_tsquery`’s implicit AND would often return nothing for a natural sentence. No words / no matches → newest in-scope products so the assistant still shows something.
4. **Hydrate** IDs (preserve rank) with category, first image, price-ascending variants.

### Streaming the answer

[`ChatService.answer`](../backend/src/ai/chat.service.ts) is the funnel for all three intents. Chat provider off → one templated `token` (e.g. *"Here are a few options you might like: …"*). Otherwise stream at `temperature: 0.4`; empty stream or mid-flight throw → same templated fallback rather than failing hard.

## "You might also like" recommendations

`GET /ai/recommendations/:productId` ([`recommendations.service.ts`](../backend/src/ai/recommendations.service.ts)) returns tees similar to the one being viewed, nudged toward a signed-in customer’s purchase history.

```mermaid
flowchart TD
  Start[forProduct id, userId, limit] --> En{embeddings enabled?}
  En -->|no| Cat[category fallback]
  En -->|yes| Cur{current product\nhas embedding?}
  Cur -->|no| Cat
  Cur -->|yes| Pur{userId has\nSUCCEEDED purchases?}
  Pur -->|no| Sim[score = cosine sim to current product]
  Pur -->|yes| Mix[score = 0.6·sim_to_current\n+ 0.4·sim_to_purchase_centroid]
  Sim --> Rank[ORDER BY score DESC, exclude self + purchased]
  Mix --> Rank
  Rank --> Out[hydrate cards]
  Cat --> Out
```

- **Similarity**: cosine `1 - (embedding <=> current::vector)` against `ACTIVE`, non-deleted, embedded products.
- **Purchase-history personalization**: purchased products (order items on `paymentStatus = SUCCEEDED` orders) form a **centroid** via `avg(embedding)`. Score blends 60% similarity to the current tee and 40% to that centroid.
- **Exclusions**: current product + everything already bought.
- **Category fallback** (no embeddings, unembedded product, or query throw): broaden to the **whole department** — sibling categories under the same parent (or the category itself) — newest first, then top up with other recent active products to fill `limit`.
- Embedding path is `try/catch`; any failure logs and **degrades** to category fallback.

### Frontend gating

[`Recommendations`](../frontend/src/components/store/recommendations.tsx) shows **"You might also like"** **only for logged-in customers**: checks `user.role` from auth, returns `null` unless `CUSTOMER`, and only enables the query then ([`use-recommendations.ts`](../frontend/src/hooks/use-recommendations.ts)). Empty results hide the section. Guests and admins never see it or fire the request.

## Graceful degradation

With `AI_CHAT_PROVIDER=none` and `AI_EMBEDDING_PROVIDER=none` (defaults), `NullProvider` reports `isConfigured() === false` and everything still functions:

| Capability | With a model | With no model |
| --- | --- | --- |
| Intent classification | LLM JSON extraction | regex/keyword heuristic |
| Product retrieval | pgvector ANN nearest-neighbour | Postgres full-text (`searchVector`) |
| Chat answer | streamed model tokens | one templated token (top products / order summary / prompt) |
| Recommendations | embedding similarity + purchase centroid | department/category fallback fill |

The assistant and recommendations stay usable for local dev and for deployments that don’t run a model — no feature flag, no dead UI.

## How embeddings are generated

[`EmbeddingService.embedProduct`](../backend/src/ai/embedding.service.ts) is a **no-op unless an embedding model is configured**. It builds a text blob from name, brand, category, description, and attributes, calls the provider, and writes `embedding vector(384)` plus `embeddingModel` / `indexedAt` via raw SQL. That runs as the second half of catalog reindex — every create/update enqueues a reindex, and `POST /admin/catalog/reindex` backfills. See [catalog.md](./catalog.md).

`embedQuery` is the read-side counterpart for chat/search; it returns `null` (not an error) when AI is off or text is blank — that’s how retrieval chooses the full-text path.

### ANN index

Vector search and recommendations need a pgvector **HNSW** index Prisma can’t express, applied manually after embeddings are populated ([`prisma/sql/ai-indexes.sql`](../backend/prisma/sql/ai-indexes.sql)):

```sql
CREATE INDEX IF NOT EXISTS products_embedding_hnsw
  ON products USING hnsw (embedding vector_cosine_ops);
```

`vector_cosine_ops` matches the `<=>` cosine-distance operator. Run once (e.g. `psql "$DATABASE_URL" -f prisma/sql/ai-indexes.sql`) after configuring a model and reindexing.

## AI environment variables

All read in [`configuration.ts`](../backend/src/config/configuration.ts) under the `ai` key.

| Variable | Default | Purpose |
| --- | --- | --- |
| `AI_CHAT_PROVIDER` | `none` | Chat provider: `huggingface` \| `openai` \| `none`. |
| `AI_EMBEDDING_PROVIDER` | `none` | Embedding provider (selected independently of chat). |
| `AI_EMBEDDING_DIM` | `384` | Embedding dimension; must match the model and `vector(384)` column. |
| `AI_MAX_CONTEXT_PRODUCTS` | `8` | Max products fed into chat context. |
| `HF_API_KEY` | `''` | HuggingFace token; presence makes the HF provider "configured". |
| `HF_BASE_URL` | `https://api-inference.huggingface.co` | HF Inference API / router base URL. |
| `HF_CHAT_MODEL` | `meta-llama/Llama-3.1-8B-Instruct` | HF text-generation model. |
| `HF_EMBEDDING_MODEL` | `BAAI/bge-small-en-v1.5` | HF feature-extraction model (384-dim). |
| `OPENAI_API_KEY` | `''` | Bearer for OpenAI-compatible server (optional for keyless local). |
| `OPENAI_BASE_URL` | `http://localhost:8000/v1` | OpenAI-compatible base URL; presence configures the provider. |
| `OPENAI_CHAT_MODEL` | `meta-llama/Llama-3.1-8B-Instruct` | Chat-completions model name. |
| `OPENAI_EMBEDDING_MODEL` | `BAAI/bge-small-en-v1.5` | `/embeddings` model name (384-dim). |

## Related

- Embedding generation, reindex pipeline, `searchVector`, `vector(384)` → [catalog.md](./catalog.md).
- Order lookup for `order_status` → [orders.md](./orders.md).

## Streaming Chat

The `POST /api/ai/chat` endpoint streams the assistant response as Server-Sent Events. The frontend consumes the stream with the browser `EventSource` API and appends tokens to the message bubble as they arrive.

If no AI provider is configured, the endpoint falls back to a keyword search over the product catalog and returns a static formatted response.
