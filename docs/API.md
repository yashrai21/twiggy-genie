# Twiggy Commerce API

JSON over HTTPS. Authenticated routes take `Authorization: Bearer <token>`. Errors look like `{"error":{"code","message","details?"}}`, with the HTTP status mapped from the code (see [MCP.md](MCP.md#error-codes)). The MCP tools call the same service layer, so REST and MCP enforce identical rules.

## Contract endpoint

### `POST /api/eval/token`

```json
{ "diet": "veg", "allergens": ["peanut"], "city": "Bengaluru", "budget": 500 }
```
→ `200 {"token":"tg_..."}`

- `diet` is one of `veg`, `jain`, `eggetarian`, `nonveg`.
- Allergens are normalised: `nuts` becomes peanut and tree nut, `milk` becomes dairy, and so on.
- Creates a fresh user with that profile and a default address at the city centre. The token works as the MCP bearer and for every route below.
- Eval users cannot log in with a password.
- Rate limit: 300/min per IP.

## Auth and profile

| Method | Path | Notes |
|---|---|---|
| POST | `/api/auth/signup` | `{email,password(≥8),name,phone?,address,city,diet,allergens[],default_budget}` → `201 {user, token}` |
| POST | `/api/auth/login` | `{email,password}` → `{user, token}`. Rate limit 20/min. |
| POST | `/api/auth/logout` | Revokes the current token |
| GET | `/api/me` | `{user, usual}`, where `usual` is the most-ordered dishes (preference memory) |
| PATCH | `/api/me` | Any profile field. Takes effect immediately in Genie and in every MCP client. |
| GET/POST | `/api/me/tokens` | List tokens, or create a 90-day MCP token (shown once) |
| DELETE | `/api/me/tokens/:id` | Revoke |

### `POST /api/auth/demo`

`{persona: "veg" | "jain" | "nonveg"}` → `{user, token}`: a fresh throwaway user with that demo profile and a one-day session (`DEMO_TRY=0` disables it; 20/min per IP). `GET /api/meta` lists the personas under `demo`.

## Catalogue

| Method | Path | Notes |
|---|---|---|
| GET | `/api/restaurants` | Query string: same fields as `search_restaurants` |
| GET | `/api/restaurants/:id/menu` | `?only_safe=false` lists every dish with `safe_for_you` and `blocked_reasons` |

## Cart and checkout

| Method | Path | Notes |
|---|---|---|
| GET | `/api/cart` | Priced cart |
| POST | `/api/cart/items` | `{dish_id, quantity?, mode?: "add"|"set", replace_cart?}` |
| DELETE | `/api/cart` | Empty the cart |
| POST | `/api/checkout/preview` | `{delivery_address?}` → `{confirmation_id, expires_at, total, delivery_address, delivery_location, requires_amount_reconfirmation, ...}` |
| POST | `/api/checkout/place` | `{confirmation_id, acknowledged_total?}` → order |

## Orders

| Method | Path | Notes |
|---|---|---|
| GET | `/api/orders` | The user's orders, newest first |
| GET | `/api/orders/:id` | Status, timeline, ETA breakdown and `minutes_remaining`. Owner only. |
| POST | `/api/orders/:id/cancel` | `{reason?}`. Only PLACED or ACCEPTED orders. |
| POST | `/api/orders/:id/rating` | `{stars: 1–5, comment?}`. Only DELIVERED orders (`ORDER_NOT_DELIVERED` otherwise). Rating again replaces it. The comment is sanitised like merchant text. |
| POST | `/api/orders/:id/reorder` | `{replace_cart?}`. Adds the order's dishes back to the cart, each re-checked against the current profile. Returns `{added, skipped, cart}`; dishes no longer safe or available are skipped with a reason. A cart from another restaurant gives `CART_RESTAURANT_MISMATCH` unless `replace_cart` is true. |

**ETA** = dish prep time (the longest item in the cart) + travel time + 5 minutes for pickup and hand-over. Travel time is `ceil(distance_km / 20 km/h × 60)`, using haversine distance from the restaurant to the user's address coordinates.

**Fees:**
- Delivery: ₹20, plus ₹7/km beyond 3 km, capped at ₹80.
- Platform fee: ₹5.
- GST: 5% on food.

The order simulator advances statuses on a schedule scaled by `SIM_TIME_SCALE`; 0.1 means a 40-minute order finishes in about 4 minutes.

## Group orders (bonus)

A host opens a group at one restaurant and shares an 8-character code. Anyone signed in with the code can see the group and add dishes. **Each dish is checked against the profile of the person who adds it**, not the host's. The host moves the group into their own cart and orders through the normal `preview_order` → `place_order` path. Preview and place re-check every line against the profiles of the people it is for, read fresh from the database.

| Method | Path | Notes |
|---|---|---|
| POST | `/api/groups` | `{restaurant_id}` → the group, with `code`. The restaurant must be open and deliver to the host. Open for 4 hours. |
| GET | `/api/groups` | Groups you host or joined in the last 2 days |
| GET | `/api/groups/:code` | Members (first names only), their dishes, food subtotal and **bill share** (fees split in proportion to food), estimate, status `open` / `in_cart` / `ordered` / `cancelled` / `expired` |
| PUT | `/api/groups/:code/items` | `{dish_id, quantity}` sets your own quantity; 0 removes. `DIET_VIOLATION` / `ALLERGEN_VIOLATION` against *your* profile; `GROUP_CLOSED` once the host has moved it to their cart; at most 12 people. |
| POST | `/api/groups/:code/checkout` | Host only (`FORBIDDEN` otherwise). Replaces the host's cart with the group's dishes; each cart line records who it is for (`for_names` in the cart, preview and order). |
| POST | `/api/groups/:code/cancel` | Host only |

## Suggestions (bonus)

| Method | Path | Notes |
|---|---|---|
| GET | `/api/suggestions` | `{meal: {label, ist}, weather: {description, condition, temp_c, source} \| null, prompts[]}`. Weather is the current reading from Open-Meteo for the user's city, cached 30 minutes; `null` when `WEATHER=off` or the service can't be reached in 2.5 s, and the prompts then use the time of day alone. |

## Live updates and Genie

| Method | Path | Notes |
|---|---|---|
| GET | `/api/events` | Server-Sent Events: `cart.updated`, `order.updated`. Covers changes made from any client, including Claude Desktop over MCP. The web app reads the stream with `fetch` so the token stays in the `Authorization` header and never appears in a URL or access log. |
| POST | `/api/chat` | `{message, conversation_id?}` → SSE stream of Genie events: `text`, `tool_call`, `tool_result`, `blocked`, `cart`, `preview`, `order`, `options`, `done` (with metrics), `conversation`. Rate limit 30/min per token. |
| GET | `/api/conversations[/:id]` | Chat history |
| GET | `/api/health`, `/api/meta` | Health, and the dataset, cities, Genie mode and tool names |
