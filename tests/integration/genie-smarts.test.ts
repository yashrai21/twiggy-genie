/**
 * The offline planner's richer understanding, end to end through /api/chat and /mcp:
 * combos, refinements, comparisons, recommendations, "like my usual but cheaper",
 * and replacing a cart that holds another restaurant.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startTestApp } from "../helpers.js";

async function chat(url: string, token: string, message: string, conversation_id?: string) {
  const res = await fetch(`${url}/api/chat`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ message, conversation_id }) });
  const events = (await res.text()).split("\n").filter((l) => l.startsWith("data: ")).map((l) => JSON.parse(l.slice(6)));
  return {
    events,
    text: events.filter((e) => e.type === "text").map((e) => e.delta).join(""),
    conversation: events.find((e) => e.type === "conversation")?.id as string,
    tools: events.filter((e) => e.type === "tool_call") as { name: string; args: any }[],
    cart: events.filter((e) => e.type === "cart").pop()?.cart,
    options: events.find((e) => e.type === "options")?.options as any[] | undefined,
  };
}
async function signup(url: string, email: string) {
  const res = await fetch(`${url}/api/auth/signup`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password: "password-123", name: "Test Customer", city: "Bengaluru", address: "HSR Layout", diet: "veg", allergens: ["peanut"], default_budget: 800 }) });
  return ((await res.json()) as any).token as string;
}

describe("Genie offline planner: richer requests", () => {
  let t: Awaited<ReturnType<typeof startTestApp>>;
  beforeAll(async () => { t = await startTestApp({ llm: null }); });
  afterAll(async () => { await t.close(); });

  it("orders a combo from one restaurant that has every dish", async () => {
    const tok = await signup(t.url, "combo@example.com");
    const c = await chat(t.url, tok, "2 masala dosa and a filter coffee");
    const names = c.cart.items.map((i: any) => `${i.quantity} ${i.name}`);
    expect(names).toEqual(expect.arrayContaining(["2 Masala Dosa", "1 Filter Coffee"]));
    expect(c.cart.items).toHaveLength(2);
    expect(c.tools.some((x) => x.name === "place_order" || x.name === "preview_order")).toBe(false);
  });

  it("asks before replacing a cart from another restaurant, then does it on 'start a new cart'", async () => {
    const tok = await signup(t.url, "combo-switch@example.com");
    const c1 = await chat(t.url, tok, "masala dosa and a filter coffee");
    const first = c1.cart.restaurant.restaurant_id;
    const c2 = await chat(t.url, tok, "butter naan and a sweet lassi", c1.conversation);
    expect(c2.text).toMatch(/start a new cart/i);
    expect(c2.tools.some((x) => x.args?.replace_cart)).toBe(false);
    const c3 = await chat(t.url, tok, "ok start a new cart", c1.conversation);
    expect(c3.cart.restaurant.restaurant_id).not.toBe(first);
    expect(c3.cart.items.map((i: any) => i.name).sort()).toEqual(["Butter Naan", "Sweet Lassi"]);
  });

  it("refines shown options: cheaper never repeats and is cheaper than everything shown", async () => {
    const tok = await signup(t.url, "refine@example.com");
    const c1 = await chat(t.url, tok, "paneer");
    const shown = c1.options!;
    const c2 = await chat(t.url, tok, "something cheaper", c1.conversation);
    const search = c2.tools.find((x) => x.name === "search_restaurants")!;
    expect(search.args.query).toBe("paneer");
    for (const o of c2.options!) {
      expect(o.price).toBeLessThan(Math.min(...shown.map((s) => s.price)));
      expect(shown.some((s) => s.dish_id === o.dish_id)).toBe(false);
    }
  });

  it("answers 'which is cheapest' from the shown options without a tool call", async () => {
    const tok = await signup(t.url, "compare@example.com");
    const c1 = await chat(t.url, tok, "veg biryani");
    const cheapest = [...c1.options!].sort((a, b) => a.price - b.price)[0];
    const c2 = await chat(t.url, tok, "which one is the cheapest?", c1.conversation);
    expect(c2.tools).toHaveLength(0);
    expect(c2.text).toContain(cheapest.name);
    expect(c2.text).toContain(`₹${cheapest.price}`);
  });

  it("'surprise me' gives time-of-day picks instead of a question", async () => {
    const tok = await signup(t.url, "surprise@example.com");
    const c = await chat(t.url, tok, "surprise me");
    expect(c.options?.length).toBeGreaterThan(0);
    expect(c.text).toMatch(/time/);
    for (const o of c.options!) expect(o.diet_type).toBe("veg");
  });

  it("understands Hinglish constraints", async () => {
    const tok = await signup(t.url, "hinglish@example.com");
    const c = await chat(t.url, tok, "mujhe teekha paneer chahiye under 300");
    expect(c.tools[0].args).toMatchObject({ query: "paneer", max_price: 300, min_spice_level: 2 });
    for (const o of c.options!) { expect(o.price).toBeLessThanOrEqual(300); expect(o.spice_level).toBeGreaterThanOrEqual(2); }
  });

  it("'like my usual but cheaper' searches the same kind of dish below the usual's price", async () => {
    const tok = await signup(t.url, "usual-cheaper@example.com");
    const c1 = await chat(t.url, tok, "veg dum biryani");
    await chat(t.url, tok, "add the first one", c1.conversation);
    await chat(t.url, tok, "checkout", c1.conversation);
    const placed = await chat(t.url, tok, "yes", c1.conversation);
    const order = placed.events.find((e) => e.type === "order")!.order;
    const usualPrice = order.items[0].unit_price ?? order.items[0].price;
    const c2 = await chat(t.url, tok, "something like my usual but cheaper");
    const search = c2.tools.find((x) => x.name === "search_restaurants")!;
    expect(search.args.query).toMatch(/biryani/);
    expect(search.args.max_price).toBeLessThan(usualPrice);
    for (const o of c2.options ?? []) expect(o.dish_id).not.toBe(order.items[0].dish_id);
  });
});

describe("weather-aware suggestions", () => {
  let t: Awaited<ReturnType<typeof startTestApp>>;
  beforeAll(async () => {
    const { WeatherService } = await import("@twiggy/core");
    const weather = new WeatherService({ enabled: true, fetch: async () => ({ ok: true, status: 200, json: async () => ({ current: { temperature_2m: 23, precipitation: 3, weather_code: 63 } }) }) });
    t = await startTestApp({ llm: null, weather });
  });
  afterAll(async () => { await t.close(); });

  it("/api/suggestions and 'surprise me' use the rain", async () => {
    const tok = await signup(t.url, "rain@example.com");
    const s = await (await fetch(`${t.url}/api/suggestions`, { headers: { authorization: `Bearer ${tok}` } })).json() as any;
    expect(s.weather).toMatchObject({ condition: "rain", temp_c: 23, source: "open-meteo" });
    expect(s.prompts[0]).toMatch(/rain/i);
    const c = await chat(t.url, tok, "surprise me");
    expect(c.text).toMatch(/rainy, 23°C in Bengaluru/);
    expect(c.tools[0].args.query).toBe("pav bhaji");
  });

  it("without weather, suggestions fall back to the time of day", async () => {
    const plain = await startTestApp({ llm: null });
    try {
      const tok = await signup(plain.url, "noweather@example.com");
      const s = await (await fetch(`${plain.url}/api/suggestions`, { headers: { authorization: `Bearer ${tok}` } })).json() as any;
      expect(s.weather).toBeNull();
      expect(s.prompts.length).toBeGreaterThan(1);
    } finally { await plain.close(); }
  });
});
