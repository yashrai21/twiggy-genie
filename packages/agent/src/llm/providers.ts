import { AnthropicProvider } from "./anthropic.js";
import { OpenAICompatibleProvider } from "./openai.js";
import type { LlmProvider } from "./types.js";

const DEFAULTS: Record<string, { baseUrl: string; model: string; usageInStream?: boolean }> = {
  groq: { baseUrl: "https://api.groq.com/openai/v1", model: "llama-3.3-70b-versatile" },
  openai: { baseUrl: "https://api.openai.com/v1", model: "gpt-4.1-mini" },
  gemini: { baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", model: "gemini-2.5-flash", usageInStream: false },
  openrouter: { baseUrl: "https://openrouter.ai/api/v1", model: "openai/gpt-4.1-mini" },
};

/**
 * Chooses the LLM from env. Returns null for offline mode (no key or
 * LLM_PROVIDER=offline): Genie then uses its deterministic rule-based planner.
 */
export function providerFromEnv(env = process.env): LlmProvider | null {
  const provider = (env.LLM_PROVIDER || "offline").toLowerCase();
  if (provider === "offline") return null;
  if (provider === "anthropic") {
    const key = env.LLM_API_KEY || env.ANTHROPIC_API_KEY;
    if (!key) return null;
    return new AnthropicProvider(env.LLM_MODEL || "claude-opus-5-5", key);
  }
  const d = DEFAULTS[provider] ?? { baseUrl: env.LLM_BASE_URL ?? "", model: env.LLM_MODEL ?? "" };
  const key = env.LLM_API_KEY;
  if (!key || !(env.LLM_BASE_URL || d.baseUrl)) return null;
  return new OpenAICompatibleProvider(provider, env.LLM_MODEL || d.model, env.LLM_BASE_URL || d.baseUrl, key, { usageInStream: d.usageInStream });
}
