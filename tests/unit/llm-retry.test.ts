/** Free-tier providers (Groq, Gemini) answer 429 under load: the provider waits and retries. */
import { createServer } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { OpenAICompatibleProvider } from "../../packages/agent/src/llm/openai.js";
import { retryDelayMs } from "../../packages/agent/src/llm/openai.js";

describe("OpenAI-compatible provider retries", () => {
  let calls = 0;
  let url = "";
  const server = createServer((req, res) => {
    req.resume();
    calls++;
    if (calls === 1) { res.writeHead(429, { "retry-after": "0.3" }); res.end('{"error":"rate limited"}'); return; }
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: "Hello" }, finish_reason: null }] })}\n\n`);
    res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 2 } })}\n\n`);
    res.end("data: [DONE]\n\n");
  });
  beforeAll(async () => { await new Promise<void>((r) => server.listen(0, "127.0.0.1", r)); url = `http://127.0.0.1:${(server.address() as any).port}`; });
  afterAll(() => { server.close(); });

  it("waits for Retry-After on 429 and then succeeds", async () => {
    const p = new OpenAICompatibleProvider("groq", "test-model", url, "dummy-key");
    const t0 = Date.now();
    const out = await p.turn({ system: "s", messages: [{ role: "user", text: "hi" } as any], tools: [], onText: () => {} });
    expect(calls).toBe(2);
    expect(out.text).toBe("Hello");
    expect(Date.now() - t0).toBeGreaterThanOrEqual(250);
  });

  it("computes bounded delays", () => {
    expect(retryDelayMs("2", 0)).toBe(2000);
    expect(retryDelayMs(null, 0)).toBe(2000);
    expect(retryDelayMs(null, 5)).toBe(10000);
    expect(retryDelayMs("120", 0)).toBe(20000);
  });
});
