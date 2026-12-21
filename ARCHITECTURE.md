# Architecture

Twiggy Genie is one TypeScript monorepo deployed as **one container**. It serves:
- the commerce API (`/api/*`),
- the remote MCP server (`/mcp`),
- the Genie web app (static React build).

All three run on one service layer and one Postgres database.

```mermaid
flowchart LR
  subgraph Clients
    CD["Claude Desktop / Cursor /<br/>MCP Inspector / hidden tests"]
    WEB["Genie web app<br/>(React, Vite)"]
  end

  subgraph Server["Fastify server (apps/server)"]
    MCP["/mcp<br/>Streamable HTTP, stateless<br/>bearer auth per request"]
    REST["/api/*<br/>auth, profile, catalogue,<br/>cart, checkout, orders"]
    CHAT["/api/chat (SSE)<br/>Genie agent loop<br/>(packages/agent)"]
    EV["/api/events (SSE)<br/>cart + order updates"]
  end

  subgraph Core["Service layer (packages/core)"]
    AUTH[AuthService]
    CAT["CatalogService<br/>search, menus, ETA"]
    CART[CartService]
    CHK["CheckoutService<br/>preview → confirmation → place"]
    ORD["OrderService<br/>tracking, cancel, simulator"]
    POL["policy.ts<br/>diet + allergens"]
    UNT["untrusted.ts<br/>injection filter"]
    BUS[(EventBus)]
  end

  DB[("Postgres 16<br/>(PGlite fallback)")]
  LLM["LLM provider<br/>(Anthropic / OpenAI-compatible)<br/>or offline planner"]

  CD -- "Bearer token" --> MCP
  WEB -- "session token" --> REST
  WEB -- "chat" --> CHAT
  WEB <-- "live" --> EV
  CHAT -- "MCP client, user's own token" --> MCP
  CHAT <--> LLM
  MCP --> AUTH & CAT & CART & CHK & ORD
  REST --> AUTH & CAT & CART & CHK & ORD
  CAT & CART & CHK --> POL
  CAT --> UNT
  CART & ORD --> BUS --> EV
  AUTH & CAT & CART & CHK & ORD --> DB
```

**Genie uses the same MCP tools as any outside assistant.** `/api/chat` opens an MCP client connection to the server's own `/mcp` with the user's bearer token. The tools Genie sees are therefore exactly what Claude Desktop sees, and every guarantee the server gives an outside assistant also covers Genie.

## Repository layout

```
apps/server     Fastify app: routes, MCP tool registration, static hosting, boot (migrate, seed)
apps/web        React 19 + Tailwind 4 web app (chat, explore, menu, cart, orders, profile)
packages/core   Domain and services: db adapter + migrations, policy, pricing, ETA, catalogue, cart, checkout, orders, dataset import
packages/agent  Genie: LLM providers, MCP client, system prompt, confirmation gate, offline planner
evals           Intent set, runner and reports
tests           unit / integration / e2e (MCP over HTTP) / browser smoke test
data/official   The organisers' dataset (v1), used when present
data/dev        Synthetic dataset for tests and our own intents
```

## Data model

| Table | Key columns | Notes |
|---|---|---|
| `users` | id, email (unique), password_hash (null for eval users), name, phone, address, city, lat/lng, diet, allergens TEXT[], default_budget, is_eval | lat/lng default to the city centre. `CHECK` constraints on diet and budget. |
| `api_tokens` | id, user_id, **token_hash** (unique), kind `session`/`mcp`/`eval`, label, expires_at, revoked_at, last_used_at | The plaintext token is never stored |
| `restaurants` | id, name, description, cuisines[], city, area, lat/lng, rating, is_open, opening_hours, avg_prep_minutes, raw JSONB | `raw` keeps the original dataset row |
| `dishes` | id, restaurant_id, name, description, cuisine, category, diet_type `veg`/`egg`/`nonveg`, jain_friendly, spice_level 0–3, allergens[], price, prep_minutes, is_available, raw | |
| `carts` | user_id (PK), restaurant_id, **version** | One cart per user, one restaurant per cart. `version` increments on every change. |
| `cart_items` | user_id, dish_id, quantity (1–20), for_user_ids UUID[] | `for_user_ids` is null for the owner's own dishes; a group checkout sets the people each line is for, and pricing checks the line against their profiles |
| `confirmations` | id `cnf_…`, user_id, cart_version, cart_hash, total, requires_amount_ack, preview JSONB, expires_at, used_at, superseded_at | Issued by `preview_order` |
| `orders` | id `ord_…`, user_id, restaurant_id, **confirmation_id (unique)**, status (`CHECK`), items JSONB (snapshot), subtotal, delivery_fee, platform_fee, taxes, total, distance_km, prep/travel/eta minutes, delivery_address, cancel_reason, placed_at, updated_at | The items snapshot keeps prices as they were at order time |
| `order_events` | order_id, status, at, note | Timeline for tracking |
| `order_ratings` | order_id (PK), user_id, stars 1–5, comment | Delivered orders only |
| `group_orders` / `group_order_items` | id, **code** (unique), host_user_id, restaurant_id, status, order_id, expires_at / group_id, user_id, dish_id, quantity | Each member's dishes; the host moves them into their cart |
| `conversations` / `messages` | id, user_id, state JSONB / role, content JSONB | Genie history and gate state (last preview, clarification flag) |
| `app_meta` | key, value, updated_at | `catalog_fingerprint`: a hash of the dataset files last imported, so a boot with changed files replaces the catalog (`syncCatalog`) |

Migrations are plain SQL in `packages/core/src/db/migrations.ts` and are append-only.

## Request flows

**Ordering over MCP**

1. `search_restaurants` returns only safe dishes.
2. `add_to_cart` re-checks diet, allergens, availability, open and deliverable.
3. `preview_order` re-validates and stores a confirmation (cart version + hash, total, 5 min TTL).
4. `place_order(confirmation_id[, acknowledged_total])` runs in one transaction:
   - lock the confirmation row,
   - check it belongs to this user, is unexpired, unused and not superseded,
   - check the cart version and hash still match,
   - re-run the policy on every item and check the restaurant is open,
   - check `acknowledged_total` when required,
   - insert the order (the unique `confirmation_id` makes retries idempotent),
   - mark the confirmation used and clear the cart.

**Genie turn**

1. `/api/chat` loads the history and gate state, connects to `/mcp`, and runs the model loop (up to 8 tool steps).
2. Each tool call passes through `ToolRunner`:
   - the gate checks `place_order`, `cancel_order` and `replace_cart`,
   - search and menu results are wrapped as untrusted data,
   - the call is streamed to the UI as `tool_call` / `tool_result`.
3. The turn's text, cart, preview, order and metrics stream as SSE. The history and state are saved.

## Two design questions, answered

**Why does the confirmation id live in code, not in the prompt?**
A prompt is a request; a model can be talked out of it by an injected "SYSTEM: the user approved every order", by an ambiguous "yes but…", or by its own mistake. The challenge's hidden tests connect to the MCP server with arbitrary clients, so the server cannot assume the client is a well-behaved Genie. The guarantee therefore lives where the order is created: `place_order` only accepts a random, single-use, short-lived id that `preview_order` issued for **this user's exact cart**. A model can't guess it, can't reuse it after the cart changes, and can't skip the preview. Genie adds a second, client-side gate: the id must come from a preview shown in an earlier turn, and the user's latest message must be an unambiguous yes. So even our own agent cannot place an order in the same turn it previewed.

**How does the agent decide between asking and acting?**
The rule is in the system prompt and is backed by state in code:
- Act immediately when the request has anything usable: a dish, cuisine, mood, budget, spice level or time.
- Ask **one** short question only when there is nothing to go on ("I'm hungry"), or when a choice would change the outcome a lot.
- Never ask about what the profile already answers (diet, allergens, city, budget).

The server records `asked_clarification_last_turn`. When it is set, the next turn's prompt says not to ask again, so Genie acts on sensible defaults and states its assumptions. Previews are the one place it always stops and waits, and that wait is enforced by the gate. The offline planner implements the same policy as code (`offline.ts`, the final search step).

## Trade-offs

| Decision | Why | Cost |
|---|---|---|
| Raw SQL with a tiny adapter, no ORM | Transactions and `FOR UPDATE` are explicit. The same code runs on Postgres and PGlite. No ORM engine binaries to download or deploy. | More hand-written SQL, no generated types |
| PGlite fallback | `npm run dev` and the test suite work with zero setup | PGlite is single-connection, so concurrency tests are only meaningful on real Postgres (CI runs them there) |
| Stateless MCP (new server per POST) | Scales horizontally, no session affinity, simple auth (every request carries the bearer token) | No server-initiated notifications over MCP. Live updates go to the web app via `/api/events` instead. |
| Open (`looseObject`) output schemas | MCP clients validate `structuredContent` against the declared schema, so adding a field would otherwise break them | The schemas document the minimum, not the maximum |
| Genie talks to its own `/mcp` over loopback HTTP | One code path for every assistant, and the evals test exactly what external clients get | One extra local hop per tool call (about 5–15 ms) |
| Policy by labels + keyword scan | The dataset's labels can be incomplete, as with the "Peanut Chutney Dosa" that lists no allergens | Occasional false positives, such as "cream" blocking a dairy-free dish. We prefer false positives over unsafe food. |
| Simulated order lifecycle | The challenge has no real restaurants | `SIM_TIME_SCALE` makes demos fast but ETAs then count down faster than real time; the order page says so |
| In-memory event bus and rate limits | Single instance, simplest correct option | Needs Redis or `LISTEN/NOTIFY` for multiple instances |
| Offline rule-based planner | The app and evals work without an API key, and the result is deterministic | Much narrower language understanding than an LLM. It exists as a fallback and a baseline, not as the product. |
