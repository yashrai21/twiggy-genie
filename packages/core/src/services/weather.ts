/**
 * Current weather per city from Open-Meteo (free, no API key), used only to
 * flavour suggestions ("it's raining: chai and pakoras?"). Never on the order
 * path. If the service is off or unreachable, callers get null and fall back to
 * time-of-day suggestions; the UI then shows no weather at all rather than a guess.
 */
import { CITY_CENTROIDS, cityKey } from "../domain/geo.js";

export type WeatherCondition = "rain" | "hot" | "cold" | "pleasant";

export interface Weather {
  city: string;
  temp_c: number;
  condition: WeatherCondition;
  description: string;
  /** Searches that suit the weather, most fitting first. */
  ideas: string[];
  source: "open-meteo";
  fetched_at: string;
}

const IDEAS: Record<WeatherCondition, { line: string; ideas: string[] }> = {
  rain: { line: "rainy", ideas: ["pakora", "chai", "soup", "samosa"] },
  hot: { line: "hot", ideas: ["lassi", "cold coffee", "salad", "ice cream"] },
  cold: { line: "chilly", ideas: ["soup", "chai", "paratha", "dal makhani"] },
  pleasant: { line: "pleasant", ideas: [] },
};

/** WMO weather codes: drizzle, rain, showers and thunderstorms count as rain. */
export function classifyWeather(tempC: number, code: number, precipitationMm = 0): WeatherCondition {
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82) || code >= 95 || precipitationMm >= 0.3) return "rain";
  if (tempC >= 32) return "hot";
  if (tempC <= 17) return "cold";
  return "pleasant";
}

type FetchLike = (url: string, init?: { signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<any> }>;

export class WeatherService {
  private cache = new Map<string, { at: number; value: Weather | null }>();
  /** Why the last call failed, for /api/meta and the status page. Never contains secrets (there are none). */
  lastError: string | null = null;
  lastOkAt: string | null = null;

  constructor(
    private opts: { enabled?: boolean; fetch?: FetchLike; ttlMs?: number; failTtlMs?: number; timeoutMs?: number; baseUrl?: string } = {},
  ) {}

  get enabled() {
    return this.opts.enabled ?? (process.env.WEATHER !== "off" && process.env.NODE_ENV !== "test");
  }

  async forCity(city: string): Promise<Weather | null> {
    if (!this.enabled) return null;
    const key = cityKey(city);
    const at = CITY_CENTROIDS[key];
    if (!at) return null;
    const hit = this.cache.get(key);
    const now = Date.now();
    if (hit && now - hit.at < (hit.value ? this.opts.ttlMs ?? 30 * 60_000 : this.opts.failTtlMs ?? 5 * 60_000)) return hit.value;
    let value: Weather | null = null;
    try {
      const url = `${this.opts.baseUrl ?? "https://api.open-meteo.com"}/v1/forecast?latitude=${at.lat}&longitude=${at.lng}&current=temperature_2m,precipitation,weather_code&timezone=Asia%2FKolkata`;
      const f = this.opts.fetch ?? (globalThis.fetch as unknown as FetchLike);
      const res = await f(url, { signal: AbortSignal.timeout(this.opts.timeoutMs ?? 2500) });
      if (!res.ok) this.lastError = `Open-Meteo answered HTTP ${res.status}`;
      if (res.ok) {
        const c = (await res.json())?.current;
        const temp = Number(c?.temperature_2m);
        const code = Number(c?.weather_code);
        if (Number.isFinite(temp) && Number.isFinite(code)) {
          const condition = classifyWeather(temp, code, Number(c?.precipitation) || 0);
          value = {
            city, temp_c: Math.round(temp), condition,
            description: `${IDEAS[condition].line}, ${Math.round(temp)}°C`,
            ideas: IDEAS[condition].ideas, source: "open-meteo", fetched_at: new Date(now).toISOString(),
          };
          this.lastError = null;
          this.lastOkAt = value.fetched_at;
        } else this.lastError = "Open-Meteo response had no current temperature";
      }
    } catch (err: any) {
      value = null; // timeout or network error: suggestions fall back to time of day
      this.lastError = `${err?.name ?? "Error"}: ${String(err?.cause?.code ?? err?.message ?? err).slice(0, 120)}`;
    }
    this.cache.set(key, { at: now, value });
    return value;
  }
}
