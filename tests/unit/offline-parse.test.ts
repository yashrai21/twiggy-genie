import { applyRefinement, compareOptions, comboParts, parseSearch, refinementIn, type DishOption } from "@twiggy/agent";
import { describe, expect, it } from "vitest";

describe("offline planner parsing", () => {
  it("splits a multi-dish request into dishes with quantities", () => {
    const parts = comboParts("2 masala dosa and a filter coffee");
    expect(parts.map((p) => [p.query, p.qty])).toEqual([["masala dosa", 2], ["filter coffee", 1]]);
    expect(comboParts("dal makhani, butter naan aur ek sweet lassi").map((p) => p.query)).toEqual(["dal makhani", "butter naan", "sweet lassi"]);
  });

  it("applies a shared constraint to every dish of a combo", () => {
    const parts = comboParts("paneer tikka and a lassi, under 300");
    expect(parts).toHaveLength(2);
    for (const p of parts) expect(p.args.max_price).toBe(300);
  });

  it("does not split single requests that contain 'and' or commas", () => {
    for (const s of ["hot and sour soup", "spicy and cheap", "add the first one, make it two", "masala dosa, quick please", "Something spicy under ₹300 that arrives in 45 minutes, no peanuts", "bhai kuch teekha chahiye under 250, jaldi"]) {
      expect(comboParts(s), s).toEqual([]);
    }
  });

  it("recognises refinements in English and Hinglish", () => {
    expect(refinementIn("something cheaper")).toBe("cheaper");
    expect(refinementIn("aur sasta")).toBe("cheaper");
    expect(refinementIn("too spicy")).toBe("milder");
    expect(refinementIn("make it spicier")).toBe("spicier");
    expect(refinementIn("kuch aur dikhao")).toBe("more");
    expect(refinementIn("anything faster?")).toBe("faster");
    expect(refinementIn("paneer tikka")).toBeUndefined();
  });

  it("refinement words never leak into the search query", () => {
    for (const s of ["something cheaper", "show more", "kuch aur dikhao", "surprise me", "aur sasta"]) expect(parseSearch(s).args.query, s).toBeUndefined();
    expect(parseSearch("mujhe teekha paneer chahiye under 300").args).toMatchObject({ query: "paneer", max_price: 300, min_spice_level: 2 });
  });

  const opts = [
    { dish_id: "a", name: "Dish A", price: 250, spice: "medium", spice_level: 2, rating: 4.1, eta_minutes: 40, restaurant_name: "R1" },
    { dish_id: "b", name: "Dish B", price: 150, spice: "hot", spice_level: 3, rating: 4.8, eta_minutes: 30, restaurant_name: "R2" },
    { dish_id: "c", name: "Dish C", price: 200, spice: "mild", spice_level: 1, rating: 4.5, eta_minutes: 25, restaurant_name: "R3" },
  ] as DishOption[];

  it("answers comparisons from the options shown", () => {
    expect(compareOptions("which is the cheapest?", opts)).toMatch(/option 2, \*\*Dish B\*\*.*₹150/);
    expect(compareOptions("which one is spiciest", opts)).toMatch(/Dish B/);
    expect(compareOptions("kaunsa jaldi aayega, fastest?", opts)).toMatch(/Dish C/);
    expect(compareOptions("which is best rated", opts)).toMatch(/Dish B/);
    expect(compareOptions("cheapest", [])).toBeUndefined();
  });

  it("turns refinements into filters relative to what was shown", () => {
    expect(applyRefinement({}, "cheaper", opts)).toMatchObject({ max_price: 149, sort_by: "price" });
    expect(applyRefinement({ min_spice_level: 2 }, "milder", opts)).toEqual({ max_spice_level: 0 });
    expect(applyRefinement({}, "spicier", opts)).toMatchObject({ min_spice_level: 3 });
    expect(applyRefinement({}, "faster", opts)).toMatchObject({ max_eta_minutes: 24, sort_by: "eta" });
  });
});
