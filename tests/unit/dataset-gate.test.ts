import { gatePlaceOrder, isExplicitYes, parseSearch } from "@twiggy/agent";
import { normalizeDataset, parseCsv, toSpice } from "@twiggy/core";
import { describe, expect, it } from "vitest";

describe("dataset normaliser", () => {
  it("reads CSV with quotes", () => {
    expect(parseCsv('id,name\n1,"Dosa, Masala"\n2,"Say ""hi"""\n')).toEqual([{ id: "1", name: "Dosa, Masala" }, { id: "2", name: 'Say "hi"' }]);
  });
  it("maps common field names and rejects dishes with no veg/non-veg label", () => {
    const ds = normalizeDataset(
      [{ restaurant_id: "R1", name: "A", city: "Pune", status: "closed", location: { lat: 18.5, lng: 73.8 } }],
      [
        { dish_id: "D1", restaurant_id: "R1", dish_name: "Dal", veg_nonveg: "Veg", price: "₹120", prep_time_min: "15", allergens: "dairy|gluten", is_jain: "yes" },
        { dish_id: "D2", restaurant_id: "R1", name: "Mystery", price: 90 },
        { dish_id: "D3", restaurant_id: "R9", name: "Orphan", veg: true, price: 90 },
      ],
    );
    expect(ds.restaurants[0]).toMatchObject({ id: "R1", is_open: false, lat: 18.5 });
    expect(ds.dishes).toHaveLength(1);
    expect(ds.dishes[0]).toMatchObject({ diet_type: "veg", price: 120, prep_minutes: 15, allergens: ["dairy", "gluten"], jain_friendly: true });
    expect(ds.errors.join(" ")).toMatch(/D2.*classification/);
    expect(ds.errors.join(" ")).toMatch(/D3.*unknown restaurant/);
  });
  it("spice words and scales", () => {
    expect(toSpice("Extra Hot")).toBe(3);
    expect(toSpice("mild")).toBe(1);
    expect(toSpice(5, 5)).toBe(3);
    expect(toSpice(0, 5)).toBe(0);
  });
});

describe("Genie confirmation gate", () => {
  const preview = { confirmation_id: "cnf_a", total: 420, requires_amount_reconfirmation: false, turn: 3 };
  it("recognises an explicit yes and rejects hedged replies", () => {
    for (const y of ["yes", "Yes, place the order", "ok go ahead", "haan", "confirm"]) expect(isExplicitYes(y)).toBe(true);
    for (const n of ["yes but add raita", "no", "wait", "yes, make it two", "what is the total?", "sure, without onions"]) expect(isExplicitYes(n)).toBe(false);
  });
  it("blocks place_order without a preview, in the same turn, with another id, or without a yes", () => {
    expect(gatePlaceOrder({ confirmation_id: "cnf_a" }, undefined, 4, "yes").allow).toBe(false);
    expect(gatePlaceOrder({ confirmation_id: "cnf_a" }, preview, 3, "yes").allow).toBe(false);
    expect(gatePlaceOrder({ confirmation_id: "cnf_b" }, preview, 4, "yes").allow).toBe(false);
    expect(gatePlaceOrder({ confirmation_id: "cnf_a" }, preview, 4, "hmm").allow).toBe(false);
    expect(gatePlaceOrder({ confirmation_id: "cnf_a", acknowledged_total: 9999 }, preview, 4, "yes")).toEqual({ allow: true, args: { confirmation_id: "cnf_a" } });
  });
  it("passes acknowledged_total only when the shown preview required it", () => {
    const big = { ...preview, total: 2400, requires_amount_reconfirmation: true };
    expect(gatePlaceOrder({ confirmation_id: "cnf_a" }, big, 4, "yes")).toEqual({ allow: true, args: { confirmation_id: "cnf_a", acknowledged_total: 2400 } });
  });
});

describe("offline intent parser", () => {
  it("extracts price, spice, ETA and avoid-list", () => {
    const { args, avoid } = parseSearch("order something spicy under ₹300 that arrives in 30 minutes, no peanuts, I'm vegetarian");
    expect(args).toMatchObject({ max_price: 300, min_spice_level: 2, max_eta_minutes: 30, diet: "veg" });
    expect(args.query).toBeUndefined();
    expect(avoid).toContain("peanut");
  });
  it("keeps dish words", () => {
    expect(parseSearch("paneer biryani not spicy").args).toMatchObject({ query: "paneer biryani", max_spice_level: 1 });
  });
});
