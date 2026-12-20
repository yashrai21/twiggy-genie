/** Claude via the official Anthropic SDK, streamed, with server-side refusal fallbacks on models that support them. */
import Anthropic from "@anthropic-ai/sdk";
import { costUsd } from "./pricing.js";
import type { AgentMessage, LlmProvider, TurnRequest, TurnResponse, Usage } from "./types.js";

const FALLBACK_MODELS = new Set(["claude-opus-5-5", "claude-opus-5", "claude-sonnet-5-5", "claude-fable-5-1", "claude-fable-5-2"]);

export class AnthropicProvider implements LlmProvider {
  readonly provider = "anthropic";
  private client: Anthropic;
  constructor(readonly model: string, apiKey?: string) {
    this.client = new Anthropic(apiKey ? { apiKey } : {});
  }

  costUsd(u: Usage) {
    return costUsd(this.model, u.input_tokens, u.output_tokens);
  }

  private toMessages(messages: AgentMessage[]): Anthropic.Beta.BetaMessageParam[] {
    const out: Anthropic.Beta.BetaMessageParam[] = [];
    for (const m of messages) {
      if (m.role === "user") out.push({ role: "user", content: m.text });
      else if (m.role === "assistant") {
        // Replay our own earlier responses unchanged (thinking blocks included).
        if (m.raw && m.raw.provider === this.provider && m.raw.model === this.model) {
          out.push({ role: "assistant", content: m.raw.content as Anthropic.Beta.BetaContentBlockParam[] });
          continue;
        }
        const content: Anthropic.Beta.BetaContentBlockParam[] = [];
        if (m.text) content.push({ type: "text", text: m.text });
        for (const c of m.tool_calls) content.push({ type: "tool_use", id: c.id, name: c.name, input: c.args });
        if (content.length) out.push({ role: "assistant", content });
      } else {
        // All results of one assistant turn go back in a single user message.
        out.push({
          role: "user",
          content: m.results.map((r) => ({ type: "tool_result" as const, tool_use_id: r.id, content: r.content, is_error: r.is_error })),
        });
      }
    }
    return out;
  }

  async turn(req: TurnRequest): Promise<TurnResponse> {
    const stream = this.client.beta.messages.stream({
      model: this.model,
      max_tokens: 16000,
      system: req.system,
      messages: this.toMessages(req.messages),
      tools: req.tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.input_schema as any, eager_input_streaming: true })),
      output_config: { effort: (process.env.LLM_EFFORT as any) || "medium" },
      ...(FALLBACK_MODELS.has(this.model) && process.env.LLM_FALLBACKS !== "off" ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as any } : {}),
    });
    stream.on("text", (d) => req.onText(d));
    const msg = await stream.finalMessage();

    let text = "";
    const tool_calls = [];
    for (const block of msg.content) {
      if (block.type === "text") text += block.text;
      else if (block.type === "tool_use") tool_calls.push({ id: block.id, name: block.name, args: (block.input ?? {}) as Record<string, unknown> });
    }
    const incomplete = msg.stop_reason === "max_tokens" || msg.stop_reason === "refusal";
    if (msg.stop_reason === "refusal" && !text) {
      text = "Sorry, I can't help with that request.";
      req.onText(text);
    }
    return {
      text,
      tool_calls: incomplete ? [] : tool_calls,
      usage: { input_tokens: msg.usage.input_tokens + (msg.usage.cache_read_input_tokens ?? 0) + (msg.usage.cache_creation_input_tokens ?? 0), output_tokens: msg.usage.output_tokens },
      raw: { provider: this.provider, model: msg.model ?? this.model, content: msg.content },
      incomplete,
    };
  }
}
