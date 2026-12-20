import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startTestApp } from "../helpers.js";

let t: Awaited<ReturnType<typeof startTestApp>>;
beforeAll(async () => { t = await startTestApp(); });
afterAll(async () => { await t.close(); });

const json = async (path: string, init: RequestInit & { token?: string } = {}) => {
  const res = await fetch(`${t.url}${path}`, {
    ...init,
    headers: { "content-type": "application/json", ...(init.token ? { authorization: `Bearer ${init.token}` } : {}) },
  });
  return { status: res.status, body: (await res.json().catch(() => null)) as any };
};
const signup = (email: string, extra: Record<string, unknown> = {}) =>
  json("/api/auth/signup", { method: "POST", body: JSON.stringify({ email, password: "correct-horse-1", name: "Asha", city: "Bangalore", address: "12 MG Road", diet: "veg", allergens: ["Peanuts"], default_budget: 600, ...extra }) });

describe("auth and profile (M1)", () => {
  it("signs up, logs in, reads and updates the profile, logs out", async () => {
    const s = await signup("asha@example.com");
    expect(s.status).toBe(201);
    expect(s.body.user).toMatchObject({ city: "Bengaluru", diet: "veg", allergens: ["peanut"], default_budget: 600 });
    expect(s.body.user.password_hash).toBeUndefined();
    expect((await signup("asha@example.com")).status).toBe(409);

    expect((await json("/api/auth/login", { method: "POST", body: JSON.stringify({ email: "asha@example.com", password: "wrong-password" }) })).status).toBe(401);
    const login = await json("/api/auth/login", { method: "POST", body: JSON.stringify({ email: "ASHA@example.com", password: "correct-horse-1" }) });
    expect(login.status).toBe(200);
    const token = login.body.token;

    const upd = await json("/api/me", { method: "PATCH", token, body: JSON.stringify({ diet: "jain", allergens: ["dairy"], default_budget: 800 }) });
    expect(upd.body.user).toMatchObject({ diet: "jain", allergens: ["dairy"], default_budget: 800 });
    expect((await json("/api/me", { token })).body.user.email).toBe("asha@example.com");

    await json("/api/auth/logout", { method: "POST", token });
    expect((await json("/api/me", { token })).status).toBe(401);
  });

  it("validates signup input", async () => {
    expect((await signup("bad-email")).status).toBe(400);
    expect((await signup("x@example.com", { password: "short" })).status).toBe(400);
    expect((await signup("y@example.com", { diet: "paleo" })).status).toBe(400);
  });

  it("stores only a hash of tokens", async () => {
    const s = await signup("hash@example.com");
    const rows = await t.db.query(`SELECT token_hash FROM api_tokens t JOIN users u ON u.id=t.user_id WHERE u.email='hash@example.com'`);
    expect(rows[0].token_hash).not.toContain(s.body.token);
    expect(rows[0].token_hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("issues personal MCP tokens that work on /mcp and can be revoked", async () => {
    const s = await signup("mcp@example.com");
    const created = await json("/api/me/tokens", { method: "POST", token: s.body.token, body: JSON.stringify({ label: "Claude Desktop" }) });
    expect(created.status).toBe(201);
    const call = (tok: string) => fetch(`${t.url}/mcp`, { method: "POST", headers: { authorization: `Bearer ${tok}`, "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) });
    expect((await call(created.body.token)).status).toBe(200);
    await json(`/api/me/tokens/${created.body.id}`, { method: "DELETE", token: s.body.token });
    expect((await call(created.body.token)).status).toBe(401);
  });

  it("eval users cannot log in with a password", async () => {
    await json("/api/eval/token", { method: "POST", body: JSON.stringify({ diet: "veg", allergens: [], city: "Pune", budget: 500 }) });
    const [u] = await t.db.query(`SELECT email FROM users WHERE is_eval LIMIT 1`);
    expect((await json("/api/auth/login", { method: "POST", body: JSON.stringify({ email: u.email, password: "" }) })).status).toBe(401);
  });
});

describe("commerce REST uses the same rules", () => {
  it("search filters, cuisine, ETA sort and per-user isolation of carts", async () => {
    const a = (await signup("a@example.com")).body.token;
    const b = (await signup("b@example.com")).body.token;
    const s = await json("/api/restaurants?cuisine=South%20Indian&sort_by=eta&limit=10", { token: a });
    expect(s.body.restaurants.length).toBeGreaterThan(0);
    for (const r of s.body.restaurants) expect(r.cuisines.join(" ")).toMatch(/South Indian/);
    const etas = s.body.restaurants.map((r: any) => r.eta_minutes);
    expect(etas).toEqual([...etas].sort((x, y) => x - y));

    const r = s.body.restaurants[0];
    const add = await json("/api/cart/items", { method: "POST", token: a, body: JSON.stringify({ dish_id: r.matching_dishes[0].dish_id, quantity: 1 }) });
    expect(add.status).toBe(200);
    expect((await json("/api/cart", { token: b })).body.items).toHaveLength(0);
    expect((await json("/api/cart", { token: a })).body.items).toHaveLength(1);
    expect((await json("/api/cart", {})).status).toBe(401);
  });

  it("orders in a city outside the catalogue explain themselves", async () => {
    const tok = (await signup("far@example.com", { city: "Shillong" })).body.token;
    const s = await json("/api/restaurants", { token: tok });
    expect(s.body.count).toBe(0);
    expect(s.body.note).toMatch(/does not deliver/);
  });
});
