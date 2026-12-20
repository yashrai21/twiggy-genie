import { describe, expect, it } from "vitest";
import { cityKey, deliveryFee, estimateTravel, etaMinutes, isWithinHours, priceOrder } from "@twiggy/core";

describe("ETA", () => {
  it("is prep time + distance-based travel", () => {
    const t = estimateTravel({ lat: 12.9352, lng: 77.6245, city: "Bengaluru" }, { lat: 12.9784, lng: 77.6408, city: "Bengaluru" });
    expect(t.distance_km).toBeGreaterThan(4.5);
    expect(t.distance_km).toBeLessThan(5.5);
    // 5 km at 20 km/h = 15 min, + 5 min hand-off
    expect(t.travel_minutes).toBe(Math.ceil((t.distance_km / 20) * 60) + 5);
    expect(etaMinutes(18, t.travel_minutes)).toBe(18 + t.travel_minutes);
  });
  it("farther restaurants take longer", () => {
    const near = estimateTravel({ lat: 12.97, lng: 77.59, city: "Bengaluru" }, { lat: 12.975, lng: 77.595, city: "Bengaluru" });
    const far = estimateTravel({ lat: 12.97, lng: 77.59, city: "Bengaluru" }, { lat: 12.9, lng: 77.7, city: "Bengaluru" });
    expect(far.travel_minutes).toBeGreaterThan(near.travel_minutes);
  });
  it("other cities are not deliverable", () => {
    expect(estimateTravel({ lat: 19.07, lng: 72.87, city: "Mumbai" }, { lat: 12.97, lng: 77.59, city: "Bangalore" }).deliverable).toBe(false);
  });
  it("city aliases", () => {
    expect(cityKey("Bangalore")).toBe("bengaluru");
    expect(cityKey("Gurgaon")).toBe("gurugram");
  });
});

describe("pricing", () => {
  it("delivery fee grows with distance and is capped", () => {
    expect(deliveryFee(2)).toBe(20);
    expect(deliveryFee(5)).toBe(34);
    expect(deliveryFee(40)).toBe(80);
  });
  it("totals add up", () => {
    const p = priceOrder(400, 5);
    expect(p.total).toBe(p.subtotal + p.delivery_fee + p.platform_fee + p.taxes);
    expect(p.taxes).toBe(20);
  });
});

describe("opening hours (IST)", () => {
  const at = (h: number, m = 0) => new Date(Date.UTC(2026, 0, 1, h, m) - 330 * 60_000);
  it("handles same-day and overnight ranges", () => {
    expect(isWithinHours("11:00-23:00", at(12))).toBe(true);
    expect(isWithinHours("11:00-23:00", at(9))).toBe(false);
    expect(isWithinHours("18:00-02:00", at(1))).toBe(true);
    expect(isWithinHours("18:00-02:00", at(10))).toBe(false);
    expect(isWithinHours(null, at(3))).toBe(true);
  });
});
