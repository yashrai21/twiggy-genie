/** Regressions found by the eval suite (see docs/EVALUATION.md, "What the evals caught"). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { evalToken, startTestApp } from "../helpers.js";

describe("search relevance", () => {
  let t: Awaited<ReturnType<typeof startTestApp>>;
  beforeAll(async () => { t = await startTestApp({ llm: null }); });
  afterAll(async () => { await t.close(); });
  const search = async (tok: string, qs: string) => (await fetch(`${t.url}/api/restaurants?${qs}`, { headers: { authorization: `Bearer ${tok}` } })).json() as Promise<any>;

  it("ranks dishes named after the query above dishes that only match a cuisine label", async () => {
    const tok = await evalToken(t.url, { diet: "veg", allergens: [], city: "Bengaluru", budget: 400 });
    const r = await search(tok, "query=biryani&max_price=300");
    expect(r.restaurants.length).toBeGreaterThan(0);
    for (const rest of r.restaurants) expect(rest.matching_dishes[0].name.toLowerCase()).toContain("biryani");
  });

  it("keeps only full matches for a multi-word query, even when sorted by rating", async () => {
    const tok = await evalToken(t.url, { diet: "nonveg", allergens: [], city: "Delhi", budget: 800 });
    const r = await search(tok, "query=butter%20chicken&sort_by=rating");
    expect(r.restaurants.length).toBeGreaterThan(0);
    for (const rest of r.restaurants) expect(rest.matching_dishes[0].name).toBe("Butter Chicken");
  });

  it("explains an empty result instead of returning nothing silently", async () => {
    const tok = await evalToken(t.url, { diet: "nonveg", allergens: [], city: "Hyderabad", budget: 600 });
    const r = await search(tok, "query=biryani&max_price=350");
    expect(r.restaurants).toHaveLength(0);
    expect(r.out_of_delivery_range_hidden).toBeGreaterThan(0);
    expect(r.why_empty).toMatch(/delivery radius/);
  });
});
