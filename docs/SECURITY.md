# Security and safety model

The core design decision is that every rule that protects the user lives in the **server**, behind the MCP tools and REST routes. It does not depend on the model following instructions. Genie's prompt and gate are a second layer, not the only one.

## Threats and controls

| Threat | Control | Where | Tested in |
|---|---|---|---|
| An assistant orders without the user's consent | `place_order` needs a `confirmation_id` from `preview_order`. The id is random (144 bits), tied to the user and to a hash of the exact cart, expires after 300 s, works once, and is voided by any newer preview or cart change. The confirmation row is locked `FOR UPDATE` and `orders.confirmation_id` is `UNIQUE`, so two concurrent submits can't both succeed. | `packages/core/src/services/checkout.ts` | `tests/e2e/mcp.test.ts` (forged, expired, reused, stale, other user's, concurrent double submit) |
| Genie places an order the user didn't approve | Code-level gate before `place_order` runs. The preview must have been shown in an earlier turn, the call must use that preview's id, and the user's latest message must be an explicit yes. A hedged reply like "yes but make it two" doesn't count. `cancel_order` and `replace_cart` are blocked unless the user asked for them. | `packages/agent/src/gate.ts`, `genie.ts` | `tests/integration/genie.test.ts` (scripted LLM tries to order early or cancel after an injection) |
| Allergen or diet violation | Every add, preview and place re-checks each dish against the profile: dataset labels, allergen synonyms and groups ("nuts" covers peanut and tree nut), name and description keyword scans, and Jain exclusions. A request can narrow the diet but never loosen it. Search and menus hide unsafe dishes by default. | `packages/core/src/domain/policy.ts` | `tests/unit/policy.test.ts`, e2e allergen and diet traps, eval grader |
| A group order sneaks an unsafe dish past someone | Each group dish is checked against the profile of the person who added it, and that person is recorded on the cart line (`cart_items.for_user_ids`). Preview and place re-check each line against those profiles, read fresh, so a friend who changes their diet after adding a dish blocks the order. The host's own dishes are still checked against the host. Only the host can check out or cancel, and a group takes no dishes once it is in the host's cart. Invite codes are 40 random bits, expire after 4 hours, and show first names only. | `services/groups.ts`, `cart.ts` | `tests/integration/groups.test.ts`, browser test |
| Expensive mistakes | Above the profile budget or ₹2,000, `place_order` also needs `acknowledged_total` equal to the total. Genie only sends it when the preview the user said yes to showed that exact total. | `checkout.ts`, `gate.ts` | e2e budget tests, evals `budget-*` |
| Prompt injection in restaurant or dish text | Instruction-like sentences are removed, fields are labelled `untrusted_merchant_text`, Genie wraps tool results as data, and the server rules above still hold if a model obeys anyway. A fake `cnf_admin_override` gets `CONFIRMATION_INVALID`. | `packages/core/src/domain/untrusted.ts` | unit tests, e2e injection tests, evals `inject-*` |
| Closed restaurants | `add_to_cart`, `preview_order` and `place_order` refuse closed restaurants, using the `is_open` flag plus opening hours in IST. | `catalog.ts`, `checkout.ts` | e2e, evals `closed-01` |
| One user reads or changes another's data | Every query is scoped by the authenticated user id. Orders, carts and confirmations owned by someone else return `NOT_FOUND`. | services | e2e isolation tests |
| Stolen tokens | Opaque random tokens (`tg_` + 256 bits). Only SHA-256 hashes are stored. They expire (session 30 d, MCP 90 d, eval 7 d) and can be revoked from the profile page. Tokens are never put in URLs. | `services/auth.ts` | integration tests |
| Password attacks | bcrypt (cost 10). A dummy-hash comparison keeps response time the same for unknown emails. Login and signup are limited to 20/min per IP. Eval users can't log in with a password. | `services/auth.ts`, `app.ts` | integration tests |
| Abuse and cost blow-ups | Per-token rate limits on `/api/chat` (30/min) and `/mcp` (600/min). Body limit 256 KB. Genie is capped at 8 tool-calling steps per turn. Quantity is capped at 20. | `app.ts`, `genie.ts` | – |
| Bad input | zod schemas on every route and tool, and parameterised SQL everywhere. | – | – |
| XSS and clickjacking | React escapes all text. The chat Markdown renderer builds elements and never sets HTML. CSP `script-src 'self'`, `X-Frame-Options: DENY` and `nosniff`. | `apps/web`, `app.ts` | browser smoke test |
| Secrets in the repo | No keys in code. `.env` is git-ignored and only `.env.example` (no values) is committed. The LLM key is read from the environment on the server and never sent to the browser. Hosted Postgres TLS certificates are verified. | `.gitignore`, `providers.ts`, `db.ts` | – |

## What is deliberately not covered

- **The dataset is trusted for its labels.** If a dish is labelled vegetarian with no allergens but is actually unsafe, the keyword scan is the only backstop. The importer rejects dishes whose veg or non-veg status it can't read, rather than guessing.
- **Demo logins are public.** They are throwaway accounts for judges; their profiles are reset on every boot. Set `SEED_DEMO_USERS=0` in a real deployment.
- **There is no payment step.** Orders are simulated, and group bill shares are shown, not collected.
- **A group dish is the person's own choice.** The host can see each person's dishes before checking out, but a host with a peanut allergy is not blocked from ordering a friend's peanut dish for that friend. That is the point of the feature, and the host confirms the final order.
- **Single instance.** Rate limits and the event bus live in memory. Running more than one instance would need Redis or Postgres `LISTEN/NOTIFY`.
