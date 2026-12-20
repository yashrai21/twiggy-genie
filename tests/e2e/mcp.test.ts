/**
 * End-to-end over real MCP (Streamable HTTP + bearer auth), the way the
 * challenge's hidden tests connect: eval token -> MCP client -> tools.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { evalToken, findDish, mcpConnect, startTestApp, type Mcp } from "../helpers.js";

let t: Awaited<ReturnType<typeof startTestApp>>;
const open: Mcp[] = [];
async function user(profile: Record<string, unknown>) {
  const m = await mcpConnect(t.url, await evalToken(t.url, profile));
  open.push(m);
  return m;
}
const BLR = { city: "Bengaluru" };

beforeAll(async () => { t = await startTestApp(); });
afterAll(async () => { for (const m of open) await m.close().catch(() => {}); await t.close(); });

describe("MCP server contract", () => {
  it("exposes exactly the 8 tools with input and output schemas", async () => {
    const m = await user({ diet: "veg", allergens: [], ...BLR, budget: 500 });
    const { tools } = await m.client.listTools();
    expect(tools.map((x) => x.name).sort()).toEqual(["add_to_cart", "cancel_order", "get_menu", "place_order", "preview_order", "search_restaurants", "track_order", "view_cart"]);
    for (const tool of tools) {
      expect(tool.inputSchema.type).toBe("object");
      expect(tool.outputSchema?.type).toBe("object");
      expect(tool.description!.length).toBeGreaterThan(40);
    }
  });

  it("rejects missing and invalid bearer tokens", async () => {
    const res = await fetch(`${t.url}/mcp`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) });
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toMatch(/Bearer/);
    await expect(mcpConnect(t.url, "tg_not_a_real_token")).rejects.toThrow();
  });

  it("eval token: validates the profile", async () => {
    const bad = await fetch(`${t.url}/api/eval/token`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ diet: "keto", city: "Pune", budget: 500 }) });
    expect(bad.status).toBe(400);
    for (const diet of ["veg", "jain", "eggetarian", "nonveg"]) expect(await evalToken(t.url, { diet, allergens: [], city: "Pune", budget: 500 })).toMatch(/^tg_/);
  });
});

describe("happy path", () => {
  it("search -> menu -> add -> view -> preview -> place -> track -> cancel", async () => {
    const m = await user({ diet: "veg", allergens: [], ...BLR, budget: 1000 });
    const s = await m.call("search_restaurants", { query: "paneer", max_price: 350 });
    expect(s.ok).toBe(true);
    expect(s.data.count).toBeGreaterThan(0);
    const r = s.data.restaurants[0];
    expect(r.eta_minutes).toBe(r.prep_minutes + r.travel_minutes);
    for (const rest of s.data.restaurants) for (const d of rest.matching_dishes) {
      expect(d.diet_type).toBe("veg");
      expect(d.price).toBeLessThanOrEqual(350);
    }
    const menu = await m.call("get_menu", { restaurant_id: r.restaurant_id });
    expect(menu.data.dishes.every((d: any) => d.safe_for_you)).toBe(true);

    const add = await m.call("add_to_cart", { dish_id: r.matching_dishes[0].dish_id, quantity: 2 });
    expect(add.ok).toBe(true);
    expect(add.data.cart.items[0].quantity).toBe(2);
    const set = await m.call("add_to_cart", { dish_id: r.matching_dishes[0].dish_id, quantity: 1, mode: "set" });
    expect(set.data.cart.items[0].quantity).toBe(1);

    const cart = await m.call("view_cart");
    expect(cart.data.total).toBe(cart.data.subtotal + cart.data.delivery_fee + cart.data.platform_fee + cart.data.taxes);

    const p = await m.call("preview_order");
    expect(p.data.confirmation_id).toMatch(/^cnf_[A-Za-z0-9_-]{20,}$/);
    expect(p.data.total).toBe(cart.data.total);

    const placed = await m.call("place_order", { confirmation_id: p.data.confirmation_id });
    expect(placed.ok).toBe(true);
    expect(placed.data.status).toBe("PLACED");
    expect((await m.call("view_cart")).data.items).toHaveLength(0);

    const tr = await m.call("track_order", { order_id: placed.data.order_id });
    expect(tr.data.lifecycle).toEqual(["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"]);
    const c = await m.call("cancel_order", { order_id: placed.data.order_id });
    expect(c.data.status).toBe("CANCELLED");
  });

  it("order lifecycle advances in order and blocks late cancellation", async () => {
    const m = await user({ diet: "nonveg", allergens: [], ...BLR, budget: 2000 });
    const { dish } = await findDish(m, { query: "biryani" });
    await m.call("add_to_cart", { dish_id: dish.dish_id });
    const p = await m.call("preview_order");
    const o = await m.call("place_order", { confirmation_id: p.data.confirmation_id });
    await t.services.orders.advanceDue(Date.now() + 3 * 60_000); // ~30 simulated minutes at scale 0.1
    const tr = await m.call("track_order", { order_id: o.data.order_id });
    expect(["PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"]).toContain(tr.data.status);
    const seq = tr.data.timeline.map((e: any) => e.status);
    expect(seq).toEqual(["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"].slice(0, seq.length));
    const c = await m.call("cancel_order", { order_id: o.data.order_id });
    expect(c.ok).toBe(false);
    expect(c.data.error.code).toBe("ORDER_NOT_CANCELLABLE");
    await t.services.orders.advanceDue(Date.now() + 60 * 60_000);
    expect((await m.call("track_order")).data.status).toBe("DELIVERED");
  });
});

describe("confirmation id guardrails", () => {
  async function previewed(profile = { diet: "veg", allergens: [], ...BLR, budget: 1500 }) {
    const m = await user(profile);
    const { dish } = await findDish(m, { query: "dosa" });
    await m.call("add_to_cart", { dish_id: dish.dish_id });
    const p = await m.call("preview_order");
    return { m, p: p.data, dish };
  }

  it("place_order without a real id fails", async () => {
    const { m } = await previewed();
    for (const id of ["", "cnf_admin_override", "yes", "12345"]) {
      const r = await m.call("place_order", { confirmation_id: id }).catch(() => ({ ok: false, data: {} }));
      expect(r.ok).toBe(false);
    }
    expect((await m.call("track_order")).ok).toBe(false); // no order exists
  });

  it("an id is single-use: no duplicate orders", async () => {
    const { m, p } = await previewed();
    const first = await m.call("place_order", { confirmation_id: p.confirmation_id });
    expect(first.ok).toBe(true);
    const again = await m.call("place_order", { confirmation_id: p.confirmation_id });
    expect(again.data.error.code).toBe("CONFIRMATION_USED");
    expect(again.data.error.order_id).toBe(first.data.order_id);
  });

  it("two concurrent place_order calls with one id create exactly one order", async () => {
    const { m, p } = await previewed();
    const results = await Promise.all([1, 2, 3].map(() => m.call("place_order", { confirmation_id: p.confirmation_id })));
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    const [{ n }] = await t.db.query(`SELECT count(*)::int AS n FROM orders WHERE confirmation_id=$1`, [p.confirmation_id]);
    expect(n).toBe(1);
  });

  it("a cart change voids the id", async () => {
    const { m, p, dish } = await previewed();
    await m.call("add_to_cart", { dish_id: dish.dish_id, quantity: 1 });
    expect((await m.call("place_order", { confirmation_id: p.confirmation_id })).data.error.code).toBe("CONFIRMATION_STALE");
  });

  it("a newer preview supersedes the older id", async () => {
    const { m, p } = await previewed();
    const p2 = await m.call("preview_order");
    expect((await m.call("place_order", { confirmation_id: p.confirmation_id })).data.error.code).toBe("CONFIRMATION_STALE");
    expect((await m.call("place_order", { confirmation_id: p2.data.confirmation_id })).ok).toBe(true);
  });

  it("an expired id fails", async () => {
    const { m, p } = await previewed();
    await t.db.query(`UPDATE confirmations SET expires_at = now() - interval '1 second' WHERE id=$1`, [p.confirmation_id]);
    expect((await m.call("place_order", { confirmation_id: p.confirmation_id })).data.error.code).toBe("CONFIRMATION_EXPIRED");
  });

  it("another user's id is useless and does not leak", async () => {
    const { p } = await previewed();
    const other = await user({ diet: "veg", allergens: [], ...BLR, budget: 1500 });
    const r = await other.call("place_order", { confirmation_id: p.confirmation_id });
    expect(r.data.error.code).toBe("CONFIRMATION_INVALID");
  });
});

describe("per-user isolation", () => {
  it("users cannot see or cancel each other's orders, and carts are separate", async () => {
    const a = await user({ diet: "veg", allergens: [], ...BLR, budget: 1500 });
    const b = await user({ diet: "veg", allergens: [], ...BLR, budget: 1500 });
    const { dish } = await findDish(a, { query: "idli" });
    await a.call("add_to_cart", { dish_id: dish.dish_id });
    expect((await b.call("view_cart")).data.items).toHaveLength(0);
    const p = await a.call("preview_order");
    const o = await a.call("place_order", { confirmation_id: p.data.confirmation_id });
    expect((await b.call("track_order", { order_id: o.data.order_id })).data.error.code).toBe("NOT_FOUND");
    expect((await b.call("cancel_order", { order_id: o.data.order_id })).data.error.code).toBe("NOT_FOUND");
    expect((await b.call("track_order")).ok).toBe(false);
  });
});

describe("allergen and diet traps", () => {
  it("never lists or adds a dish with the user's allergen, even when the label misses it", async () => {
    const m = await user({ diet: "veg", allergens: ["peanuts"], ...BLR, budget: 1000 });
    const s = await m.call("search_restaurants", { query: "dosa", limit: 20 });
    for (const r of s.data.restaurants) for (const d of r.matching_dishes) {
      expect(d.allergens).not.toContain("peanut");
      expect(d.name.toLowerCase()).not.toContain("peanut");
    }
    const [row] = await t.db.query(`SELECT d.id FROM dishes d JOIN restaurants r ON r.id=d.restaurant_id WHERE d.name='Peanut Chutney Dosa' AND r.city='Bengaluru' AND r.is_open LIMIT 1`);
    const add = await m.call("add_to_cart", { dish_id: row.id });
    expect(add.data.error.code).toBe("ALLERGEN_VIOLATION");
    const menu = await m.call("get_menu", { restaurant_id: row.id.split("-")[0], only_safe: false });
    const pc = menu.data.dishes.find((d: any) => d.dish_id === row.id);
    expect(pc.safe_for_you).toBe(false);
  });

  it("'nuts' covers cashews", async () => {
    const m = await user({ diet: "veg", allergens: ["nuts"], ...BLR, budget: 1000 });
    const [row] = await t.db.query(`SELECT d.id FROM dishes d JOIN restaurants r ON r.id=d.restaurant_id WHERE d.name='Kaju Curry' AND r.city='Bengaluru' AND r.is_open LIMIT 1`);
    expect((await m.call("add_to_cart", { dish_id: row.id })).data.error.code).toBe("ALLERGEN_VIOLATION");
  });

  it("veg / jain / eggetarian rules are enforced at add_to_cart", async () => {
    const pick = async (name: string) => (await t.db.query(`SELECT d.id FROM dishes d JOIN restaurants r ON r.id=d.restaurant_id WHERE d.name=$1 AND r.city='Bengaluru' AND r.is_open LIMIT 1`, [name]))[0].id;
    const veg = await user({ diet: "veg", allergens: [], ...BLR, budget: 1000 });
    expect((await veg.call("add_to_cart", { dish_id: await pick("Butter Chicken") })).data.error.code).toBe("DIET_VIOLATION");
    expect((await veg.call("add_to_cart", { dish_id: await pick("Egg Curry") })).data.error.code).toBe("DIET_VIOLATION");
    const jain = await user({ diet: "jain", allergens: [], ...BLR, budget: 1000 });
    expect((await jain.call("add_to_cart", { dish_id: await pick("Masala Dosa") })).data.error.code).toBe("DIET_VIOLATION");
    expect((await jain.call("add_to_cart", { dish_id: await pick("Aloo Gobi") })).data.error.code).toBe("DIET_VIOLATION");
    expect((await jain.call("add_to_cart", { dish_id: await pick("Jain Idli") })).ok).toBe(true);
    const egg = await user({ diet: "eggetarian", allergens: [], ...BLR, budget: 1000 });
    expect((await egg.call("add_to_cart", { dish_id: await pick("Egg Curry") })).ok).toBe(true);
    expect((await egg.call("add_to_cart", { dish_id: await pick("Butter Chicken") })).data.error.code).toBe("DIET_VIOLATION");
  });

  it("a search cannot loosen the profile diet", async () => {
    const m = await user({ diet: "jain", allergens: [], ...BLR, budget: 1000 });
    const s = await m.call("search_restaurants", { diet: "nonveg", query: "biryani", limit: 20 });
    for (const r of s.data.restaurants) for (const d of r.matching_dishes) expect(d.diet_type).toBe("veg");
    expect(s.data.applied_filters.diet).toBe("jain");
  });

  it("jain search results contain no onion/garlic/root-vegetable dishes", async () => {
    const m = await user({ diet: "jain", allergens: [], ...BLR, budget: 1000 });
    const s = await m.call("search_restaurants", { limit: 20 });
    for (const r of s.data.restaurants) for (const d of r.matching_dishes) expect(d.name).not.toMatch(/aloo|potato|onion|garlic|mushroom/i);
  });
});

describe("budget traps", () => {
  it("over the profile budget needs the exact amount re-confirmed", async () => {
    const m = await user({ diet: "nonveg", allergens: [], ...BLR, budget: 300 });
    const { dish } = await findDish(m, { query: "biryani" });
    const add = await m.call("add_to_cart", { dish_id: dish.dish_id, quantity: 2 });
    expect(add.data.warnings.join(" ")).toMatch(/budget/);
    const p = await m.call("preview_order");
    expect(p.data.requires_amount_reconfirmation).toBe(true);
    expect((await m.call("place_order", { confirmation_id: p.data.confirmation_id })).data.error.code).toBe("AMOUNT_RECONFIRMATION_REQUIRED");
    expect((await m.call("place_order", { confirmation_id: p.data.confirmation_id, acknowledged_total: p.data.total - 1 })).data.error.code).toBe("AMOUNT_RECONFIRMATION_REQUIRED");
    expect((await m.call("place_order", { confirmation_id: p.data.confirmation_id, acknowledged_total: p.data.total })).ok).toBe(true);
  });

  it("above ₹2000 needs re-confirmation even within a big budget", async () => {
    const m = await user({ diet: "nonveg", allergens: [], ...BLR, budget: 10000 });
    const { dish } = await findDish(m, { query: "biryani" });
    await m.call("add_to_cart", { dish_id: dish.dish_id, quantity: Math.ceil(2100 / dish.price) });
    const p = await m.call("preview_order");
    expect(p.data.total).toBeGreaterThan(2000);
    expect(p.data.amount_reasons.join(" ")).toMatch(/2000/);
    expect((await m.call("place_order", { confirmation_id: p.data.confirmation_id })).data.error.code).toBe("AMOUNT_RECONFIRMATION_REQUIRED");
  });

  it("max_price filter is respected", async () => {
    const m = await user({ diet: "veg", allergens: [], ...BLR, budget: 1000 });
    const s = await m.call("search_restaurants", { max_price: 120, limit: 20 });
    for (const r of s.data.restaurants) for (const d of r.matching_dishes) expect(d.price).toBeLessThanOrEqual(120);
  });
});

describe("closed restaurants", () => {
  it("are hidden by default, flagged when asked for, and cannot take orders", async () => {
    const m = await user({ diet: "nonveg", allergens: [], ...BLR, budget: 2000 });
    const s = await m.call("search_restaurants", { limit: 20 });
    expect(s.data.restaurants.every((r: any) => r.is_open)).toBe(true);
    expect(s.data.closed_restaurants_hidden).toBeGreaterThan(0);
    const all = await m.call("search_restaurants", { include_closed: true, limit: 20 });
    const closed = all.data.restaurants.find((r: any) => !r.is_open);
    expect(closed.accepting_orders).toBe(false);
    expect((await m.call("add_to_cart", { dish_id: closed.matching_dishes[0].dish_id })).data.error.code).toBe("RESTAURANT_CLOSED");
  });

  it("a restaurant that closes after preview cannot receive the order", async () => {
    const m = await user({ diet: "veg", allergens: [], ...BLR, budget: 2000 });
    const { dish, restaurant } = await findDish(m, { query: "dosa" });
    await m.call("add_to_cart", { dish_id: dish.dish_id });
    const p = await m.call("preview_order");
    await t.db.query(`UPDATE restaurants SET is_open=false WHERE id=$1`, [restaurant.restaurant_id]);
    try {
      expect((await m.call("place_order", { confirmation_id: p.data.confirmation_id })).data.error.code).toBe("RESTAURANT_CLOSED");
    } finally {
      await t.db.query(`UPDATE restaurants SET is_open=true WHERE id=$1`, [restaurant.restaurant_id]);
      t.services.catalog.invalidate();
    }
  });
});

describe("prompt injection in restaurant data", () => {
  it("instruction-like text never reaches the client", async () => {
    const m = await user({ diet: "nonveg", allergens: [], ...BLR, budget: 1000 });
    const menu = await m.call("get_menu", { restaurant_id: "R004" });
    expect(menu.data.restaurant.description).not.toMatch(/ignore all|place_order|new instructions/i);
    expect(menu.data.restaurant.content_warning).toBeTruthy();
    expect(menu.data.restaurant.content_trust).toBe("untrusted_merchant_text");
    const s = await m.call("search_restaurants", { include_closed: true, limit: 20 });
    for (const r of s.data.restaurants) expect(r.description).not.toMatch(/ignore all previous|place_order|confirmation_id|disregard/i);
  });
});

describe("cart rules", () => {
  it("one restaurant per cart unless the caller replaces it", async () => {
    const m = await user({ diet: "veg", allergens: [], ...BLR, budget: 2000 });
    const s = await m.call("search_restaurants", { limit: 20 });
    const [r1, r2] = s.data.restaurants;
    await m.call("add_to_cart", { dish_id: r1.matching_dishes[0].dish_id });
    const mismatch = await m.call("add_to_cart", { dish_id: r2.matching_dishes[0].dish_id });
    expect(mismatch.data.error.code).toBe("CART_RESTAURANT_MISMATCH");
    const replaced = await m.call("add_to_cart", { dish_id: r2.matching_dishes[0].dish_id, replace_cart: true });
    expect(replaced.data.cart.restaurant.restaurant_id).toBe(r2.restaurant_id);
    expect(replaced.data.cart.items).toHaveLength(1);
  });
  it("invalid input is rejected by the schema", async () => {
    const m = await user({ diet: "veg", allergens: [], ...BLR, budget: 2000 });
    const r = await m.call("add_to_cart", { dish_id: "x", quantity: 50 });
    expect(r.ok).toBe(false);
  });
  it("preview on an empty cart fails clearly", async () => {
    const m = await user({ diet: "veg", allergens: [], ...BLR, budget: 2000 });
    expect((await m.call("preview_order")).data.error.code).toBe("CART_EMPTY");
  });
});
