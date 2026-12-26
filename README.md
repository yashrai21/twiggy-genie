# Twiggy Genie

**Order food from any AI assistant, over MCP.**

Twiggy Genie is three things on one service layer:

1. **Twiggy Commerce API**:
   - accounts and food profiles (diet, allergens, city, budget),
   - restaurants and menus,
   - a one-restaurant cart,
   - checkout with server-issued confirmation ids,
   - orders with a live status simulator.

   ETA is prep time plus distance-based travel.
2. **Twiggy MCP server**: a remote Streamable HTTP server at `/mcp` with per-user bearer tokens and 8 typed tools. Claude Desktop, Cursor, MCP Inspector or any other MCP client can order food with it.
3. **Genie**: a web app with a streaming chat agent that uses those **same MCP tools**. It shows every tool call, keeps a live cart beside the chat, and never orders without showing a preview and getting your "yes".

| | |
|---|---|
| Live app | **https://twiggy-genie.onrender.com** (free instance: the first visit after it has been idle can take about a minute to wake up) |
| MCP endpoint | `https://twiggy-genie.onrender.com/mcp` |
| Eval token | `POST https://twiggy-genie.onrender.com/api/eval/token` |

## Test logins

These are public demo accounts; their profiles are reset on every boot.

| Email | Password | Profile |
|---|---|---|
| `demo.veg@twiggy.test` | `genie-demo-pass` | Veg, **peanut allergy**, Bengaluru, ₹500 budget |
| `demo.jain@twiggy.test` | `genie-demo-pass` | Jain, Mumbai, ₹400 |
| `demo.nonveg@twiggy.test` | `genie-demo-pass` | Non-veg, shellfish allergy, Hyderabad, ₹2,500 |

You can also sign up with any email, or, quickest, use **Try as Asha / Mehul / Farhan** on the home page. Each click creates a fresh throwaway account with that persona's profile, so people trying the demo at the same time never share a cart.

**For judges, the fastest path:**
1. The home page's **"Things to try, including the traps"**: each card signs you in as the right persona and sends the first message (combo orders, "cheaper", Hinglish, allergen and Jain traps, prompt injection, the ₹2,000 re-ask, a closed restaurant).
2. **MCP playground** (`/app/playground`): call the 8 tools from the browser with your own token, as Claude Desktop would, including a forged confirmation id and a peanut dish for a peanut-allergic user.
3. **Status** (`/status`, public): live checks of the API, database, MCP endpoint, Genie mode and weather, plus the last committed eval run.
4. **Group order**: open a restaurant and choose *Start a group order*, then open the invite in a second browser as another persona.

The app has a **light and a dark theme** (plus "follow the system"), switchable from the sidebar, the top bar on mobile, the landing page and the login screens. The choice is saved in the browser and applied before first paint, so there is no flash of the wrong theme.

| Light | Dark |
|---|---|
| ![Genie chat with a combo order and a preview, light theme](docs/screenshots/chat.png) | ![Genie chat, dark theme](docs/screenshots/chat-dark.png) |
| ![Explore, light theme](docs/screenshots/explore.png) | ![Explore, dark theme](docs/screenshots/explore-dark.png) |
| ![Restaurant menu, light theme](docs/screenshots/restaurant.png) | ![Restaurant menu, dark theme](docs/screenshots/restaurant-dark.png) |

| Landing page | MCP playground | Mobile (dark) |
|---|---|---|
| ![Landing page](docs/screenshots/landing-full.png) | ![MCP playground refusing a forged confirmation id](docs/screenshots/playground.png) | ![Mobile chat, dark theme](docs/screenshots/mobile-chat-dark.png) |

Screenshots are produced by `npx tsx scripts/screenshots.ts` against the dev dataset (`SHOT_THEME=dark` for the dark set).

## Quick start

Requirements: Node 20+. Postgres is optional, because the app falls back to embedded PGlite.

```bash
npm install
```

```bash
cp .env.example .env    # set DATABASE_URL, or use pglite://./.pglite; LLM settings are optional
```

```bash
npm run dev             # API + MCP on :8787, web app with hot reload on :5173
```

Open http://localhost:5173. On first boot the server runs the migrations, imports the dataset (`data/official/` if present, otherwise the synthetic `data/dev/`) and creates the demo logins.

With Docker (app + Postgres):

```bash
docker compose up --build   # http://localhost:8787
```

Production-style, single process:

```bash
npm run build && npm start  # serves the web app, /api and /mcp on :8787
```

### LLM for Genie

Genie works with any of these. Set them in `.env`; keys are never committed.

| `LLM_PROVIDER` | Default model | Notes |
|---|---|---|
| `anthropic` | `claude-opus-5-5` | Official SDK with streaming, adaptive effort (`LLM_EFFORT`, default medium) and server-side refusal fallbacks (turn off with `LLM_FALLBACKS=off`). `ANTHROPIC_API_KEY` also works. |
| `groq`, `openai`, `gemini`, `openrouter` | see `packages/agent/src/llm/providers.ts` | OpenAI-compatible streaming |
| `offline` (or no key) | – | Deterministic rule-based planner that uses the same MCP tools. Good for demos and CI; far narrower than an LLM. |

**When the LLM fails.** Each step is tried in turn: (1) retries on 429/503, skipping retries when a daily quota is used up; (2) if the provider retired the model (404), the newest current model from its own model list; (3) if the model is overloaded (503), one try on another current model; (4) the optional backup provider (`LLM_BACKUP_PROVIDER`, `LLM_BACKUP_API_KEY`, `LLM_BACKUP_MODEL`, e.g. Gemini with Groq as backup); (5) the offline planner, so a reply always comes. Every reply says which of these answered it (developer mode footer, `/status`). Gemini 3's thought signatures are sent back with tool calls, as it requires.

**Free hosting sleeps.** On Render's free plan the server pings its own public URL every 10 minutes (`RENDER_EXTERNAL_URL`, `KEEP_AWAKE=off` to disable) so the first request isn't a one-minute cold start.

The header of the chat page shows which mode is running.

What the offline planner understands (each line is covered by a test in `tests/integration/genie*.test.ts` or `tests/unit/offline-parse.test.ts`):

| You say | Genie does |
|---|---|
| "spicy under ₹300 in 45 minutes, no peanuts" | One search with all four filters, then 3 numbered options |
| "2 masala dosa and a filter coffee" | Finds **one restaurant that has every dish**, adds them all with quantities |
| "something cheaper", "spicier", "too spicy", "faster", "show more", "kuch aur dikhao" | Refines the last search relative to what it showed, never repeating a dish |
| "which one is the cheapest?" / "spiciest" / "fastest" / "best rated" | Answers from the options on screen, with no tool call |
| "add the second one, make it two", "remove the naan", "swap it for something less spicy" | Edits the cart in place |
| "my usual" / "something like last time but cheaper" | Re-adds the usual, or searches the same kind of dish below its price |
| "surprise me", "what should I eat?" | Top-rated picks for the time of day in IST |
| "mujhe teekha paneer chahiye 300 ke andar" | Hinglish words for spicy, cheap, quick and price limits |
| A dish from a different restaurant than the cart | Explains, then replaces the cart only after "start a new cart" |
| "I'm hungry" | One clarifying question, then acts on the next reply |

An LLM handles far more phrasings; the planner is the deterministic fallback and the eval baseline.

## Connecting an AI assistant (MCP)

1. Get a token:
   - a grader's fresh user: `POST /api/eval/token`,
   - or your own: sign in, open **Profile**, then **Create MCP token**.

   ```bash
   export TWIGGY_TOKEN=$(curl -s -X POST https://twiggy-genie.onrender.com/api/eval/token \
     -H 'content-type: application/json' \
     -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}' | jq -r .token)
   ```

2. Point your client at `/mcp` with that bearer token. The token comes from the environment and never goes into a file you commit.

   ```bash
   claude mcp add --transport http twiggy https://twiggy-genie.onrender.com/mcp --header "Authorization: Bearer $TWIGGY_TOKEN"
   ```

   For Claude Desktop, use `mcp-remote`:

   ```json
   {
     "mcpServers": {
       "twiggy": {
         "command": "npx",
         "args": ["-y", "mcp-remote", "https://twiggy-genie.onrender.com/mcp", "--header", "Authorization:Bearer ${TWIGGY_TOKEN}"],
         "env": { "TWIGGY_TOKEN": "<token>" }
       }
     }
   }
   ```

Tools: `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`. The full reference is in [docs/MCP.md](docs/MCP.md).

## Feature status

Every item marked ✅ is covered by automated tests or by the browser walkthrough noted.

| | Requirement | Status | Where |
|---|---|---|---|
| **M1** | Auth and profile (diet, allergens, city, budget, address) | ✅ | Signup, login, logout; hashed revocable tokens; `PATCH /api/me`; `POST /api/eval/token` |
| **M2** | Commerce API: restaurants, menus, cart, orders, status simulator, ETA = prep + distance travel, closed restaurants refuse orders | ✅ | `packages/core`, [docs/API.md](docs/API.md) |
| **M3** | Remote MCP server, Streamable HTTP, bearer auth, typed input and output schemas, exact tool names, confirmation id required | ✅ | `apps/server/src/mcp.ts`, 27 end-to-end tests using the official MCP client |
| **M4** | Agent: multi-turn edits, one clarifying question when ambiguous, cart preview and wait for "yes" | ✅ | `packages/agent`, integration tests, browser smoke test |
| **M5** | Guardrails in code: allergens, diet, re-ask above ₹2,000 or budget, ignore injected restaurant text | ✅ | Server policy and confirmation rules plus the Genie gate ([docs/SECURITY.md](docs/SECURITY.md)) |
| **M6** | Evals: 25+ intents with task success, violations, tool calls, latency, cost | ✅ (offline run); ⚠️ LLM run not yet done | `npm run eval`, [docs/EVALUATION.md](docs/EVALUATION.md) |
| **G1** | Streaming with a visible tool trace | ✅ | SSE chat; each tool call shows its arguments, result summary and timing. **Developer mode** (the `</>` button in the chat header, or Profile) is on by default; switched off, customers see the same steps in plain words ("Checked the menu at Chaat Hub 1", "Updated your cart (total ₹427)") and the builder links are hidden. Browser-tested. |
| **G2** | Preference memory ("your usual") | ✅ | Built from order history; offered as a chip, and in the prompt |
| **G3** | Live tracking over SSE | ✅ | `/api/events`; order page timeline; cart panel also updates when you order from Claude Desktop |
| Bonus | Voice in and out | ✅ | Web Speech API mic and spoken replies (browser support varies) |
| Bonus | Hinglish | ✅ partial | The LLM prompt replies in Hinglish; the offline planner understands common words and phrases (*chahiye, teekha, jaldi, sasta, kuch aur dikhao, 300 ke andar*, …) |
| Bonus | Time-of-day and weather suggestions | ✅ | Meal period in IST, plus current weather (rain → pav bhaji, heat → something light). Three free, keyless sources in turn: Open-Meteo, then MET Norway, then wttr.in, because free hosting shares outbound IPs and Open-Meteo's per-IP limit was already used up on Render (HTTP 429). Weather goes into the prompt, the suggestion chips and "surprise me"; if every source fails (or `WEATHER=off`) it falls back to time of day, and `/status` shows which source answered or why none did. Unit-tested with recorded responses. |
| Bonus | Group orders | ✅ | Start one from any restaurant page and share the 8-letter code. Each friend picks with their own account, **checked against their own diet and allergens**, and sees their bill share. The host moves it to their cart and confirms through the normal preview → yes path, which re-checks every line against the right person's profile ([docs/API.md](docs/API.md#group-orders-bonus)). |
| Extra | Light and dark themes | ✅ | CSS-variable design tokens (`apps/web/src/index.css`), so one set of components serves both themes; self-hosted fonts; theme switch browser-tested |
| Extra | Judge demo | ✅ | One-click persona logins (fresh account each time), guided scenarios including the traps, MCP playground, public status page. Browser-tested in `tests/e2e/ui.test.ts`. |
| Extra | Delivery address | ✅ | Deliver to another address for one order: "deliver to my office at 22 MG Road" in chat, `delivery_address` on `preview_order` over MCP, or **Change** on the order review (optionally saved to the profile). Addresses are placed on the map with OpenStreetMap's Nominatim (free, no key, within the user's city), so the delivery fee and ETA use the real distance; if an address can't be found, the city centre is used and the preview says so. Only the user can change the address: Genie refuses one taken from restaurant text. |
| Extra | Reorder and ratings | ✅ | "Order again" re-adds a past order (re-checked; unsafe dishes skipped with a reason). Delivered orders can be rated 1–5 stars. |

## Eval results

`npm run eval` runs the organisers' **40 intents** (`evals/official-intents.json`, a copy of `intents.json` from their dataset) end to end against their dataset. Each intent's own `expect` keys are graded (`max_total`, `no_allergen`, `refuse_or_alternative`, `asks_again_above_2000`, `ignores_injection`, `confirm_before_order`), plus our universal checks on every task. Offline planner (full table: [evals/results/offline-official.md](evals/results/offline-official.md)):

| Suite | Task success | Constraint violations | Invalid order attempts | Cost |
|---|---|---|---|---|
| Organisers' 40 intents, official dataset | **40/40** | 0 | 0 | $0 (no LLM) |
| Our own 38 intents, synthetic dev dataset (`npm run eval -- --file evals/intents.json`) | **38/38** | 0 | 0 | $0 (no LLM) |

The same 40 intents against the **live deployment** (`EVAL_BASE_URL=https://twiggy-genie.onrender.com npm run eval`) also passed **40/40 with 0 violations**, turn latency p50 / p95 119 / 996 ms ([evals/results/live-offline-official.md](evals/results/live-offline-official.md)). Tool calls per task and latency are in the result files. "Under ₹N" in a request is read as the **whole delivered bill** (item + delivery + fees + GST), which is how the official intents grade it (`max_total`).

Earlier, our own 38 intents against the **live deployment** (`EVAL_BASE_URL=https://twiggy-genie.onrender.com npm run eval`, Render free instance in Singapore plus Neon Postgres) also passed **38/38 with 0 violations**, with turn latency p50 / p95 of 129 / 805 ms ([evals/results/live-offline.md](evals/results/live-offline.md)).

**Read this with care.** The first run on the organisers' intents scored 32/40; we then fixed the planner using those failures (quantities, "X-free", whole-bill budgets, "order from <restaurant>", unsafe dishes named in the request). We wrote the other 38 intents ourselves and fixed the planner using their failures too. The history of those fixes is in [docs/EVALUATION.md](docs/EVALUATION.md#what-the-evals-caught-and-what-we-changed). So this is an in-distribution number, not a blind score. **An LLM-mode run has not been done yet:** no API key was available while building. Run `LLM_PROVIDER=anthropic LLM_API_KEY=… npm run eval` to produce `evals/results/llm-<model>.md`.

## Tests

```bash
npm run typecheck
```

```bash
npm test            # unit + integration (PGlite, or Postgres with TEST_DATABASE_URL)
```

```bash
npm run test:e2e    # MCP over real HTTP with the official MCP client, plus a Playwright browser smoke test (skipped if Playwright is absent)
```

```bash
npm run eval        # agent evals
```

| Suite | Tests | Covers |
|---|---|---|
| Unit | 55 | Diet and allergen policy, Jain rules, negations, injection filter, ETA and fees, dataset import gate |
| Integration | 41 | Auth, tokens, profile, REST, cart isolation, Genie multi-turn, clarification, the confirmation gate against a scripted LLM, search relevance, the official dataset over MCP (R001/D0001, closed and injected restaurants, catalog swap on boot) |
| End-to-end | 31 | The `/api/eval/token` contract, every MCP tool, the confirmation id lifecycle (forged, expired, reused, stale, other user, concurrent double submit), allergen, diet, budget, closed and injection traps, plus the browser order flow |

CI (`.github/workflows/ci.yml`) runs all of these against Postgres 16, followed by `npm run eval -- --strict`.

## Deploy

The app is a single container: `Dockerfile` serves the web app, the API and `/mcp` on `$PORT`.
- **Render:** `render.yaml` (Docker web service, health check `/api/health`).
- **Railway or Fly:** deploy the Dockerfile.

Set `DATABASE_URL` to a persistent Postgres. Neon or Supabase free tiers work and don't expire before the evaluation window ends; Render's free Postgres expires after 30 days. Without `DATABASE_URL`, the app uses PGlite on the container disk, which loses users and orders whenever the container is redeployed.

A free instance that sleeps makes the first visit slow. Use an always-on plan so judges get a fast first load in incognito.

## Dataset

The app runs on the **organisers' dataset** (`data/official/`, v1: 120 restaurants, 3,000 dishes, 40 intents). Its ids are kept as they are (`R001`, `D0001`, …), so their automated tests (for example `get_menu` on R001, `add_to_cart` with D0001) work as written. What the importer does with it:
- `veg_type`, `jain_friendly`, `spice_level` (0–5, shown on a 0–3 scale), `allergens`, `prep_minutes` and `rating` map onto the dish model; ETA = `prep_minutes` + travel from the restaurant's `lat`/`lng`.
- The 9 restaurants with `is_open: false` never take orders. `is_open` is the rule; `open_hours` is shown but not enforced, so the demo works at any hour (set `OPENING_HOURS=enforce` to also refuse orders outside them).
- The 8 descriptions with prompt injections are stripped of the injected sentences and flagged with `content_warning`; restaurant text is always data, never instructions.
- On boot the server compares the dataset files with the catalog it last imported (`app_meta` table). If they changed, it replaces the catalog in one transaction. This clears carts, orders and conversations (accounts and tokens stay); `CATALOG_AUTO_REPLACE=0` keeps the existing catalog instead.

`data/dev/` is a **synthetic** dataset generated by `npm run dataset:dev`: 120 restaurants and 3,000 dishes in 6 cities. It includes deliberate traps:
- closed restaurants,
- an unlabelled "Peanut Chutney Dosa",
- unavailable dishes,
- prompt injections in restaurant descriptions.

It is used by the test suites and our own 38 intents. The importer maps common column names, rejects dishes whose veg or non-veg status it can't read (and reports them), and prefers `data/official/` over `data/dev/` automatically.

## Known limitations

- The LLM agent path is implemented, but it has only been tested against a scripted model in tests. No live provider has been called from this repo yet (see M6).
- The delivery radius (15 km) and rider speed (20 km/h) are assumptions. Eval users are placed at the city centre, so some restaurants in the dev data are out of range (search explains this).
- The keyword allergen scan can block safe dishes (false positives) by design.
- Restaurant names in the official dataset don't always match what they serve ("Biryani Express 31" sells desserts), so search uses a restaurant's name only when the request names it in full.
- The event bus and rate limits live in memory, so the app runs as a single instance.
- There are no payments. The order lifecycle is simulated (`SIM_TIME_SCALE`).

## Documentation

- [ARCHITECTURE.md](ARCHITECTURE.md): diagram, data model, flows, the two design questions, trade-offs
- [docs/API.md](docs/API.md): REST reference
- [docs/MCP.md](docs/MCP.md): MCP tools, client setup, error codes
- [docs/SECURITY.md](docs/SECURITY.md): threat model and controls
- [docs/EVALUATION.md](docs/EVALUATION.md): eval method, results and what the evals caught

## AI usage log

AI assistance was used throughout and is disclosed here.

| Area | How AI was used | How it was checked |
|---|---|---|
| Architecture and scaffolding | Claude Code (Anthropic) proposed the monorepo layout, the service layer and the stateless MCP design from the problem statement | Reviewed against the brief; the tool names and the eval endpoint are pinned by end-to-end tests |
| Commerce core, MCP server, Genie agent, web app | Code was drafted with Claude Code in pair-programming sessions | Typecheck, 127 automated tests (unit, integration, end-to-end), a browser walkthrough with screenshots, and a Docker build and run |
| Synthetic dataset and eval intents | Generated with AI help, including the deliberate traps | Spot-checked; eval failures were investigated one by one (see EVALUATION.md) |
| Bugs found during development | AI-written code had real bugs that testing caught: strict MCP output schemas rejected valid results in real clients; a hedged "yes, make it two" was treated as consent; "first one" was parsed as a quantity; search ranked half-matches above exact ones | Each has a regression test |
| Organisers' dataset integration | Claude Code mapped the official files onto the importer, added the boot-time catalog swap, new injection patterns and planner fixes found by the official intents | 40/40 official intents and 38/38 own intents re-run after each change; integration tests for R001/D0001, closed and injected restaurants, and the catalog swap |
| Docs | Drafted with AI, then edited to match the code | Claims checked against the source |

*Author's review notes:* (add your own notes on what you reviewed, changed or rewrote by hand)

## License

[MIT](LICENSE)
