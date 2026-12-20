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
    expect(a!.ideas).toContain("pakora");
    await w.forCity("bengaluru");
    expect(calls).toBe(1);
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
