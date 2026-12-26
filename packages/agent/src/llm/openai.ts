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

/**
 * When a provider retires the configured model (HTTP 404, as Google did with gemini-2.5-flash),
 * pick its replacement from the provider's own model list: the newest stable model of the same
 * family ("flash", "mini", ...), skipping image, audio, embedding and lite variants.
 */
export function pickReplacementModel(retired: string, ids: string[]): string | null {
  const family = ["flash", "mini", "versatile", "pro"].find((f) => retired.includes(f));
  const vendor = retired.split(/[-/]/)[0];
  const version = (id: string) => (id.match(/(\d+(?:\.\d+)?)/)?.[1] ? Number(id.match(/(\d+(?:\.\d+)?)/)![1]) : 0);
  const ok = ids
    .map((id) => id.replace(/^models\//, ""))
    .filter((id) => id !== retired && id.startsWith(vendor) && (!family || id.includes(family)))
    .filter((id) => !/(image|tts|audio|live|embed|lite|vision|thinking|exp|8b|guard|whisper)/.test(id));
  if (!ok.length) return null;
  const stable = ok.filter((id) => !/preview/.test(id));
  const pool = stable.length ? stable : ok;
  return pool.sort((a, b) => version(b) - version(a) || a.length - b.length)[0];
}

/**
 * Google's documented placeholder for function calls that have no signature (calls saved
 * before signatures existed, or from another model), so older history still replays.
 */
const GEMINI_UNSIGNED = { google: { thought_signature: "skip_thought_signature_validator" } };

/** Another model to try while `current` is overloaded (503): same vendor, stable, text models, newest first; "lite" allowed. */
export function pickBusyAlternative(current: string, ids: string[]): string | null {
  const vendor = current.split(/[-/]/)[0];
  const version = (id: string) => Number(id.match(/(\d+(?:\.\d+)?)/)?.[1] ?? 0);
  const ok = ids.map((id) => id.replace(/^models\//, ""))
    .filter((id) => id !== current && id.startsWith(vendor) && /flash|mini|versatile|instant/.test(id))
    .filter((id) => !/(image|tts|audio|live|embed|vision|thinking|exp|8b|guard|whisper|preview)/.test(id));
  return ok.sort((a, b) => version(b) - version(a) || Number(/lite/.test(a)) - Number(/lite/.test(b)))[0] ?? null;
}

export class OpenAICompatibleProvider implements LlmProvider {
  private replaced = false;
  private modelIds: Promise<string[]> | null = null;
  constructor(
    readonly provider: string,
    public model: string,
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
          ...(m.tool_calls.length ? { tool_calls: m.tool_calls.map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: JSON.stringify(c.args) }, ...(c.extra ? { extra_content: c.extra } : this.provider === "gemini" ? { extra_content: GEMINI_UNSIGNED } : {}) })) } : {}),
        });
      } else for (const r of m.results) out.push({ role: "tool", tool_call_id: r.id, content: r.content });
    }
    return out;
  }

  /** The provider's model ids, fetched once. */
  private listModels(): Promise<string[]> {
    this.modelIds ??= fetch(`${this.baseUrl.replace(/\/$/, "")}/models`, { headers: { authorization: `Bearer ${this.apiKey}` } })
      .then(async (r) => (r.ok ? (((await r.json()) as any)?.data?.map((m: any) => String(m.id)) ?? []) : []))
      .catch(() => []);
    return this.modelIds;
  }

  /** Switches to the replacement for a retired model. */
  private async replaceRetiredModel(): Promise<boolean> {
    if (this.replaced) return false;
    this.replaced = true;
    try {
      const ids = await this.listModels();
      const next = pickReplacementModel(this.model, ids);
      if (!next) return false;
      console.warn(`[llm] ${this.provider} model ${this.model} is not available; switching to ${next}`);
      this.model = next;
      return true;
    } catch { return false; }
  }

  async turn(req: TurnRequest): Promise<TurnResponse> {
    try { return await this.turnOnce(req, this.model); }
    catch (e) {
      const status = (e as any)?.status;
      if (status === 404 && (await this.replaceRetiredModel())) return this.turnOnce(req, this.model);
      // Overloaded (503 after retries): try once with another current model before giving up.
      if (status === 503) {
        const alt = pickBusyAlternative(this.model, await this.listModels());
        if (alt) { console.warn(`[llm] ${this.model} overloaded; this request uses ${alt}`); return this.turnOnce(req, alt, 0); }
      }
      throw e;
    }
  }

  private async turnOnce(req: TurnRequest, model: string, retries = maxRetries()): Promise<TurnResponse> {
    const url = `${this.baseUrl.replace(/\/$/, "")}/chat/completions`;
    const body = JSON.stringify({
      model,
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
      if ((res.status !== 429 && res.status !== 503) || attempt >= retries) break;
      // A used-up daily quota won't come back in seconds: fail now so Genie answers offline at once.
      const errText = await res.clone().text().catch(() => "");
      if (res.status === 429 && /PerDay|per day|daily/i.test(errText)) break;
      const wait = retryDelayMs(res.headers.get("retry-after"), attempt);
      await res.text().catch(() => "");
      await new Promise((r) => setTimeout(r, wait));
    }
    if (!res || !res.ok || !res.body) {
      const err: any = new Error(`${this.provider} error ${res.status}: ${(await res.text()).slice(0, 300)}`);
      err.status = res.status;
      throw err;
    }

    let text = "";
    const calls = new Map<number, { id: string; name: string; args: string; extra?: unknown }>();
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
          // Gemini 3 thinking models sign each function call; the signature must come back on the next request.
          if (tc.extra_content) cur.extra = tc.extra_content;
          calls.set(i, cur);
        }
      }
    }
    const tool_calls: ToolCall[] = [...calls.values()].map((c, i) => {
      let args: Record<string, unknown> = {};
      try { args = c.args ? JSON.parse(c.args) : {}; } catch { args = { __invalid_json: c.args }; }
      return { id: c.id || `call_${Date.now()}_${i}`, name: c.name, args, ...(c.extra ? { extra: c.extra } : {}) };
    });
    return { text, tool_calls, usage, incomplete: finish === "length" || finish === "content_filter" };
  }
}
