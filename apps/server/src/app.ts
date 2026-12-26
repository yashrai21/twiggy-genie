import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import cors from "@fastify/cors";
import rateLimit from "@fastify/rate-limit";
import fastifyStatic from "@fastify/static";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { BackupLlmProvider, llmHealth, McpToolClient, mealPeriod, providerFromEnv, runGenieTurn, type AgentMessage, type GenieState, type LlmProvider } from "@twiggy/agent";
import { DomainError, HTTP_STATUS, type Services, type UserProfile } from "@twiggy/core";
import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
import { DEMO_USERS } from "./demo.js";
import { buildMcpServer, TOOL_NAMES } from "./mcp.js";

export interface AppOptions {
  services: Services;
  /** Base URL Genie uses to reach this server's /mcp (loopback). */
  selfUrl?: () => string;
  llm?: LlmProvider | null;
  webDist?: string | null;
  logger?: boolean;
}

type AuthedUser = UserProfile & { token_id: string; token_kind: string };

function bearer(req: FastifyRequest): string | undefined {
  const h = req.headers.authorization;
  return h?.startsWith("Bearer ") ? h.slice(7).trim() : undefined;
}

/** Rate-limit key: per bearer token (hashed) when present, else per client IP. */
function limitKey(req: FastifyRequest): string {
  const b = bearer(req);
  return b ? `t:${createHash("sha256").update(b).digest("base64url").slice(0, 22)}` : `ip:${req.ip}`;
}

export async function buildApp(opts: AppOptions) {
  const { services } = opts;
  const llm = opts.llm === undefined ? providerFromEnv() : opts.llm;
  const demoTry = process.env.DEMO_TRY !== "0";
  const startedAt = new Date().toISOString();
  const app = Fastify({ logger: opts.logger ?? false, trustProxy: true, bodyLimit: 256 * 1024 });

  const origins = (process.env.CORS_ORIGINS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  await app.register(cors, { origin: origins.length ? origins : false, exposedHeaders: ["mcp-session-id"] });
  app.addHook("onSend", async (_req, reply) => {
    reply.header("X-Content-Type-Options", "nosniff");
    reply.header("X-Frame-Options", "DENY");
    reply.header("Referrer-Policy", "strict-origin-when-cross-origin");
    if (String(reply.getHeader("content-type") ?? "").startsWith("text/html")) {
      reply.header("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data: https:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
    }
  });
  await app.register(rateLimit, { global: false });
  // Accept an empty body with a JSON content type (e.g. POST /api/auth/logout from fetch wrappers).
  app.removeContentTypeParser("application/json");
  app.addContentTypeParser("application/json", { parseAs: "string" }, (_req, body, done) => {
    if (!body || !String(body).trim()) return done(null, {});
    try { done(null, JSON.parse(String(body))); } catch { const e: any = new Error("Invalid JSON body"); e.statusCode = 400; done(e, undefined); }
  });

  app.setErrorHandler((err: any, _req, reply) => {
    if (err instanceof DomainError) return reply.status(HTTP_STATUS[err.code]).send({ error: { code: err.code, message: err.message, ...err.details } });
    if (err.statusCode === 429) return reply.status(429).send({ error: { code: "RATE_LIMITED", message: "Too many requests, slow down." } });
    if (err.validation || err.statusCode === 400) return reply.status(400).send({ error: { code: "VALIDATION_ERROR", message: err.message } });
    app.log.error(err);
    return reply.status(500).send({ error: { code: "INTERNAL", message: "Unexpected server error" } });
  });

  const auth = async (req: FastifyRequest): Promise<AuthedUser> => services.auth.authenticate(bearer(req));
  const strict = { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } };

  // ---------------- Health & meta ----------------
  app.get("/api/health", async () => {
    await services.db.query("SELECT 1");
    return { ok: true, db: services.db.kind };
  });
  // The last committed offline eval run, shown on the status page (read once; absent in some builds).
  // The organisers' intents on their dataset come first; our own suite on the dev dataset is the fallback.
  const resultsDir = join(dirname(fileURLToPath(import.meta.url)), "../../../evals/results");
  let evalSummary: unknown = null;
  for (const [file, suite] of [["offline-official.json", "official intents"], ["offline.json", "own intents (dev dataset)"]] as const) {
    try { const e = JSON.parse(readFileSync(join(resultsDir, file), "utf8")); evalSummary = { ...e.summary, by_category: e.by_category, suite }; break; } catch { /* not shipped */ }
  }

  app.get("/api/meta", async () => ({
    started_at: startedAt,
    evals: evalSummary,
    demo: { try_personas: demoTry, personas: demoTry ? DEMO_USERS.map(({ key, name, blurb, city, diet }) => ({ key, name, blurb, city, diet })) : [] },
    cities: await services.catalog.cities(),
    catalog: await services.catalog.stats(),
    genie: llm ? { mode: "llm", provider: llm.provider, model: llm.model, ...(llm instanceof BackupLlmProvider ? { chain: llm.providers.map((p) => `${p.provider}/${p.model}`) } : {}), fallback: llm instanceof BackupLlmProvider ? "backup LLM, then the offline planner" : "offline planner when the LLM fails", health: llmHealth() } : { mode: "offline", provider: "rule-based-planner", model: null },
    mcp: { endpoint: "/mcp", transport: "streamable-http", tools: TOOL_NAMES },
    weather: { enabled: services.weather.enabled, source: services.weather.lastSource, last_ok_at: services.weather.lastOkAt, last_error: services.weather.lastError },
  }));

  // ---------------- Auth ----------------
  app.post("/api/auth/signup", strict, async (req, reply) => reply.status(201).send(await services.auth.signup(req.body)));
  app.post("/api/auth/login", strict, async (req) => services.auth.login(req.body));
  // "Try it as Asha": a fresh throwaway user with a demo persona's profile (DEMO_TRY=0 disables).
  app.post("/api/auth/demo", strict, async (req, reply) => {
    const key = String((req.body as any)?.persona ?? "");
    const p = DEMO_USERS.find((d) => d.key === key);
    if (!demoTry || !p) return reply.status(404).send({ error: { code: "NOT_FOUND", message: "No such demo persona" } });
    return services.auth.createDemoUser(p);
  });
  app.post("/api/auth/logout", async (req) => {
    const t = bearer(req);
    if (t) await services.auth.logout(t);
    return { ok: true };
  });

  /** Required evaluation contract: a fresh user with this profile, and a bearer token for /mcp. */
  app.post("/api/eval/token", { config: { rateLimit: { max: 300, timeWindow: "1 minute" } } }, async (req, reply) => {
    const { token } = await services.auth.createEvalUser(req.body);
    return reply.status(200).send({ token });
  });

  // ---------------- Profile & MCP tokens ----------------
  app.get("/api/me", async (req) => {
    const u = await auth(req);
    const { token_id, token_kind, ...user } = u;
    return { user, usual: await services.orders.usual(u) };
  });
  // Bonus: time-of-day and weather suggestions for the chat page.
  app.get("/api/suggestions", async (req) => {
    const u = await auth(req);
    const meal = mealPeriod();
    const weather = await services.weather.forCity(u.city);
    const byWeather: Record<string, string[]> = {
      rain: ["Rainy day? Something hot and spicy under ₹400", "Something that arrives in 45 minutes"],
      hot: ["Something mild under ₹350", "Something that arrives in 45 minutes"],
      cold: ["Something hot and spicy under ₹400", "Dinner for two under ₹900"],
      pleasant: [],
    };
    // Generic on purpose: the dishes on offer differ from city to city in the organisers' dataset,
    // and each of these returns options for every demo persona (checked against the official data).
    const byMeal: Record<string, string[]> = {
      breakfast: ["South Indian breakfast under ₹350", "Something mild under ₹350"],
      lunch: ["Something hot and spicy under ₹400", "Something that arrives in 45 minutes"],
      "evening snacks": ["Something mild under ₹350", "Something hot and spicy under ₹400"],
      dinner: ["Dinner for two under ₹900", "Something hot and spicy under ₹400"],
      "late night": ["Something that arrives in 45 minutes", "Something mild under ₹350"],
    };
    return {
      meal: { label: meal.label, ist: meal.ist },
      weather: weather ? { description: weather.description, condition: weather.condition, temp_c: weather.temp_c, source: weather.source } : null,
      prompts: [...(weather ? byWeather[weather.condition] : []), ...(byMeal[meal.label] ?? []), "Surprise me"].slice(0, 4),
    };
  });
  app.patch("/api/me", async (req) => ({ user: await services.auth.updateProfile((await auth(req)).id, req.body) }));
  app.get("/api/me/tokens", async (req) => ({ tokens: await services.auth.listTokens((await auth(req)).id) }));
  app.post("/api/me/tokens", async (req, reply) => {
    const u = await auth(req);
    const label = String((req.body as any)?.label ?? "MCP client").slice(0, 60);
    const t = await services.auth.issueToken(u.id, "mcp", label, 90);
    return reply.status(201).send({ ...t, label, note: "Shown once. Use it as the Bearer token for /mcp." });
  });
  app.delete("/api/me/tokens/:id", async (req) => {
    await services.auth.revokeToken((await auth(req)).id, (req.params as any).id);
    return { ok: true };
  });

  // ---------------- Commerce (same services the MCP tools use) ----------------
  const num = (v: any) => (v === undefined || v === "" ? undefined : Number(v));
  app.get("/api/restaurants", async (req) => {
    const u = await auth(req);
    const q = req.query as any;
    return services.catalog.search(u, {
      query: q.query, cuisine: q.cuisine, diet: q.diet, max_price: num(q.max_price), min_rating: num(q.min_rating),
      max_eta_minutes: num(q.max_eta_minutes), min_spice_level: num(q.min_spice_level), max_spice_level: num(q.max_spice_level),
      include_closed: q.include_closed === "true", sort_by: q.sort_by, limit: num(q.limit),
    });
  });
  app.get("/api/restaurants/:id/menu", async (req) => {
    const u = await auth(req);
    const q = req.query as any;
    return services.catalog.menu(u, { restaurant_id: (req.params as any).id, only_safe: q.only_safe !== "false", query: q.query, max_price: num(q.max_price) });
  });
  app.get("/api/cart", async (req) => services.cart.view(await auth(req)));
  app.post("/api/cart/items", async (req) => services.cart.add(await auth(req), req.body as any, "web"));
  app.delete("/api/cart", async (req) => services.cart.clear(await auth(req), "web"));
  app.post("/api/checkout/preview", async (req) => services.checkout.preview(await auth(req), { delivery_address: (req.body as any)?.delivery_address ?? null }));
  app.post("/api/checkout/place", async (req) => services.checkout.place(await auth(req), req.body as any));
  app.get("/api/orders", async (req) => ({ orders: await services.orders.list(await auth(req)) }));
  app.get("/api/orders/:id", async (req) => services.orders.track(await auth(req), (req.params as any).id));
  app.post("/api/orders/:id/rating", async (req) => services.orders.rate(await auth(req), (req.params as any).id, (req.body as any) ?? {}));
  // Reorder: adds a past order's dishes back to the cart. Each is re-checked; anything no longer
  // safe or available is skipped and reported. replace_cart must be explicit, as in add_to_cart.
  app.post("/api/orders/:id/reorder", async (req) => {
    const u = await auth(req);
    const order = await services.orders.track(u, (req.params as any).id);
    const replace = (req.body as any)?.replace_cart === true;
    const added: string[] = [];
    const skipped: { name: string; reason: string }[] = [];
    let cart: any = null;
    for (const it of order.items as any[]) {
      if (it.for_names && !it.for_self) { skipped.push({ name: it.name, reason: `It was for ${it.for_names.join(", ")} in a group order` }); continue; }
      try {
        const r = await services.cart.add(u, { dish_id: it.dish_id, quantity: it.quantity, mode: "add", replace_cart: replace && !added.length }, "reorder");
        added.push(`${it.quantity}× ${it.name}`);
        cart = r.cart;
      } catch (err) {
        if (err instanceof DomainError && err.code === "CART_RESTAURANT_MISMATCH" && !added.length) throw err;
        skipped.push({ name: it.name, reason: err instanceof Error ? err.message : String(err) });
      }
    }
    return { added, skipped, cart: cart ?? (await services.cart.view(u)) };
  });

  // ---------------- Group orders (bonus) ----------------
  app.post("/api/groups", async (req) => services.groups.create(await auth(req), String((req.body as any)?.restaurant_id ?? "")));
  app.get("/api/groups", async (req) => ({ groups: await services.groups.listMine(await auth(req)) }));
  app.get("/api/groups/:code", async (req) => services.groups.view(await auth(req), (req.params as any).code));
  app.put("/api/groups/:code/items", async (req) => {
    const b = (req.body as any) ?? {};
    return services.groups.setItem(await auth(req), (req.params as any).code, { dish_id: String(b.dish_id ?? ""), quantity: b.quantity });
  });
  app.post("/api/groups/:code/checkout", async (req) => ({ cart: await services.groups.moveToCart(await auth(req), (req.params as any).code) }));
  app.post("/api/groups/:code/cancel", async (req) => services.groups.cancel(await auth(req), (req.params as any).code));
  app.post("/api/orders/:id/cancel", async (req) => services.orders.cancel(await auth(req), (req.params as any).id, (req.body as any)?.reason));

  // ---------------- Live events (SSE): cart + order updates, from any client incl. Claude Desktop ----------------
  app.get("/api/events", async (req, reply) => {
    const u = await auth(req);
    sseHead(reply);
    const send = (e: unknown) => reply.raw.write(`data: ${JSON.stringify(e)}\n\n`);
    send({ type: "hello" });
    const unsub = services.bus.subscribe(u.id, send);
    const ping = setInterval(() => reply.raw.write(`: ping\n\n`), 15_000);
    req.raw.on("close", () => { clearInterval(ping); unsub(); });
  });

  // ---------------- Genie chat ----------------
  app.get("/api/conversations", async (req) => {
    const u = await auth(req);
    return { conversations: await services.db.query(`SELECT id, title, updated_at FROM conversations WHERE user_id=$1 ORDER BY updated_at DESC LIMIT 30`, [u.id]) };
  });
  app.get("/api/conversations/:id", async (req) => {
    const u = await auth(req);
    const [c] = await services.db.query(`SELECT id, title, state FROM conversations WHERE id=$1 AND user_id=$2`, [(req.params as any).id, u.id]);
    if (!c) throw new DomainError("NOT_FOUND", "Conversation not found");
    const rows = await services.db.query(`SELECT role, content FROM messages WHERE conversation_id=$1 ORDER BY id`, [c.id]);
    return { id: c.id, title: c.title, messages: rows.map((r) => ({ role: r.role, ...r.content })) };
  });

  app.post("/api/chat", { config: { rateLimit: { max: 30, timeWindow: "1 minute", keyGenerator: limitKey } } }, async (req, reply) => {
    const u = await auth(req);
    const body = (req.body ?? {}) as { message?: string; conversation_id?: string };
    const message = String(body.message ?? "").trim().slice(0, 2000);
    if (!message) throw new DomainError("VALIDATION_ERROR", "message is required");

    let convo = body.conversation_id
      ? (await services.db.query(`SELECT * FROM conversations WHERE id=$1 AND user_id=$2`, [body.conversation_id, u.id]))[0]
      : undefined;
    if (!convo) {
      [convo] = await services.db.query(`INSERT INTO conversations (id,user_id,title) VALUES (gen_random_uuid(),$1,$2) RETURNING *`, [u.id, message.slice(0, 60)]);
    }
    const history = (await services.db.query(`SELECT content FROM messages WHERE conversation_id=$1 ORDER BY id`, [convo.id])).map((r) => r.content as AgentMessage);

    sseHead(reply);
    const send = (e: unknown) => reply.raw.write(`data: ${JSON.stringify(e)}\n\n`);
    send({ type: "conversation", id: convo.id });

    let mcp: McpToolClient | null = null;
    try {
      mcp = await McpToolClient.connect(`${(opts.selfUrl ?? defaultSelfUrl)()}/mcp`, bearer(req)!);
      const [usual, weather] = await Promise.all([services.orders.usual(u), services.weather.forCity(u.city)]);
      const out = await runGenieTurn({
        mcp, llm, history, state: (convo.state ?? {}) as GenieState, userText: message, emit: send,
        user: { name: u.name, city: u.city, address: u.address, diet: u.diet, allergens: u.allergens, default_budget: u.default_budget, usual, weather },
      });
      await services.db.tx(async (q) => {
        for (const m of out.messages) await q.query(`INSERT INTO messages (conversation_id, role, content) VALUES ($1,$2,$3)`, [convo.id, m.role, JSON.stringify(m)]);
        await q.query(`UPDATE conversations SET state=$2, updated_at=now() WHERE id=$1`, [convo.id, JSON.stringify(out.state)]);
      });
    } catch (err: any) {
      app.log.error(err);
      send({ type: "error", message: llm ? `Genie hit an error talking to ${llm.provider}: ${String(err?.message ?? err).slice(0, 200)}` : "Genie hit an unexpected error." });
    } finally {
      await mcp?.close();
      reply.raw.end();
    }
  });

  // ---------------- MCP (Streamable HTTP, stateless, bearer auth per request) ----------------
  const mcpUnauthorized = (reply: FastifyReply, message: string) =>
    reply.status(401).header("WWW-Authenticate", 'Bearer realm="twiggy", error="invalid_token"').send({ jsonrpc: "2.0", error: { code: -32001, message }, id: null });

  app.post("/mcp", { config: { rateLimit: { max: 600, timeWindow: "1 minute", keyGenerator: limitKey } } }, async (req, reply) => {
    let user: AuthedUser;
    try {
      user = await auth(req);
    } catch {
      return mcpUnauthorized(reply, "Missing or invalid bearer token. Get one from POST /api/eval/token or your Twiggy profile page.");
    }
    const server = buildMcpServer(services, user);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    reply.hijack();
    reply.raw.on("close", () => { transport.close(); server.close(); });
    await server.connect(transport);
    await transport.handleRequest(req.raw, reply.raw, req.body);
  });
  const methodNotAllowed = async (_req: FastifyRequest, reply: FastifyReply) =>
    reply.status(405).header("Allow", "POST").send({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed: this MCP server is stateless; use POST." }, id: null });
  app.get("/mcp", methodNotAllowed);
  app.delete("/mcp", methodNotAllowed);

  // ---------------- Web app ----------------
  const here = dirname(fileURLToPath(import.meta.url));
  const dist = opts.webDist === undefined ? join(here, "../../web/dist") : opts.webDist;
  if (dist && existsSync(dist)) {
    await app.register(fastifyStatic, { root: dist, wildcard: false });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith("/api/") || req.url.startsWith("/mcp")) return reply.status(404).send({ error: { code: "NOT_FOUND", message: "Route not found" } });
      return reply.sendFile("index.html");
    });
  }

  let port = 0;
  function defaultSelfUrl() {
    return `http://127.0.0.1:${port || process.env.PORT || 8787}`;
  }
  app.addHook("onListen", async () => {
    const addr = app.server.address();
    if (addr && typeof addr === "object") port = addr.port;
  });

  return app;
}

function sseHead(reply: FastifyReply) {
  reply.hijack();
  reply.raw.writeHead(200, {
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-cache, no-transform",
    connection: "keep-alive",
    "x-accel-buffering": "no",
  });
}
