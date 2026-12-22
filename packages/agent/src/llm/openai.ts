/** OpenAI-compatible Chat Completions (OpenAI, Groq, Gemini's OpenAI endpoint, OpenRouter), streamed. */
import { costUsd } from "./pricing.js";
import type { AgentMessage, LlmProvider, ToolCall, TurnRequest, TurnResponse, Usage } from "./types.js";

/** Retries on 429/503 before giving up (Genie then answers with the offline planner). The eval runner raises it. */
const maxRetries = () => (process.env.LLM_MAX_RETRIES != null ? Number(process.env.LLM_MAX_RETRIES) : 2);
/** Honour Retry-After (seconds) when present, else back off 2s, 5s, 10s; never wait more than 20s. */
export function retryDelayMs(retryAfter: string | null, attempt: number): number {
  const secs = retryAfter != null && retryAfter.trim() !== "" ? Number(retryAfter) : NaN;
  const ms = Number.isFinite(secs) ? secs * 1000 : [2000, 5000, 10000][Math.min(attempt, 2)];
  return Math.min(Math.max(ms, 250), 20_000);
}

export class OpenAICompatibleProvider implements LlmProvider {
  constructor(
    readonly provider: string,
    readonly model: string,
    private baseUrl: string,
    private apiKey: string,
    private opts: { usageInStream?: boolean } = {},
  ) {}

  costUsd(u: Usage) {
    return costUsd(this.model, u.input_tokens, u.output_tokens);
  }

  private toMessages(system: string, messages: AgentMessage[]) {
    const out: any[] = [{ role: "system", content: system }];
    for (const m of messages) {
      if (m.role === "user") out.push({ role: "user", content: m.text });
      else if (m.role === "assistant") {
        out.push({
          role: "assistant",
          content: m.text || null,
          ...(m.tool_calls.length ? { tool_calls: m.tool_calls.map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: JSON.stringify(c.args) } })) } : {}),
        });
      } else for (const r of m.results) out.push({ role: "tool", tool_call_id: r.id, content: r.content });
    }
    return out;
  }

  async turn(req: TurnRequest): Promise<TurnResponse> {
    const url = `${this.baseUrl.replace(/\/$/, "")}/chat/completions`;
    const body = JSON.stringify({
      model: this.model,
      messages: this.toMessages(req.system, req.messages),
      tools: req.tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.input_schema } })),
      tool_choice: "auto",
      temperature: 0.2,
      stream: true,
      ...(this.opts.usageInStream === false ? {} : { stream_options: { include_usage: true } }),
    });
    // Free tiers (Groq, Gemini) rate-limit per minute: wait and retry a few times on 429/503.
    let res: Response | undefined;
    for (let attempt = 0; ; attempt++) {
      res = await fetch(url, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${this.apiKey}` }, body });
      if ((res.status !== 429 && res.status !== 503) || attempt >= maxRetries()) break;
      const wait = retryDelayMs(res.headers.get("retry-after"), attempt);
      await res.text().catch(() => "");
      await new Promise((r) => setTimeout(r, wait));
    }
    if (!res || !res.ok || !res.body) throw new Error(`${this.provider} error ${res.status}: ${(await res.text()).slice(0, 300)}`);

    let text = "";
    const calls = new Map<number, { id: string; name: string; args: string }>();
    const usage: Usage = { input_tokens: 0, output_tokens: 0 };
    let finish = "";
    const decoder = new TextDecoder();
    let buf = "";
    for await (const chunk of res.body as any as AsyncIterable<Uint8Array>) {
      buf += decoder.decode(chunk, { stream: true });
      let idx;
      while ((idx = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        if (!line.startsWith("data:")) continue;
        const data = line.slice(5).trim();
        if (data === "[DONE]") continue;
        let ev: any;
        try { ev = JSON.parse(data); } catch { continue; }
        if (ev.usage) {
          usage.input_tokens = ev.usage.prompt_tokens ?? usage.input_tokens;
          usage.output_tokens = ev.usage.completion_tokens ?? usage.output_tokens;
        }
        const choice = ev.choices?.[0];
        if (!choice) continue;
        if (choice.finish_reason) finish = choice.finish_reason;
        const d = choice.delta ?? {};
        if (d.content) { text += d.content; req.onText(d.content); }
        for (const tc of d.tool_calls ?? []) {
          const i = tc.index ?? 0;
          const cur = calls.get(i) ?? { id: "", name: "", args: "" };
          if (tc.id) cur.id = tc.id;
          if (tc.function?.name) cur.name += tc.function.name;
          if (tc.function?.arguments) cur.args += tc.function.arguments;
          calls.set(i, cur);
        }
      }
    }
    const tool_calls: ToolCall[] = [...calls.values()].map((c, i) => {
      let args: Record<string, unknown> = {};
      try { args = c.args ? JSON.parse(c.args) : {}; } catch { args = { __invalid_json: c.args }; }
      return { id: c.id || `call_${Date.now()}_${i}`, name: c.name, args };
    });
    return { text, tool_calls, usage, incomplete: finish === "length" || finish === "content_filter" };
  }
}
