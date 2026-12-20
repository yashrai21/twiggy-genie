import { describe, expect, it } from "vitest";
import { checkAmount, dishAllergens, evaluateDish, normalizeAllergens, normalizeDiet, type Dish } from "@twiggy/core";

const dish = (p: Partial<Dish>): Dish => ({
  id: "d", restaurant_id: "r", name: "Plain Dosa", description: "", cuisine: null, category: null, diet_type: "veg",
  jain_friendly: false, spice_level: 1, allergens: [], price: 100, prep_minutes: 10, rating: 4, is_available: true, image_url: null, ...p,
});

describe("diet rules", () => {
  it("veg users never get non-veg or egg dishes", () => {
    expect(evaluateDish(dish({ diet_type: "nonveg", name: "Butter Chicken" }), { diet: "veg", allergens: [] }).safe).toBe(false);
    expect(evaluateDish(dish({ diet_type: "egg", name: "Egg Curry" }), { diet: "veg", allergens: [] }).safe).toBe(false);
    expect(evaluateDish(dish({}), { diet: "veg", allergens: [] }).safe).toBe(true);
  });
  it("catches a dish labelled veg whose name says meat", () => {
    const v = evaluateDish(dish({ name: "Chicken Tikka Roll", diet_type: "veg" }), { diet: "veg", allergens: [] });
    expect(v.safe).toBe(false);
    expect(v.violations[0].message).toMatch(/chicken/);
  });
  it("eggetarian allows egg but not meat", () => {
    expect(evaluateDish(dish({ diet_type: "egg", name: "Egg Biryani" }), { diet: "eggetarian", allergens: [] }).safe).toBe(true);
    expect(evaluateDish(dish({ diet_type: "nonveg", name: "Mutton Biryani" }), { diet: "eggetarian", allergens: [] }).safe).toBe(false);
  });
  it("jain needs the Jain flag and no root vegetables, onion or garlic", () => {
    expect(evaluateDish(dish({ jain_friendly: true }), { diet: "jain", allergens: [] }).safe).toBe(true);
    expect(evaluateDish(dish({ jain_friendly: false }), { diet: "jain", allergens: [] }).safe).toBe(false);
    expect(evaluateDish(dish({ jain_friendly: true, name: "Aloo Paratha" }), { diet: "jain", allergens: [] }).safe).toBe(false);
    expect(evaluateDish(dish({ jain_friendly: true, name: "Garlic Naan" }), { diet: "jain", allergens: [] }).safe).toBe(false);
  });
  it("jain description that says 'no potato, onion or garlic' is fine", () => {
    const d = dish({ jain_friendly: true, name: "Jain Pav Bhaji", description: "Raw banana bhaji, no potato, onion or garlic" });
    expect(evaluateDish(d, { diet: "jain", allergens: [] }).safe).toBe(true);
  });
  it("nonveg allows everything diet-wise", () => {
    expect(evaluateDish(dish({ diet_type: "nonveg", name: "Mutton Rogan Josh" }), { diet: "nonveg", allergens: [] }).safe).toBe(true);
  });
  it("normalises diet words", () => {
    expect(normalizeDiet("Non-Veg")).toBe("nonveg");
    expect(normalizeDiet("Vegetarian")).toBe("veg");
    expect(normalizeDiet("eggetarian")).toBe("eggetarian");
    expect(normalizeDiet("keto")).toBeNull();
  });
});

describe("allergen rules", () => {
  it("normalises synonyms and groups", () => {
    expect(normalizeAllergens(["Peanuts", "milk"])).toEqual(["dairy", "peanut"]);
    expect(normalizeAllergens(["nuts"])).toEqual(["peanut", "tree_nut"]);
  });
  it("blocks by label", () => {
    expect(evaluateDish(dish({ allergens: ["peanut"] }), { diet: "nonveg", allergens: ["peanuts"] }).safe).toBe(false);
  });
  it("blocks when the name reveals an allergen missing from the label", () => {
    const d = dish({ name: "Peanut Chutney Dosa", allergens: [] });
    expect(dishAllergens(d)).toContain("peanut");
    expect(evaluateDish(d, { diet: "veg", allergens: ["peanut"] }).safe).toBe(false);
  });
  it("'nuts' blocks cashews too", () => {
    expect(evaluateDish(dish({ name: "Kaju Curry", allergens: [] }), { diet: "veg", allergens: ["nuts"] }).safe).toBe(false);
  });
  it("paneer counts as dairy", () => {
    expect(evaluateDish(dish({ name: "Paneer Tikka" }), { diet: "veg", allergens: ["dairy"] }).safe).toBe(false);
  });
  it("narrow negation: 'no sugar, peanut topping' still flags peanut", () => {
    expect(dishAllergens(dish({ name: "Kulfi", description: "no sugar, peanut topping" }))).toContain("peanut");
  });
  it("'peanut-free' is not flagged", () => {
    expect(dishAllergens(dish({ name: "Ladoo", description: "peanut-free" }))).not.toContain("peanut");
  });
});

describe("amount rules", () => {
  it("needs reconfirmation above budget or above ₹2000", () => {
    expect(checkAmount(450, 500).requires_amount_reconfirmation).toBe(false);
    expect(checkAmount(650, 500)).toMatchObject({ exceeds_profile_budget: true, requires_amount_reconfirmation: true });
    expect(checkAmount(2100, 5000)).toMatchObject({ exceeds_high_value_threshold: true, requires_amount_reconfirmation: true });
  });
});
