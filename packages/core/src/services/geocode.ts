/**
 * Turns a delivery address into map coordinates, so delivery fee and ETA use the real
 * distance from the restaurant instead of the city centre. Uses OpenStreetMap's Nominatim
 * (free, no key; its policy asks for an identifying User-Agent and at most one request a
 * second, both honoured here, plus a cache). The search is bounded to the user's city:
 * an address that can't be found there falls back to the city centre, and callers say so.
 */
import { CITY_CENTROIDS, cityKey } from "../domain/geo.js";

export interface GeoPoint { lat: number; lng: number }
export interface GeoLocated extends GeoPoint { basis: "address" | "city_centre"; label?: string }

type FetchLike = (url: string, init?: { signal?: AbortSignal; headers?: Record<string, string> }) => Promise<{ ok: boolean; status: number; json(): Promise<any> }>;

const USER_AGENT = "TwiggyGenie/1.0 (+https://github.com/yashrai21/twiggy-genie)";
/** Half-width of the search box around the city centre, in degrees (about 40 km). */
const BOX = 0.35;

export class GeocodeService {
  private cache = new Map<string, GeoPoint | null>();
  private nextSlot = 0;
  lastError: string | null = null;

  constructor(private opts: { enabled?: boolean; fetch?: FetchLike; timeoutMs?: number; minIntervalMs?: number } = {}) {}

  get enabled() {
    return this.opts.enabled ?? (process.env.GEOCODER !== "off" && process.env.NODE_ENV !== "test");
  }

  /** The address's coordinates within `city`, or the city centre (basis "city_centre") when it can't be found. */
  async locate(address: string, city: string): Promise<GeoLocated | null> {
    const centre = CITY_CENTROIDS[cityKey(city)];
    if (!centre) return null;
    const found = await this.lookup(address, city, centre);
    return found ? { ...found, basis: "address" } : { ...centre, basis: "city_centre" };
  }

  private async lookup(address: string, city: string, centre: GeoPoint): Promise<GeoPoint | null> {
    const clean = address.replace(/\s+/g, " ").trim();
    if (!this.enabled || clean.length < 3) return null;
    const key = `${cityKey(city)}|${clean.toLowerCase()}`;
    if (this.cache.has(key)) return this.cache.get(key)!;

    // One request a second, process-wide (Nominatim's usage policy).
    const gap = this.opts.minIntervalMs ?? 1100;
    const now = Date.now();
    const wait = Math.max(0, this.nextSlot - now);
    this.nextSlot = Math.max(now, this.nextSlot) + gap;
    if (wait) await new Promise((r) => setTimeout(r, wait));

    const q = /\b(bengaluru|bangalore|mumbai|delhi|hyderabad|pune|chennai)\b/i.test(clean) ? clean : `${clean}, ${city}`;
    const viewbox = [centre.lng - BOX, centre.lat + BOX, centre.lng + BOX, centre.lat - BOX].map((n) => n.toFixed(4)).join(",");
    const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&countrycodes=in&bounded=1&viewbox=${viewbox}&q=${encodeURIComponent(q)}`;
    let point: GeoPoint | null = null;
    try {
      const f = this.opts.fetch ?? (globalThis.fetch as unknown as FetchLike);
      const res = await f(url, { signal: AbortSignal.timeout(this.opts.timeoutMs ?? 3000), headers: { "user-agent": USER_AGENT, accept: "application/json", "accept-language": "en" } });
      if (!res.ok) { this.lastError = `Nominatim HTTP ${res.status}`; return null; } // not cached: may be temporary
      const hit = (await res.json())?.[0];
      const lat = Number(hit?.lat), lng = Number(hit?.lon);
      if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat - centre.lat) <= BOX && Math.abs(lng - centre.lng) <= BOX) point = { lat, lng };
      this.lastError = null;
    } catch (err: any) {
      this.lastError = `Nominatim ${err?.name ?? "Error"}: ${String(err?.cause?.code ?? err?.message ?? err).slice(0, 80)}`;
      return null;
    }
    this.cache.set(key, point);
    return point;
  }
}
