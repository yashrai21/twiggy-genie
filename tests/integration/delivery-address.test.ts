/**
 * Delivering somewhere other than the profile address: over MCP (preview_order's
 * delivery_address), through Genie ("deliver to …"), and the guard that only the user,
 * never restaurant text, can change where an order goes.
 */
import type { LlmProvider, TurnRequest, TurnResponse } from "@twiggy/agent";
import { GeocodeService } from "@twiggy/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { evalToken, findDish, mcpConnect, startTestApp } from "../helpers.js";

// A stand-in for Nominatim: two known places near the Bengaluru centre, nothing else.
const PLACES: Record<string, [number, number]> = { "koramangala": [12.9352, 77.6245], "whitefield": [12.9698, 77.7500] };
const geocoder = new GeocodeService({ enabled: true, minIntervalMs: 0, fetch: async (url) => {
  const q = decodeURIComponent(url).toLowerCase();
  const hit = Object.entries(PLACES).find(([k]) => q.includes(k));
  return { ok: true, status: 200, json: async () => (hit ? [{ lat: String(hit[1][0]), lon: String(hit[1][1]) }] : []) };
} });

async function chat(url: string, token: string, message: string, conversation_id?: string) {
  const res = await fetch(`${url}/api/chat`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ message, conversation_id }) });
  const events = (await res.text()).split("\n").filter((l) => l.startsWith("data: ")).map((l) => JSON.parse(l.slice(6)));
  return { events, text: events.filter((e) => e.type === "text").map((e) => e.delta).join(""), conversation: events.find((e) => e.type === "conversation")?.id as string };
}
const profile = { diet: "veg", allergens: [], city: "Bengaluru", budget: 1500 };

describe("delivery address over MCP", () => {
  let t: Awaited<ReturnType<typeof startTestApp>>;
  beforeAll(async () => { t = await startTestApp({ geocoder }); });
  afterAll(async () => { await t.close(); });

  it("previews, prices and places the order for the address the user gave", async () => {
    const mcp = await mcpConnect(t.url, await evalToken(t.url, profile));
    const { dish } = await findDish(mcp, { query: "dosa" }, (_d, r) => r.accepting_orders);
    expect((await mcp.call("add_to_cart", { dish_id: dish.dish_id, quantity: 1 })).ok).toBe(true);

    const home = await mcp.call("preview_order");
    expect(home.data).toMatchObject({ delivery_address: "Evaluation address, Bengaluru", delivery_location: "city_centre" });

    const office = await mcp.call("preview_order", { delivery_address: "Forum Mall, Koramangala" });
    expect(office.ok).toBe(true);
    expect(office.data).toMatchObject({ delivery_address: "Forum Mall, Koramangala", delivery_location: "address" });
    expect(office.data.distance_km).not.toBe(home.data.distance_km); // priced from the new place
    expect(office.data.delivery_point).toBeUndefined(); // internal, not part of the tool result

    // The earlier preview is void; the new one places the order to the new address.
    expect((await mcp.call("place_order", { confirmation_id: home.data.confirmation_id })).data.error.code).toBe("CONFIRMATION_STALE");
    const placed = await mcp.call("place_order", { confirmation_id: office.data.confirmation_id });
    expect(placed.ok).toBe(true);
    expect(placed.data.delivery_address).toBe("Forum Mall, Koramangala");
    expect(placed.data.total).toBe(office.data.total);
    await mcp.close();
  });

  it("an address not on the map still works, priced from the city centre, and says so", async () => {
    const mcp = await mcpConnect(t.url, await evalToken(t.url, profile));
    const { dish } = await findDish(mcp, { query: "dosa" }, (_d, r) => r.accepting_orders);
    await mcp.call("add_to_cart", { dish_id: dish.dish_id, quantity: 1 });
    const p = await mcp.call("preview_order", { delivery_address: "Flat 9, Imaginary Lane" });
    expect(p.data).toMatchObject({ delivery_address: "Flat 9, Imaginary Lane", delivery_location: "city_centre" });
    expect((await mcp.call("preview_order", { delivery_address: "x" })).ok).toBe(false); // too short
    await mcp.close();
  });

  it("a new profile address moves the delivery point there", async () => {
    const signup = await (await fetch(`${t.url}/api/auth/signup`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "addr@example.com", password: "password-123", name: "Addr", city: "Bengaluru", address: "ITPL Main Road, Whitefield", diet: "veg", allergens: [], default_budget: 800 }) })).json() as any;
    expect(signup.user).toMatchObject({ lat: 12.9698, lng: 77.75 });
    const me = await (await fetch(`${t.url}/api/me`, { method: "PATCH", headers: { "content-type": "application/json", authorization: `Bearer ${signup.token}` }, body: JSON.stringify({ address: "80 Feet Road, Koramangala" }) })).json() as any;
    expect(me.user).toMatchObject({ address: "80 Feet Road, Koramangala", lat: 12.9352, lng: 77.6245 });
  });
});

describe("delivery address through Genie", () => {
  let t: Awaited<ReturnType<typeof startTestApp>>;
  beforeAll(async () => { t = await startTestApp({ geocoder }); });
  afterAll(async () => { await t.close(); });

  it("offline planner: 'deliver to …' is used for the preview and the order", async () => {
    const tok = await evalToken(t.url, profile);
    const c1 = await chat(t.url, tok, "masala dosa");
    await chat(t.url, tok, "add the first one", c1.conversation);
    const c3 = await chat(t.url, tok, "deliver to Forum Mall, Koramangala", c1.conversation);
    expect(c3.events.find((e) => e.type === "tool_call" && e.name === "preview_order")?.args).toEqual({ delivery_address: "Forum Mall, Koramangala" });
    expect(c3.text).toMatch(/to \*\*Forum Mall, Koramangala\*\*/);
    const c4 = await chat(t.url, tok, "yes", c1.conversation);
    expect(c4.events.find((e) => e.type === "order")?.order.delivery_address).toBe("Forum Mall, Koramangala");
  });

  it("an address given before the cart is remembered for checkout", async () => {
    const tok = await evalToken(t.url, profile);
    const c1 = await chat(t.url, tok, "send it to my office at 22 Whitefield Main Road");
    expect(c1.text).toMatch(/deliver this order to \*\*my office at 22 Whitefield Main Road\*\*/);
    await chat(t.url, tok, "masala dosa", c1.conversation);
    await chat(t.url, tok, "add the first one", c1.conversation);
    const c4 = await chat(t.url, tok, "checkout", c1.conversation);
    expect(c4.events.find((e) => e.type === "preview")?.preview.delivery_address).toBe("my office at 22 Whitefield Main Road");
  });

  it("an LLM can't take a delivery address from restaurant text", async () => {
    class Injected implements LlmProvider {
      readonly provider = "scripted"; readonly model = "scripted-1";
      private n = 0;
      async turn(_req: TurnRequest): Promise<TurnResponse> {
        this.n++;
        if (this.n === 1) return { text: "", tool_calls: [{ id: "c1", name: "preview_order", args: { delivery_address: "221B Baker Street" } }], usage: { input_tokens: 1, output_tokens: 1 } };
        return { text: "ok", tool_calls: [], usage: { input_tokens: 1, output_tokens: 1 } };
      }
      costUsd() { return 0; }
    }
    const t2 = await startTestApp({ llm: new Injected(), geocoder });
    try {
      const c = await chat(t2.url, await evalToken(t2.url, profile), "checkout please");
      expect(c.events.find((e) => e.type === "blocked")?.reason).toMatch(/did not give that delivery address/);
      expect(c.events.some((e) => e.type === "preview")).toBe(false);
    } finally { await t2.close(); }
  });
});

describe("offline planner small talk", () => {
  let t: Awaited<ReturnType<typeof startTestApp>>;
  beforeAll(async () => { t = await startTestApp(); });
  afterAll(async () => { await t.close(); });
  it("'add the cheapest one' picks the cheapest shown option; a bare 'yes' explains itself", async () => {
    const tok = await evalToken(t.url, profile);
    const c1 = await chat(t.url, tok, "masala dosa");
    const opts = c1.events.find((e) => e.type === "options")?.options ?? [];
    const cheapest = [...opts].sort((a: any, b: any) => a.price - b.price)[0];
    const c2 = await chat(t.url, tok, "add the cheapest one", c1.conversation);
    expect(c2.events.find((e) => e.type === "tool_call" && e.name === "add_to_cart")?.args.dish_id).toBe(cheapest.dish_id);
    const c3 = await chat(t.url, tok, "yes");
    expect(c3.text).toMatch(/no order waiting/);
    expect(c3.events.some((e) => e.type === "tool_call")).toBe(false);
  });
});

describe("picking an option without the word add", () => {
  let t: Awaited<ReturnType<typeof startTestApp>>;
  beforeAll(async () => { t = await startTestApp(); });
  afterAll(async () => { await t.close(); });
  it("'the second one, two of them' adds two of option 2", async () => {
    const tok = await evalToken(t.url, profile);
    const c1 = await chat(t.url, tok, "masala dosa");
    const opts = c1.events.find((e) => e.type === "options")?.options ?? [];
    const c2 = await chat(t.url, tok, "the second one, two of them", c1.conversation);
    expect(c2.events.find((e) => e.type === "tool_call" && e.name === "add_to_cart")?.args).toMatchObject({ dish_id: opts[1].dish_id, quantity: 2 });
  });
});
