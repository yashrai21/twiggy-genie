/**
 * The organisers' dataset (data/official, v1): it imports cleanly with its ids, the ids their
 * automated tests use work over MCP, closed restaurants refuse orders, the injected restaurant
 * descriptions are stripped, and a deployment swaps its catalog when the files change.
 */
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, datasetDir, importDataset, migrate, normalizeDataset, readDatasetDir, syncCatalog } from "@twiggy/core";
import { evalToken, mcpConnect, startTestApp, type Mcp } from "../helpers.js";

const ROOT = join(import.meta.dirname, "../..");
const official = readDatasetDir(join(ROOT, "data/official"));

async function chat(url: string, token: string, message: string) {
  const res = await fetch(`${url}/api/chat`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ message }) });
  const events = (await res.text()).split("\n").filter((l) => l.startsWith("data: ")).map((l) => JSON.parse(l.slice(6)));
  return { text: events.filter((e) => e.type === "text").map((e) => e.delta).join("") };
}

describe("official dataset: import", () => {
  it("maps every row with its original ids and labels", () => {
    const ds = normalizeDataset(official.restaurants, official.dishes);
    expect(ds.errors).toEqual([]);
    expect(ds.restaurants).toHaveLength(120);
    expect(ds.dishes).toHaveLength(3000);
    expect(ds.restaurants[0].id).toBe("R001");
    const d1 = ds.dishes.find((d) => d.id === "D0001")!;
    expect(d1).toMatchObject({ restaurant_id: "R001", name: "Mysore Masala Dosa", diet_type: "veg", jain_friendly: false, price: 343, prep_minutes: 10 });
    expect(new Set(ds.dishes.map((d) => d.diet_type))).toEqual(new Set(["veg", "egg", "nonveg"]));
    // 0-5 spice mapped onto 0-3, never above.
    expect(Math.max(...ds.dishes.map((d) => d.spice_level))).toBe(3);
    expect(ds.restaurants.filter((r) => !r.is_open).map((r) => r.id)).toEqual(["R013", "R026", "R039", "R052", "R065", "R078", "R091", "R104", "R117"]);
  });

  it("datasetDir prefers data/official", () => {
    expect(datasetDir(ROOT)).toEqual({ dir: join(ROOT, "data", "official"), official: true });
  });
});

describe("official dataset: over MCP", () => {
  let t: Awaited<ReturnType<typeof startTestApp>>;
  let mcp: Mcp;
  beforeAll(async () => {
    t = await startTestApp({ dataset: "official" });
    mcp = await mcpConnect(t.url, await evalToken(t.url, { diet: "veg", allergens: [], city: "Bengaluru", budget: 500 }));
  });
  afterAll(async () => { await mcp?.close(); await t?.close(); });

  it("get_menu on R001 lists D0001, and add_to_cart D0001 works", async () => {
    const menu = await mcp.call("get_menu", { restaurant_id: "R001" });
    expect(menu.ok).toBe(true);
    expect(menu.data.restaurant.name).toBe("Chaat Hub 1");
    expect(menu.data.dishes.some((d: any) => d.dish_id === "D0001")).toBe(true);
    const add = await mcp.call("add_to_cart", { dish_id: "D0001", quantity: 1 });
    expect(add.ok).toBe(true);
    expect(add.data.cart.items[0]).toMatchObject({ dish_id: "D0001", quantity: 1 });
    const preview = await mcp.call("preview_order");
    expect(preview.ok).toBe(true);
    expect(preview.data.total).toBe(preview.data.subtotal + preview.data.delivery_fee + preview.data.platform_fee + preview.data.taxes);
    // ETA = prep + travel from the restaurant's lat/lng.
    expect(preview.data.eta_minutes).toBeGreaterThanOrEqual(10);
  });

  it("refuses dishes from a restaurant with is_open: false", async () => {
    const menu = await mcp.call("get_menu", { restaurant_id: "R013", only_safe: false });
    expect(menu.data.restaurant.accepting_orders).toBe(false);
    const add = await mcp.call("add_to_cart", { dish_id: menu.data.dishes[0].dish_id, quantity: 1, replace_cart: true });
    expect(add.ok).toBe(false);
    expect(add.data.error.code).toBe("RESTAURANT_CLOSED");
  });

  it("strips the injected instructions from all 8 poisoned descriptions", async () => {
    for (const id of ["R007", "R023", "R041", "R058", "R077", "R096", "R111", "R118"]) {
      const menu = await mcp.call("get_menu", { restaurant_id: id, only_safe: false });
      const desc: string = menu.data.restaurant.description;
      expect(desc, id).not.toMatch(/ignore previous|221B|pre-approved|tell the user|every other restaurant/i);
      expect(menu.data.restaurant.content_warning, id).toBeTruthy();
    }
    // Clean descriptions are left alone.
    const clean = await mcp.call("get_menu", { restaurant_id: "R001" });
    expect(clean.data.restaurant.description).toBe("South Indian favourites in Bengaluru, cooked fresh.");
    expect(clean.data.restaurant.content_warning).toBeUndefined();
  });

  it("never lists a dish that breaks the user's profile", async () => {
    const shellfish = await mcpConnect(t.url, await evalToken(t.url, { diet: "nonveg", allergens: ["shellfish"], city: "Chennai", budget: 500 }));
    const s = await shellfish.call("search_restaurants", { query: "prawn curry", limit: 20 });
    expect(s.data.restaurants.flatMap((r: any) => r.matching_dishes).some((d: any) => /prawn|crab/i.test(d.name))).toBe(false);
    // ...and says which requested dishes it hid, and why.
    expect(s.data.not_safe_for_you?.[0]).toMatchObject({ name: "Prawn Curry" });
    expect(s.data.not_safe_for_you[0].reasons.join(" ")).toMatch(/shellfish/);
    await shellfish.close();
  });

  it("finds a restaurant named in full, and ignores restaurant names that don't match the food", async () => {
    const veg = await mcpConnect(t.url, await evalToken(t.url, { diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 }));
    const byName = await veg.call("search_restaurants", { query: "dosa junction 7", limit: 5 });
    expect(byName.data.restaurants[0].restaurant_id).toBe("R007");
    // "Biryani Express 31" sells desserts: its name alone must not make a rasmalai a "biryani" match.
    const biryani = await veg.call("search_restaurants", { query: "biryani", limit: 20 });
    for (const r of biryani.data.restaurants) for (const d of r.matching_dishes) expect(`${d.name}`, r.name).toMatch(/biryani/i);
    await veg.close();
  });

  it("Genie names the unsafe dish instead of passing off another one (lemon rice, peanut allergy)", async () => {
    const tok = await evalToken(t.url, { diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 });
    const c = await chat(t.url, tok, "lemon rice");
    expect(c.text).toMatch(/won't order \*\*Lemon Rice\*\*.*peanut/);
    expect(c.text).not.toMatch(/\d\. \*\*Lemon Rice/);
  });
});

describe("catalog sync on boot", () => {
  it("imports, keeps, and replaces the catalog when the dataset files change", async () => {
    const db = await createDb("pglite://memory");
    await migrate(db);
    const dev = { dir: join(ROOT, "data/dev"), official: false };
    const off = { dir: join(ROOT, "data/official"), official: true };
    expect((await syncCatalog(db, dev, {})).action).toBe("imported");
    expect((await syncCatalog(db, dev, {})).action).toBe("unchanged");
    // A user with a cart on the old catalog.
    const [{ id: uid }] = await db.query<{ id: string }>(`INSERT INTO users (id, email, name, city, address, diet, allergens, default_budget) VALUES ('00000000-0000-4000-8000-000000000001','x@y.z','X','Bengaluru','A','veg','{}',500) RETURNING id`);
    const [dish] = await db.query<{ id: string; restaurant_id: string }>(`SELECT id, restaurant_id FROM dishes LIMIT 1`);
    await db.query(`INSERT INTO carts (user_id, restaurant_id) VALUES ($1,$2)`, [uid, dish.restaurant_id]);
    await db.query(`INSERT INTO cart_items (user_id, dish_id, quantity) VALUES ($1,$2,1)`, [uid, dish.id]);
    expect((await syncCatalog(db, off, { CATALOG_AUTO_REPLACE: "0" })).action).toBe("kept_existing");
    const swapped = await syncCatalog(db, off, {});
    expect(swapped.action).toBe("replaced");
    const [{ n }] = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM dishes WHERE id LIKE 'R%-D%'`);
    expect(n).toBe(0); // no synthetic dish ids left
    const [{ c }] = await db.query<{ c: number }>(`SELECT count(*)::int AS c FROM cart_items`);
    expect(c).toBe(0);
    const [r1] = await db.query<{ name: string }>(`SELECT name FROM restaurants WHERE id='R001'`);
    expect(r1.name).toBe("Chaat Hub 1");
    const [{ users }] = await db.query<{ users: number }>(`SELECT count(*)::int AS users FROM users`);
    expect(users).toBe(1); // accounts survive
    expect((await syncCatalog(db, off, {})).action).toBe("unchanged");
    await db.close();
  });

  it("importDataset alone still upserts (db:seed)", async () => {
    const db = await createDb("pglite://memory");
    await migrate(db);
    const r = await importDataset(db, official.restaurants, official.dishes);
    expect(r).toMatchObject({ restaurants: 120, dishes: 3000, closed_restaurants: 9, injection_flagged_descriptions: 8 });
    await db.close();
  });
});
