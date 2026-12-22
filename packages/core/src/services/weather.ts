/**
 * Current weather per city, used only to flavour suggestions ("it's raining: pav bhaji?").
 * Never on the order path. Three free, keyless sources are tried in order, because free
 * hosting shares outbound IPs and a per-IP rate limit can already be used up by others:
 *   1. Open-Meteo (rate-limited per IP),
 *   2. MET Norway (api.met.no; rate-limited per app, identified by its User-Agent),
 *   3. wttr.in.
 * If all fail, callers get null and fall back to time-of-day suggestions; the UI then
 * shows no weather at all rather than a guess.
 */
import { CITY_CENTROIDS, cityKey } from "../domain/geo.js";

export type WeatherCondition = "rain" | "hot" | "cold" | "pleasant";
export type WeatherSource = "open-meteo" | "met-norway" | "wttr.in";

export interface Weather {
  city: string;
  temp_c: number;
  condition: WeatherCondition;
  description: string;
  /** Searches that suit the weather, most fitting first. */
  ideas: string[];
  source: WeatherSource;
  fetched_at: string;
}

// Dishes from the catalogue (the organisers' dataset) that suit the weather.
const IDEAS: Record<WeatherCondition, { line: string; ideas: string[] }> = {
  rain: { line: "rainy", ideas: ["pav bhaji", "vada pav", "pani puri", "chole bhature"] },
  hot: { line: "hot", ideas: ["salad", "rasmalai", "fruit custard", "sprouts chaat"] },
  cold: { line: "chilly", ideas: ["dal makhani", "rogan josh", "aloo paratha", "idli sambar"] },
  pleasant: { line: "pleasant", ideas: [] },
};

/** WMO weather codes: drizzle, rain, showers and thunderstorms count as rain. */
export function classifyWeather(tempC: number, code: number, precipitationMm = 0): WeatherCondition {
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82) || code >= 95 || precipitationMm >= 0.3) return "rain";
  return byTemp(tempC);
}

/** For sources that describe the sky in words ("lightrainshowers_day", "Patchy rain nearby"). */
export function classifyWords(tempC: number, words: string, precipitationMm = 0): WeatherCondition {
  if (/rain|drizzle|shower|thunder|sleet/i.test(words) || precipitationMm >= 0.3) return "rain";
  return byTemp(tempC);
}

function byTemp(tempC: number): WeatherCondition {
  if (tempC >= 32) return "hot";
  if (tempC <= 17) return "cold";
  return "pleasant";
}

type FetchLike = (url: string, init?: { signal?: AbortSignal; headers?: Record<string, string> }) => Promise<{ ok: boolean; status: number; json(): Promise<any> }>;
type Reading = { temp: number; condition: WeatherCondition };
interface Source { name: WeatherSource; label: string; url: (lat: number, lng: number) => string; parse: (body: any) => Reading | null }

/** MET Norway's terms ask every client to identify itself; no personal data goes in here. */
const USER_AGENT = "TwiggyGenie/1.0 (+https://github.com/yashrai21/twiggy-genie)";

export const WEATHER_SOURCES: Source[] = [
  {
    name: "open-meteo", label: "Open-Meteo",
    url: (lat, lng) => `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&current=temperature_2m,precipitation,weather_code&timezone=Asia%2FKolkata`,
    parse: (b) => {
      const temp = Number(b?.current?.temperature_2m), code = Number(b?.current?.weather_code);
      return Number.isFinite(temp) && Number.isFinite(code) ? { temp, condition: classifyWeather(temp, code, Number(b.current.precipitation) || 0) } : null;
    },
  },
  {
    name: "met-norway", label: "MET Norway",
    url: (lat, lng) => `https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=${lat.toFixed(4)}&lon=${lng.toFixed(4)}`,
    parse: (b) => {
      const now = b?.properties?.timeseries?.[0]?.data;
      const temp = Number(now?.instant?.details?.air_temperature);
      const next = now?.next_1_hours ?? now?.next_6_hours;
      return Number.isFinite(temp) ? { temp, condition: classifyWords(temp, String(next?.summary?.symbol_code ?? ""), Number(next?.details?.precipitation_amount) || 0) } : null;
    },
  },
  {
    name: "wttr.in", label: "wttr.in",
    url: (lat, lng) => `https://wttr.in/${lat},${lng}?format=j1`,
    parse: (b) => {
      const c = b?.current_condition?.[0];
      const temp = Number(c?.temp_C);
      return Number.isFinite(temp) ? { temp, condition: classifyWords(temp, String(c?.weatherDesc?.[0]?.value ?? ""), Number(c?.precipMM) || 0) } : null;
    },
  },
];

export class WeatherService {
  private cache = new Map<string, { at: number; value: Weather | null }>();
  /** Why the last attempt failed (every source), for /api/meta and the status page. Never contains secrets (there are none). */
  lastError: string | null = null;
  lastOkAt: string | null = null;
  lastSource: WeatherSource | null = null;

  constructor(
    private opts: { enabled?: boolean; fetch?: FetchLike; ttlMs?: number; failTtlMs?: number; timeoutMs?: number; sources?: Source[] } = {},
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

    const f = this.opts.fetch ?? (globalThis.fetch as unknown as FetchLike);
    const failures: string[] = [];
    let value: Weather | null = null;
    for (const src of this.opts.sources ?? WEATHER_SOURCES) {
      try {
        const res = await f(src.url(at.lat, at.lng), { signal: AbortSignal.timeout(this.opts.timeoutMs ?? 2500), headers: { "user-agent": USER_AGENT, accept: "application/json" } });
        if (!res.ok) { failures.push(`${src.label} HTTP ${res.status}`); continue; }
        const r = src.parse(await res.json());
        if (!r) { failures.push(`${src.label} gave no temperature`); continue; }
        value = {
          city, temp_c: Math.round(r.temp), condition: r.condition,
          description: `${IDEAS[r.condition].line}, ${Math.round(r.temp)}°C`,
          ideas: IDEAS[r.condition].ideas, source: src.name, fetched_at: new Date(now).toISOString(),
        };
        break;
      } catch (err: any) {
        failures.push(`${src.label} ${err?.name ?? "Error"}: ${String(err?.cause?.code ?? err?.message ?? err).slice(0, 80)}`);
      }
    }
    if (value) { this.lastError = null; this.lastOkAt = value.fetched_at; this.lastSource = value.source; }
    else this.lastError = failures.join("; ");
    this.cache.set(key, { at: now, value });
    return value;
  }
}
