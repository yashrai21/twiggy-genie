import { classifyWeather, WeatherService } from "@twiggy/core";
import { describe, expect, it } from "vitest";

const reply = (current: any, ok = true) => async () => ({ ok, status: ok ? 200 : 503, json: async () => ({ current }) });

describe("weather suggestions", () => {
  it("classifies WMO codes and temperatures", () => {
    expect(classifyWeather(26, 63)).toBe("rain");
    expect(classifyWeather(26, 95)).toBe("rain");
    expect(classifyWeather(26, 2, 1.2)).toBe("rain");
    expect(classifyWeather(36, 0)).toBe("hot");
    expect(classifyWeather(12, 1)).toBe("cold");
    expect(classifyWeather(24, 1)).toBe("pleasant");
  });

  it("parses Open-Meteo and caches per city", async () => {
    let calls = 0;
    const w = new WeatherService({ enabled: true, fetch: async (url) => { calls++; expect(url).toContain("latitude=12.97"); return reply({ temperature_2m: 22.4, precipitation: 2, weather_code: 61 })(); } });
    const a = await w.forCity("Bengaluru");
    expect(a).toMatchObject({ condition: "rain", temp_c: 22, source: "open-meteo" });
    expect(a!.ideas).toContain("pav bhaji");
    await w.forCity("bengaluru");
    expect(calls).toBe(1);
  });

  it("falls back to MET Norway, then wttr.in, when Open-Meteo is rate-limited", async () => {
    const seen: string[] = [];
    const met = new WeatherService({ enabled: true, fetch: async (url, init) => {
      seen.push(url);
      if (url.includes("open-meteo")) return { ok: false, status: 429, json: async () => ({}) };
      expect(init?.headers?.["user-agent"]).toMatch(/^TwiggyGenie\//); // MET Norway requires an identifying User-Agent
      return { ok: true, status: 200, json: async () => ({ properties: { timeseries: [{ data: { instant: { details: { air_temperature: 24.6 } }, next_1_hours: { summary: { symbol_code: "lightrainshowers_day" }, details: { precipitation_amount: 0.4 } } } }] } }) };
    } });
    expect(await met.forCity("Mumbai")).toMatchObject({ source: "met-norway", condition: "rain", temp_c: 25 });
    expect(seen[1]).toContain("api.met.no");

    const wttr = new WeatherService({ enabled: true, fetch: async (url) => url.includes("wttr.in")
      ? { ok: true, status: 200, json: async () => ({ current_condition: [{ temp_C: "34", precipMM: "0.0", weatherDesc: [{ value: "Sunny" }] }] }) }
      : { ok: false, status: url.includes("met.no") ? 403 : 429, json: async () => ({}) } });
    expect(await wttr.forCity("Delhi")).toMatchObject({ source: "wttr.in", condition: "hot", temp_c: 34 });
    expect(wttr.lastSource).toBe("wttr.in");

    const none = new WeatherService({ enabled: true, fetch: async () => ({ ok: false, status: 429, json: async () => ({}) }) });
    expect(await none.forCity("Pune")).toBeNull();
    expect(none.lastError).toBe("Open-Meteo HTTP 429; MET Norway HTTP 429; wttr.in HTTP 429");
  });

  it("returns null, never a guess, when off, unknown, failing or timing out", async () => {
    expect(await new WeatherService({ enabled: false, fetch: reply({ temperature_2m: 30, weather_code: 0 }) }).forCity("Pune")).toBeNull();
    expect(await new WeatherService({ enabled: true, fetch: reply({}) }).forCity("Atlantis")).toBeNull();
    expect(await new WeatherService({ enabled: true, fetch: reply({}, false) }).forCity("Pune")).toBeNull();
    expect(await new WeatherService({ enabled: true, fetch: async () => { throw new Error("ENOTFOUND"); } }).forCity("Pune")).toBeNull();
    const slow = new WeatherService({ enabled: true, timeoutMs: 50, fetch: (_u, init) => new Promise((_, rej) => init?.signal?.addEventListener("abort", () => rej(new Error("timeout")))) });
    expect(await slow.forCity("Pune")).toBeNull();
  });
});
