import { AnthropicProvider } from "./anthropic.js";
import { OpenAICompatibleProvider } from "./openai.js";
import type { LlmProvider, TurnRequest, TurnResponse, Usage } from "./types.js";

const DEFAULTS: Record<string, { baseUrl: string; model: string; usageInStream?: boolean }> = {
  groq: { baseUrl: "https://api.groq.com/openai/v1", model: "llama-3.3-70b-versatile" },
  openai: { baseUrl: "https://api.openai.com/v1", model: "gpt-4.1-mini" },
  gemini: { baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", model: "gemini-2.5-flash", usageInStream: false },
  openrouter: { baseUrl: "https://openrouter.ai/api/v1", model: "openai/gpt-4.1-mini" },
};

/** One provider from env vars with the given prefix ("LLM_" or "LLM_BACKUP_"). */
function oneFromEnv(env: NodeJS.ProcessEnv, prefix: string): LlmProvider | null {
  const provider = (env[`${prefix}PROVIDER`] || (prefix === "LLM_" ? "offline" : "")).toLowerCase();
  if (!provider || provider === "offline") return null;
  const model = env[`${prefix}MODEL`];
  if (provider === "anthropic") {
    const key = env[`${prefix}API_KEY`] || (prefix === "LLM_" ? env.ANTHROPIC_API_KEY : undefined);
    if (!key) return null;
    return new AnthropicProvider(model || "claude-opus-5-5", key);
  }
  const baseUrl = env[`${prefix}BASE_URL`];
  const d = DEFAULTS[provider] ?? { baseUrl: baseUrl ?? "", model: model ?? "" };
  const key = env[`${prefix}API_KEY`];
  if (!key || !(baseUrl || d.baseUrl)) return null;
  return new OpenAICompatibleProvider(provider, model || d.model, baseUrl || d.baseUrl, key, { usageInStream: d.usageInStream });
}

/**
 * The main LLM, and optionally a backup from another provider (LLM_BACKUP_PROVIDER, LLM_BACKUP_API_KEY,
 * LLM_BACKUP_MODEL). When one fails (quota used up, overloaded, down), the turn goes to the other, and
 * the failed one is skipped for a couple of minutes. Only when both fail does Genie answer offline.
 */
export class BackupLlmProvider implements LlmProvider {
  private skipUntil: number[];
  private active = 0;
  constructor(readonly providers: LlmProvider[], private skipMs = 120_000) { this.skipUntil = providers.map(() => 0); }
  get provider() { return this.providers[this.active].provider; }
  get model() { return this.providers[this.active].model; }
  costUsd(u: Usage) { return this.providers[this.active].costUsd(u); }
  async turn(req: TurnRequest): Promise<TurnResponse> {
    const now = Date.now();
    const order = this.providers.map((_, i) => i).sort((a, b) => Number(this.skipUntil[a] > now) - Number(this.skipUntil[b] > now) || a - b);
    let last: unknown;
    for (const i of order) {
      try {
        const r = await this.providers[i].turn(req);
        this.active = i;
        return r;
      } catch (e) {
        last = e;
        this.skipUntil[i] = Date.now() + this.skipMs;
        if (order.length > 1) console.warn(`[llm] ${this.providers[i].provider} failed; trying the backup: ${String((e as Error)?.message ?? e).slice(0, 120)}`);
      }
    }
    throw last;
  }
}

/**
 * Chooses the LLM from env. Returns null for offline mode (no key or
 * LLM_PROVIDER=offline): Genie then uses its deterministic rule-based planner.
 */
export function providerFromEnv(env = process.env): LlmProvider | null {
  const main = oneFromEnv(env, "LLM_");
  const backup = oneFromEnv(env, "LLM_BACKUP_");
  const list = [main, backup].filter((p): p is LlmProvider => p != null);
  if (!list.length) return null;
  return list.length === 1 ? list[0] : new BackupLlmProvider(list);
}
