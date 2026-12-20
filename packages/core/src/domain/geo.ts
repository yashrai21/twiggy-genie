/** City centroids used when a user or restaurant has no coordinates. */
export const CITY_CENTROIDS: Record<string, { lat: number; lng: number }> = {
  bengaluru: { lat: 12.9716, lng: 77.5946 },
  mumbai: { lat: 19.076, lng: 72.8777 },
  delhi: { lat: 28.6139, lng: 77.209 },
  hyderabad: { lat: 17.385, lng: 78.4867 },
  chennai: { lat: 13.0827, lng: 80.2707 },
  pune: { lat: 18.5204, lng: 73.8567 },
  kolkata: { lat: 22.5726, lng: 88.3639 },
  gurugram: { lat: 28.4595, lng: 77.0266 },
  noida: { lat: 28.5355, lng: 77.391 },
  ahmedabad: { lat: 23.0225, lng: 72.5714 },
  jaipur: { lat: 26.9124, lng: 75.7873 },
};

const CITY_ALIASES: Record<string, string> = {
  bangalore: "bengaluru", bengaluru: "bengaluru", blr: "bengaluru",
  bombay: "mumbai", mumbai: "mumbai",
  "new delhi": "delhi", delhi: "delhi", ncr: "delhi",
  hyderabad: "hyderabad", secunderabad: "hyderabad",
  madras: "chennai", chennai: "chennai",
  pune: "pune", poona: "pune",
  calcutta: "kolkata", kolkata: "kolkata",
  gurgaon: "gurugram", gurugram: "gurugram",
  noida: "noida", ahmedabad: "ahmedabad", jaipur: "jaipur",
};

/** Canonical lower-case city key ("Bangalore" -> "bengaluru"). */
export function cityKey(city: string): string {
  const k = city.toLowerCase().trim().replace(/\s+/g, " ");
  return CITY_ALIASES[k] ?? k;
}

export function haversineKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

export const DELIVERY = {
  /** Average rider speed in city traffic. */
  speedKmph: 20,
  /** Fixed minutes for rider pickup and hand-over. */
  handoffMinutes: 5,
  /** Beyond this straight-line distance a restaurant does not deliver. */
  maxDistanceKm: 15,
  /** Assumed distance when coordinates are missing on either side. */
  fallbackDistanceKm: 4,
};

export interface Located { lat: number | null; lng: number | null; city: string }

export function resolvePoint(p: Located): { lat: number; lng: number } | null {
  if (p.lat != null && p.lng != null) return { lat: p.lat, lng: p.lng };
  return CITY_CENTROIDS[cityKey(p.city)] ?? null;
}

export interface DeliveryEstimate {
  distance_km: number;
  travel_minutes: number;
  deliverable: boolean;
  basis: "coordinates" | "city_fallback";
}

/** Distance-based travel estimate. Different cities are never deliverable. */
export function estimateTravel(from: Located, to: Located): DeliveryEstimate {
  const sameCity = cityKey(from.city) === cityKey(to.city);
  const a = resolvePoint(from);
  const b = resolvePoint(to);
  let distance = DELIVERY.fallbackDistanceKm;
  let basis: DeliveryEstimate["basis"] = "city_fallback";
  if (a && b && from.lat != null && to.lat != null) {
    distance = haversineKm(a, b);
    basis = "coordinates";
  } else if (a && b && (from.lat != null || to.lat != null)) {
    distance = haversineKm(a, b);
  }
  distance = Math.round(distance * 100) / 100;
  const travel = Math.ceil((distance / DELIVERY.speedKmph) * 60) + DELIVERY.handoffMinutes;
  return { distance_km: distance, travel_minutes: travel, deliverable: sameCity && distance <= DELIVERY.maxDistanceKm, basis };
}

/** ETA = preparation time + distance-based travel time. */
export function etaMinutes(prepMinutes: number, travelMinutes: number): number {
  return Math.max(0, Math.round(prepMinutes)) + travelMinutes;
}
