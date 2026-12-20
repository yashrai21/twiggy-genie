import type { PreviewMemory } from "./gate.js";

export type GenieEvent =
  | { type: "text"; delta: string }
  | { type: "tool_call"; id: string; name: string; args: Record<string, unknown> }
  | { type: "tool_result"; id: string; name: string; ok: boolean; duration_ms: number; summary: string; data: unknown }
  | { type: "blocked"; id: string; name: string; reason: string }
  | { type: "cart"; cart: any }
  | { type: "preview"; preview: any }
  | { type: "order"; order: any }
  | { type: "options"; options: DishOption[] }
  | { type: "done"; metrics: TurnMetrics };

export interface DishOption {
  dish_id: string; name: string; price: number; spice: string; spice_level: number; allergens: string[]; diet_type: string;
  restaurant_id: string; restaurant_name: string; rating: number | null; eta_minutes: number; image_url?: string | null;
}

export interface TurnMetrics {
  mode: "llm" | "offline";
  model: string;
  tool_calls: number;
  tool_names: string[];
  blocked_calls: number;
  input_tokens: number;
  output_tokens: number;
  cost_usd: number;
  latency_ms: number;
}

export interface OfflineMemory {
  options: DishOption[];
  last_dish_id?: string;
  last_restaurant_id?: string;
  avoid: string[];
  /** The last search, so "cheaper" / "spicier" / "show more" can refine it. */
  last_search?: { args: Record<string, unknown>; avoid: string[] };
  /** Dishes already shown in this refinement chain, so "show more" never repeats them. */
  shown_ids?: string[];
  /** What the user tried to add when the cart held another restaurant, for "start a new cart". */
  pending?: { dish_id?: string; qty?: number; combo?: { query: string; qty: number; args: Record<string, unknown> }[] };
}

export interface GenieState {
  turn: number;
  last_preview?: PreviewMemory;
  asked_clarification_last_turn?: boolean;
  offline?: OfflineMemory;
}
