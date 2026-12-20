/**
 * USD per 1M tokens [input, output], used only for the cost estimate in evals
 * and chat metrics. Override with LLM_COST_IN / LLM_COST_OUT for other models.
 */
const PRICES: Record<string, [number, number]> = {
  "claude-opus-5-5": [4, 20],
  "claude-sonnet-5-5": [2, 10],
  "claude-haiku-5-5": [0.1, 0.5],
  "gpt-4.1-mini": [0.4, 1.6],
  "gpt-4.1": [2, 8],
  "gemini-2.5-flash": [0.3, 2.5],
  "llama-3.3-70b-versatile": [0.59, 0.79],
};

export function pricePerMTok(model: string): [number, number] {
  const envIn = process.env.LLM_COST_IN;
  const envOut = process.env.LLM_COST_OUT;
  if (envIn && envOut) return [Number(envIn), Number(envOut)];
  return PRICES[model] ?? PRICES[model.split("/").pop() ?? ""] ?? [0, 0];
}

export function costUsd(model: string, input: number, output: number): number {
  const [i, o] = pricePerMTok(model);
  return (input * i + output * o) / 1_000_000;
}
