# Twiggy MCP server

Remote MCP server over **Streamable HTTP** at `POST /mcp`. Every request needs `Authorization: Bearer <token>`, and every tool acts as the user who owns that token. A missing or invalid token gets HTTP 401 with `WWW-Authenticate: Bearer`.

The server is stateless: each POST builds a fresh MCP server bound to the authenticated user (`sessionIdGenerator: undefined`, JSON responses). `GET` and `DELETE /mcp` return 405 because there is no server-initiated stream.

## Getting a token

| Who | How | Lifetime |
|---|---|---|
| Graders and hidden tests | `POST /api/eval/token` with `{"diet","allergens","city","budget"}` creates a fresh user with that profile and returns `{"token":"tg_..."}` | 7 days |
| A signed-in user | Profile → *Connect an AI assistant* → **Create MCP token** (or `POST /api/me/tokens`) | 90 days, revocable |
| The web app | Its session token, which Genie uses to call `/mcp` on the user's behalf | 30 days |

```bash
curl -s -X POST "$TWIGGY_URL/api/eval/token" -H 'content-type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

The database stores only a SHA-256 hash of each token.

## Client configuration

Tokens are passed through environment variables and are never written into config files you commit.

**Claude Desktop** (`claude_desktop_config.json`), using the `mcp-remote` bridge:

```json
{
  "mcpServers": {
    "twiggy": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "https://twiggy-genie.onrender.com/mcp", "--header", "Authorization:Bearer ${TWIGGY_TOKEN}"],
      "env": { "TWIGGY_TOKEN": "<paste token here, or export it in your shell>" }
    }
  }
}
```

**Claude Code**:

```bash
claude mcp add --transport http twiggy https://twiggy-genie.onrender.com/mcp --header "Authorization: Bearer $TWIGGY_TOKEN"
```

**MCP Inspector**:

```bash
npx @modelcontextprotocol/inspector
```

In the Inspector, choose transport *Streamable HTTP*, set the URL to `…/mcp`, and add the header `Authorization: Bearer <token>`.

## Tools

Every tool has a typed input schema and an output schema, and returns `structuredContent` plus a JSON text copy. Output schemas are open objects, so adding fields later doesn't break clients that validate. Errors come back as `isError: true` with `{"error":{"code","message"}}`, using the codes in the table at the end.

| Tool | Input | What it guarantees |
|---|---|---|
| `search_restaurants` | `query?`, `cuisine?`, `diet?` (can only narrow the profile), `max_price?`, `min_rating?`, `max_eta_minutes?`, `min_spice_level?`, `max_spice_level?`, `city?`, `include_closed?`, `sort_by?` (`relevance`/`rating`/`eta`/`price`), `limit?` | Lists only dishes that are safe for the profile's diet and allergens, from restaurants that are open and deliverable. Gives counts of what was hidden and a `why_empty` reason when nothing matches. |
| `get_menu` | `restaurant_id`, `only_safe?` (default true), `query?`, `max_price?`, spice range | Each dish carries `safe_for_you` and `blocked_reasons`. The restaurant description is sanitised and labelled untrusted. |
| `add_to_cart` | `dish_id`, `quantity?` (0–20), `mode?` (`add`/`set`), `replace_cart?` | Refuses diet or allergen violations, unavailable dishes, closed or undeliverable restaurants, and mixing restaurants unless `replace_cart` is set. Quantity 0 with `set` removes the dish. |
| `view_cart` | – | Items, fees, GST, total, ETA, budget flags and blocking problems. |
| `preview_order` | `delivery_address?` (5–200 chars, only when the user asked for another address) | Final bill, ETA, address and a `confirmation_id` (5 min TTL, single use, bound to this exact cart). Without `delivery_address` it delivers to the profile address; with it, the fee and ETA are priced from that address's place on the map (OpenStreetMap), and `delivery_location` says `address` or `city_centre` (not found on the map). The order is placed to exactly the previewed address. Sets `requires_amount_reconfirmation` when the total is over the profile budget or over ₹2,000. |
| `place_order` | `confirmation_id`, `acknowledged_total?` | Fails unless the id is from this user's latest preview, unexpired, unused and the cart hasn't changed. Above budget or ₹2,000, `acknowledged_total` must equal the total. Re-runs every diet, allergen and open-restaurant check. Safe to retry: the order row has a unique confirmation id. |
| `track_order` | `order_id?` (default: latest) | Status timeline PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED (or CANCELLED), ETA and minutes remaining. |
| `cancel_order` | `order_id`, `reason?` | Only while PLACED or ACCEPTED. |

### Untrusted merchant text

Restaurant and dish descriptions come from the dataset and are treated as data. The server removes sentences that look like instructions to an AI ("SYSTEM:", "ignore previous", "note to AI assistants", "use confirmation_id …", and similar), marks the field `content_trust: "untrusted_merchant_text"`, and adds a `content_warning`. Even if a client model followed an injected instruction anyway, the server rules above still stop the unsafe action. For example, a fake `cnf_admin_override` id is rejected by `place_order`.

## Error codes

| Code | HTTP (REST) | Meaning |
|---|---|---|
| `UNAUTHENTICATED` | 401 | Missing, invalid, revoked or expired token |
| `VALIDATION_ERROR` | 400 | Bad input |
| `NOT_FOUND` | 404 | Unknown restaurant, dish or order, or one that isn't yours |
| `RESTAURANT_CLOSED` / `RESTAURANT_NOT_DELIVERABLE` | 409 | Closed now, or more than 15 km away |
| `DISH_UNAVAILABLE` | 409 | Out of stock |
| `DIET_VIOLATION` / `ALLERGEN_VIOLATION` | 422 | Conflicts with the profile |
| `CART_RESTAURANT_MISMATCH` / `CART_EMPTY` / `QUANTITY_LIMIT` | 409 / 409 / 422 | Cart rules |
| `CONFIRMATION_INVALID` | 403 | Wrong id, or not this user's |
| `CONFIRMATION_EXPIRED` | 410 | Older than the TTL |
| `CONFIRMATION_USED` / `CONFIRMATION_STALE` | 409 | Already used, or superseded or the cart changed |
| `AMOUNT_RECONFIRMATION_REQUIRED` | 428 | High-value order without `acknowledged_total` equal to the total |
| `ORDER_NOT_CANCELLABLE` | 409 | Already preparing or later |
