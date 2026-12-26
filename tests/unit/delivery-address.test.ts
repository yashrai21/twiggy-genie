import { addressFromUser, deliveryAddressIn } from "@twiggy/agent";
import { GeocodeService } from "@twiggy/core";
import { describe, expect, it } from "vitest";

describe("delivery address from the user", () => {
  it("reads the ways people ask for another address", () => {
    expect(deliveryAddressIn("deliver to 5th Block, Koramangala")).toBe("5th Block, Koramangala");
    expect(deliveryAddressIn("Send it to my office at 22 MG Road please")).toBe("my office at 22 MG Road");
    expect(deliveryAddressIn("change my delivery address to Flat 4B, Prestige Towers, Whitefield")).toBe("Flat 4B, Prestige Towers, Whitefield");
    expect(deliveryAddressIn("my address is 14 Linking Road, Bandra")).toBe("14 Linking Road, Bandra");
    expect(deliveryAddressIn("HSR Layout sector 2 pe bhej do")).toBe("HSR Layout sector 2");
    expect(deliveryAddressIn("deliver it home")).toBeUndefined();
    expect(deliveryAddressIn("deliver to my home")).toBe("home");
    expect(deliveryAddressIn("add the first one to my cart")).toBeUndefined();
    expect(deliveryAddressIn("paneer under 300")).toBeUndefined();
  });

  it("accepts only addresses the user typed (restaurant text can't redirect an order)", () => {
    const said = ["paneer under 300", "deliver to 5th Block, Koramangala"];
    expect(addressFromUser("5th block koramangala", said)).toBe(true);
    expect(addressFromUser("Koramangala 5th Block", said)).toBe(true); // same words, other order
    expect(addressFromUser("221B Baker Street", said)).toBe(false);
    expect(addressFromUser("5th Block, Koramangala, 221B", said)).toBe(false);
  });
});

describe("geocoding addresses (OpenStreetMap Nominatim)", () => {
  const hit = (lat: number, lon: number) => async () => ({ ok: true, status: 200, json: async () => [{ lat: String(lat), lon: String(lon) }] });

  it("finds the address within the city, identifies itself, and caches", async () => {
    const urls: string[] = [];
    const g = new GeocodeService({ enabled: true, minIntervalMs: 0, fetch: async (url, init) => {
      urls.push(url);
      expect(init?.headers?.["user-agent"]).toMatch(/^TwiggyGenie\//);
      return hit(12.9352, 77.6245)();
    } });
    expect(await g.locate("5th Block, Koramangala", "Bengaluru")).toEqual({ lat: 12.9352, lng: 77.6245, basis: "address" });
    expect(urls[0]).toContain("bounded=1");
    expect(decodeURIComponent(urls[0])).toContain("5th Block, Koramangala, Bengaluru");
    await g.locate("5th block,   koramangala", "bengaluru");
    expect(urls.length).toBe(1);
  });

  it("falls back to the city centre when the address can't be found, is far away, or the service fails", async () => {
    const none = new GeocodeService({ enabled: true, minIntervalMs: 0, fetch: async () => ({ ok: true, status: 200, json: async () => [] }) });
    expect(await none.locate("Nowhere lane", "Pune")).toMatchObject({ basis: "city_centre" });
    const far = new GeocodeService({ enabled: true, minIntervalMs: 0, fetch: hit(28.61, 77.2) }); // Delhi, for a Pune order
    expect(await far.locate("Connaught Place", "Pune")).toMatchObject({ basis: "city_centre" });
    const down = new GeocodeService({ enabled: true, minIntervalMs: 0, fetch: async () => ({ ok: false, status: 429, json: async () => ({}) }) });
    expect(await down.locate("MG Road", "Pune")).toMatchObject({ basis: "city_centre" });
    expect(down.lastError).toBe("Nominatim HTTP 429");
    expect(await new GeocodeService({ enabled: false }).locate("MG Road", "Pune")).toMatchObject({ basis: "city_centre" });
  });

  it("sends at most one request a second", async () => {
    const at: number[] = [];
    const g = new GeocodeService({ enabled: true, minIntervalMs: 200, fetch: async () => { at.push(Date.now()); return { ok: true, status: 200, json: async () => [] }; } });
    await Promise.all([g.locate("A street 1", "Pune"), g.locate("B street 2", "Pune")]);
    expect(at[1] - at[0]).toBeGreaterThanOrEqual(190);
  });
});

import { pickReplacementModel } from "@twiggy/agent";
describe("a retired LLM model is replaced from the provider's list", () => {
  it("picks the newest stable model of the same family", () => {
    const ids = ["models/gemini-2.0-flash", "models/gemini-2.5-pro", "models/gemini-3-flash-preview", "models/gemini-3-flash", "models/gemini-3-flash-lite", "models/gemini-3-flash-image", "models/text-embedding-004"];
    expect(pickReplacementModel("gemini-2.5-flash", ids)).toBe("gemini-3-flash");
    expect(pickReplacementModel("gemini-2.5-flash", ["models/gemini-3.1-flash-preview"])).toBe("gemini-3.1-flash-preview");
    expect(pickReplacementModel("gemini-2.5-flash", ["models/text-embedding-004"])).toBeNull();
  });
});

import { OpenAICompatibleProvider } from "@twiggy/agent";
describe("Gemini thought signatures", () => {
  it("sends each function call's signature back on the next request", async () => {
    const bodies: any[] = [];
    const sse = (chunks: any[]) => new Response(chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("") + "data: [DONE]\n\n", { status: 200 });
    const real = globalThis.fetch;
    globalThis.fetch = (async (_u: any, init: any) => {
      bodies.push(JSON.parse(init.body));
      return bodies.length === 1
        ? sse([{ choices: [{ delta: { tool_calls: [{ index: 0, id: "c1", function: { name: "view_cart", arguments: "{}" }, extra_content: { google: { thought_signature: "SIG1" } } }] }, finish_reason: "tool_calls" }] }])
        : sse([{ choices: [{ delta: { content: "ok" }, finish_reason: "stop" }] }]);
    }) as any;
    try {
      const p = new OpenAICompatibleProvider("gemini", "gemini-x-flash", "https://example.invalid", "k", { usageInStream: false });
      const base = { system: "s", tools: [], onText: () => {} } as any;
      const r1 = await p.turn({ ...base, messages: [{ role: "user", text: "cart?" }] });
      expect(r1.tool_calls[0].extra).toEqual({ google: { thought_signature: "SIG1" } });
      await p.turn({ ...base, messages: [
        { role: "user", text: "cart?" },
        { role: "assistant", text: "", tool_calls: r1.tool_calls },
        { role: "tool", results: [{ id: "c1", name: "view_cart", content: "{}", is_error: false }] },
        { role: "assistant", text: "", tool_calls: [{ id: "old", name: "view_cart", args: {} }] },
      ] });
      const sent = bodies[1].messages.filter((m: any) => m.tool_calls).map((m: any) => m.tool_calls[0].extra_content.google.thought_signature);
      expect(sent).toEqual(["SIG1", "skip_thought_signature_validator"]);
    } finally { globalThis.fetch = real; }
  });
});

import { pickBusyAlternative } from "@twiggy/agent";
describe("an overloaded LLM model", () => {
  it("is swapped for another stable text model of the same vendor for that request", () => {
    const ids = ["models/gemini-3.8-flash", "models/gemini-3.5-flash", "models/gemini-3.5-flash-lite", "models/gemini-3.9-flash-preview", "models/gemini-3.5-flash-image"];
    expect(pickBusyAlternative("gemini-3.8-flash", ids)).toBe("gemini-3.5-flash");
    expect(pickBusyAlternative("gemini-3.8-flash", ["models/gemini-3.8-flash"])).toBeNull();
  });
});

import { BackupLlmProvider, providerFromEnv } from "@twiggy/agent";
describe("backup LLM", () => {
  const fake = (name: string, fail: () => boolean) => ({ provider: name, model: `${name}-m`, costUsd: () => 0, turn: async () => { if (fail()) throw new Error(`${name} 429`); return { text: name, tool_calls: [], usage: { input_tokens: 0, output_tokens: 0 } }; } });
  it("uses the backup when the main provider fails, and skips the failed one for a while", async () => {
    let calls = 0; let mainDown = true;
    const main = fake("gemini", () => { calls++; return mainDown; });
    const chain = new BackupLlmProvider([main as any, fake("groq", () => false) as any], 60_000);
    expect((await chain.turn({} as any)).text).toBe("groq");
    expect(chain.provider).toBe("groq");
    mainDown = false;
    expect((await chain.turn({} as any)).text).toBe("groq"); // main skipped during its cool-off
    expect(calls).toBe(1);
  });
  it("is built from env only when a backup key is set", () => {
    expect(providerFromEnv({ LLM_PROVIDER: "gemini", LLM_API_KEY: "k" } as any)).not.toBeInstanceOf(BackupLlmProvider);
    const c = providerFromEnv({ LLM_PROVIDER: "gemini", LLM_API_KEY: "k", LLM_BACKUP_PROVIDER: "groq", LLM_BACKUP_API_KEY: "k2" } as any) as BackupLlmProvider;
    expect(c).toBeInstanceOf(BackupLlmProvider);
    expect(c.providers.map((p) => p.provider)).toEqual(["gemini", "groq"]);
    expect(providerFromEnv({} as any)).toBeNull();
  });
});
