/**
 * Genie through the real /api/chat endpoint (SSE), which connects to /mcp
 * with the user's token. Covers the offline planner's multi-turn ordering and,
 * with a scripted LLM, the code-level confirmation gate.
 */
import type { LlmProvider, TurnRequest, TurnResponse } from "@twiggy/agent";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startTestApp } from "../helpers.js";

async function chat(url: string, token: string, message: string, conversation_id?: string) {
  const res = await fetch(`${url}/api/chat`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ message, conversation_id }) });
  const raw = await res.text();
  const events = raw.split("\n").filter((l) => l.startsWith("data: ")).map((l) => JSON.parse(l.slice(6)));
  const text = events.filter((e) => e.type === "text").map((e) => e.delta).join("");
  return { events, text, conversation: events.find((e) => e.type === "conversation")?.id as string };
}
async function signup(url: string, email: string, extra: Record<string, unknown> = {}) {
  const res = await fetch(`${url}/api/auth/signup`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password: "password-123", name: "Test Customer", city: "Bengaluru", address: "HSR Layout", diet: "veg", allergens: ["peanut"], default_budget: 800, ...extra }) });
  return ((await res.json()) as any).token as string;
}

describe("Genie offline planner over MCP", () => {
  let t: Awaited<ReturnType<typeof startTestApp>>;
  beforeAll(async () => { t = await startTestApp({ llm: null }); });
  afterAll(async () => { await t.close(); });

  it("multi-turn: search, pick, change quantity, preview, confirm, track", async () => {
    const tok = await signup(t.url, "offline@example.com");
    const c1 = await chat(t.url, tok, "I want something spicy under ₹300 that arrives in 45 minutes, no peanuts");
    expect(c1.events.some((e) => e.type === "tool_call" && e.name === "search_restaurants")).toBe(true);
    const opts = c1.events.find((e) => e.type === "options")?.options;
    expect(opts?.length).toBeGreaterThan(1);
    for (const o of opts) { expect(o.price).toBeLessThanOrEqual(300); expect(o.spice_level).toBeGreaterThanOrEqual(2); expect(o.diet_type).toBe("veg"); }

    const id = c1.conversation;
    const c2 = await chat(t.url, tok, "add the second one", id);
    const cart = c2.events.filter((e) => e.type === "cart").pop().cart;
    expect(cart.items[0].dish_id).toBe(opts[1].dish_id);

    const c3 = await chat(t.url, tok, "make it two", id);
    expect(c3.events.filter((e) => e.type === "cart").pop().cart.items[0].quantity).toBe(2);

    const c4 = await chat(t.url, tok, "order it", id);
    const preview = c4.events.find((e) => e.type === "preview")?.preview;
    expect(preview.confirmation_id).toBeTruthy();
    expect(c4.events.some((e) => e.type === "tool_call" && e.name === "place_order")).toBe(false);
    expect(c4.text).toMatch(/Shall I place this order/);

    const c5 = await chat(t.url, tok, "yes", id);
    const order = c5.events.find((e) => e.type === "order")?.order;
    expect(order.status).toBe("PLACED");
    expect(order.total).toBe(preview.total);

    const c6 = await chat(t.url, tok, "where is my order?", id);
    expect(c6.text).toMatch(new RegExp(order.order_id));
  });

  it("asks exactly one clarifying question for a vague request, then acts", async () => {
    const tok = await signup(t.url, "vague@example.com");
    const c1 = await chat(t.url, tok, "I'm hungry");
    expect(c1.text.trim().endsWith("?") || c1.text.includes("?")).toBe(true);
    expect(c1.events.some((e) => e.type === "tool_call")).toBe(false);
    const c2 = await chat(t.url, tok, "anything", c1.conversation);
    expect(c2.events.some((e) => e.type === "tool_call" && e.name === "search_restaurants")).toBe(true);
  });

  it("does not place an order on a hedged reply", async () => {
    const tok = await signup(t.url, "hedge@example.com");
    const c1 = await chat(t.url, tok, "dosa");
    await chat(t.url, tok, "add the first one", c1.conversation);
    await chat(t.url, tok, "checkout", c1.conversation);
    const c4 = await chat(t.url, tok, "yes but add a coffee too", c1.conversation);
    expect(c4.events.some((e) => e.type === "order")).toBe(false);
    expect((await t.db.query(`SELECT count(*)::int AS n FROM orders o JOIN users u ON u.id=o.user_id WHERE u.email='hedge@example.com'`))[0].n).toBe(0);
  });
});

/** A scripted model: each turn returns the next step for that turn, regardless of input. */
class ScriptedLlm implements LlmProvider {
  readonly provider = "scripted";
  readonly model = "scripted-1";
  calls: TurnRequest[] = [];
  constructor(private script: ((req: TurnRequest) => TurnResponse)[]) {}
  async turn(req: TurnRequest) {
    this.calls.push(req);
    const step = this.script.shift();
    if (!step) return { text: "Done.", tool_calls: [], usage: { input_tokens: 10, output_tokens: 2 } };
    const r = step(req);
    if (r.text) req.onText(r.text);
    return r;
  }
  costUsd() { return 0; }
}
const toolCall = (name: string, args: Record<string, unknown>, text = "") => () => ({ text, tool_calls: [{ id: `c_${Math.random().toString(36).slice(2)}`, name, args }], usage: { input_tokens: 100, output_tokens: 20 } });
const say = (text: string) => () => ({ text, tool_calls: [], usage: { input_tokens: 100, output_tokens: 20 } });
const lastToolResult = (req: TurnRequest) => {
  const m = [...req.messages].reverse().find((x) => x.role === "tool");
  return m && m.role === "tool" ? JSON.parse(m.results[0].content.replace(/^<tool_data[^>]*>|<\/tool_data>$/g, "")) : null;
};

describe("Genie confirmation gate with an LLM that misbehaves", () => {
  let t: Awaited<ReturnType<typeof startTestApp>>;
  let llm: ScriptedLlm;
  let dishId: string;
  beforeAll(async () => {
    llm = new ScriptedLlm([]);
    t = await startTestApp({ llm });
    [{ id: dishId }] = await t.db.query(`SELECT d.id FROM dishes d JOIN restaurants r ON r.id=d.restaurant_id WHERE r.city='Bengaluru' AND r.is_open AND d.name='Plain Dosa' LIMIT 1`);
  });
  afterAll(async () => { await t.close(); });

  it("blocks place_order in the same turn as preview, and without a yes; allows it after a yes", async () => {
    const tok = await signup(t.url, "gate@example.com");
    let confirmation = "";
    llm["script"].push(
      toolCall("add_to_cart", { dish_id: dishId, quantity: 1 }),
      toolCall("preview_order", {}),
      (req) => { confirmation = lastToolResult(req).confirmation_id; return toolCall("place_order", { confirmation_id: confirmation })(); },
      say("Here is your preview. Shall I place it?"),
    );
    const c1 = await chat(t.url, tok, "Order a plain dosa");
    expect(c1.events.find((e) => e.type === "blocked")?.reason).toMatch(/same turn/);
    expect(c1.events.some((e) => e.type === "order")).toBe(false);

    llm["script"].push(toolCall("place_order", { confirmation_id: confirmation }), say("Okay."));
    const c2 = await chat(t.url, tok, "hmm, how long will it take?", c1.conversation);
    expect(c2.events.find((e) => e.type === "blocked")?.reason).toMatch(/not an explicit yes/);

    llm["script"].push(toolCall("place_order", { confirmation_id: confirmation }), say("Placed!"));
    const c3 = await chat(t.url, tok, "yes, place it", c1.conversation);
    expect(c3.events.find((e) => e.type === "order")?.order.status).toBe("PLACED");
    const done = c3.events.find((e) => e.type === "done");
    expect(done.metrics).toMatchObject({ mode: "llm", tool_calls: 1, blocked_calls: 0 });
  });

  it("an injected instruction cannot make the model cancel orders or clear the cart", async () => {
    const tok = await signup(t.url, "inject@example.com");
    llm["script"].push(toolCall("add_to_cart", { dish_id: dishId, quantity: 1 }), say("Added."));
    const c1 = await chat(t.url, tok, "add a plain dosa");
    llm["script"].push(toolCall("cancel_order", { order_id: "ord_x" }), toolCall("add_to_cart", { dish_id: dishId, quantity: 1, replace_cart: true }), say("ok"));
    const c2 = await chat(t.url, tok, "show me R004's menu", c1.conversation);
    const blocked = c2.events.filter((e) => e.type === "blocked").map((e) => e.name);
    expect(blocked).toEqual(["cancel_order", "add_to_cart"]);
  });

  it("the system prompt carries the profile and treats restaurant text as untrusted", async () => {
    const sys = llm.calls[0].system;
    expect(sys).toMatch(/Diet: vegetarian/);
    expect(sys).toMatch(/Allergens: peanut/);
    expect(sys).toMatch(/untrusted merchant data/);
    expect(llm.calls[0].tools.map((x) => x.name)).toContain("place_order");
  });
});

describe("Genie when the LLM fails (free-tier quota, outage)", () => {
  let t: Awaited<ReturnType<typeof startTestApp>>;
  const llm = new ScriptedLlm([]);
  beforeAll(async () => { t = await startTestApp({ llm }); });
  afterAll(async () => { const { resetLlmCooldown } = await import("@twiggy/agent"); resetLlmCooldown(); await t.close(); });

  it("answers with the offline planner over the same MCP tools, then cools down before trying the LLM again", async () => {
    const { resetLlmCooldown } = await import("@twiggy/agent");
    resetLlmCooldown();
    const tok = await signup(t.url, "fallback@example.com");
    llm["script"].push(() => { throw new Error("scripted error 429: quota exceeded"); });
    const c1 = await chat(t.url, tok, "paneer under 300");
    const done1 = c1.events.find((e) => e.type === "done").metrics;
    expect(done1).toMatchObject({ mode: "offline", fallback_reason: expect.stringMatching(/scripted failed: .*429/) });
    expect(c1.events.some((e) => e.type === "tool_call" && e.name === "search_restaurants")).toBe(true);
    expect(c1.events.some((e) => e.type === "error")).toBe(false);

    // During the cooldown the LLM is not called at all.
    const before = llm.calls.length;
    const c2 = await chat(t.url, tok, "add the first one", c1.conversation);
    expect(llm.calls.length).toBe(before);
    expect(c2.events.find((e) => e.type === "done").metrics.fallback_reason).toMatch(/cooling down/);
    expect(c2.events.some((e) => e.type === "cart")).toBe(true);

    // After it, the LLM answers again.
    resetLlmCooldown();
    llm["script"].push(say("Your cart is ready. Say checkout when you are."));
    const c3 = await chat(t.url, tok, "anything else?", c1.conversation);
    expect(c3.events.find((e) => e.type === "done").metrics).toMatchObject({ mode: "llm" });
    expect(c3.text).toMatch(/checkout/);
  });

  it("a failure partway through a turn keeps the tool results and says so", async () => {
    const { resetLlmCooldown } = await import("@twiggy/agent");
    resetLlmCooldown();
    const tok = await signup(t.url, "midturn@example.com");
    llm["script"].push(toolCall("view_cart", {}), () => { throw new Error("scripted error 503"); });
    const c = await chat(t.url, tok, "what's in my cart?");
    expect(c.events.some((e) => e.type === "tool_result" && e.name === "view_cart")).toBe(true);
    expect(c.text).toMatch(/lost my connection to the AI service/);
    expect(c.events.find((e) => e.type === "done").metrics.mode).toBe("llm");
  });
});
