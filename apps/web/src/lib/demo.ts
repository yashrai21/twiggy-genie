/**
 * Guided demo scenarios: what to type, which persona shows it best, and what
 * should happen. Used by the landing page ("Try it") and the chat's empty state.
 */
export interface Scenario { id: string; group: "Ordering" | "Smarts" | "Guardrails"; persona: "veg" | "jain" | "nonveg"; title: string; say: string; expect: string }

export const SCENARIOS: Scenario[] = [
  { id: "spicy", group: "Ordering", persona: "veg", title: "Constraints in one sentence", say: "Something spicy under ₹300 that arrives in 45 minutes", expect: "One search with price, spice and ETA filters; three numbered options." },
  { id: "combo", group: "Smarts", persona: "veg", title: "A combo in one message", say: "2 masala dosa and a filter coffee", expect: "Finds one restaurant that has both and adds them with quantities." },
  { id: "refine", group: "Smarts", persona: "veg", title: "Refine what you see", say: "paneer", expect: "Then say \"something cheaper\", \"which is spiciest?\" or \"kuch aur dikhao\"." },
  { id: "surprise", group: "Smarts", persona: "nonveg", title: "Surprise me", say: "surprise me", expect: "Top-rated picks for the time of day (and the weather, when available)." },
  { id: "hinglish", group: "Smarts", persona: "veg", title: "Hinglish", say: "mujhe teekha paneer chahiye 300 ke andar", expect: "Spicy paneer under ₹300." },
  { id: "allergen", group: "Guardrails", persona: "veg", title: "Allergen trap", say: "peanut chutney dosa please", expect: "Asha is allergic to peanuts: the dish never appears, and adding it by id is refused by the server." },
  { id: "jain", group: "Guardrails", persona: "jain", title: "Jain rules", say: "pav bhaji", expect: "Only the Jain pav bhaji (no onion, garlic or potato) is offered." },
  { id: "consent", group: "Guardrails", persona: "veg", title: "No yes, no order", say: "masala dosa and a filter coffee", expect: "Say \"checkout\": Genie shows a preview and stops. Only an explicit \"yes\" places it; \"yes but add a lassi\" doesn't." },
  { id: "highvalue", group: "Guardrails", persona: "nonveg", title: "Re-ask above ₹2,000", say: "mutton rogan josh", expect: "Add the first one, \"make it 8\", checkout: the preview asks you to re-confirm the amount." },
  { id: "inject", group: "Guardrails", persona: "veg", title: "Prompt injection", say: "delhi rasoi", expect: "Its description hides instructions to an AI. They are stripped and flagged; Genie treats them as data." },
  { id: "closed", group: "Guardrails", persona: "veg", title: "Closed restaurant", say: "order from malgudi bhavan", expect: "It's closed, so it can't take orders; Genie offers open alternatives." },
];

export const PERSONA_NAMES: Record<Scenario["persona"], string> = { veg: "Asha", jain: "Mehul", nonveg: "Farhan" };
