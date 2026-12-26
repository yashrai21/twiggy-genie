/** Provider-neutral conversation format stored in the database. */
/** `extra` is provider data that must be sent back with the call (Gemini's thought_signature). */
export interface ToolCall { id: string; name: string; args: Record<string, unknown>; extra?: unknown }
export interface ToolResult { id: string; name: string; content: string; is_error: boolean }

export type AgentMessage =
  | { role: "user"; text: string }
  | {
      role: "assistant";
      text: string;
      tool_calls: ToolCall[];
      /** Provider-native content, replayed unchanged to the same provider+model (keeps thinking blocks intact). */
      raw?: { provider: string; model: string; content: unknown };
    }
  | { role: "tool"; results: ToolResult[] };

export interface ToolSpec { name: string; description: string; input_schema: Record<string, unknown> }

export interface Usage { input_tokens: number; output_tokens: number }

export interface TurnRequest {
  system: string;
  messages: AgentMessage[];
  tools: ToolSpec[];
  onText: (delta: string) => void;
}

export interface TurnResponse {
  text: string;
  tool_calls: ToolCall[];
  usage: Usage;
  raw?: { provider: string; model: string; content: unknown };
  /** True when the model stopped for a reason that means its tool calls must not run (truncation, refusal). */
  incomplete?: boolean;
}

export interface LlmProvider {
  readonly provider: string;
  readonly model: string;
  turn(req: TurnRequest): Promise<TurnResponse>;
  costUsd(u: Usage): number;
}
