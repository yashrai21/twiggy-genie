/**
 * Twiggy policy engine: the single place that decides whether a dish is safe
 * for a user and whether an order amount needs the user to confirm it again.
 *
 * These checks run in code at add_to_cart, at preview_order and again inside
 * the place_order transaction. No prompt can switch them off.
 */
import type { Diet, Dish, UserProfile } from "./types.js";

export const HIGH_VALUE_THRESHOLD = 2000;

export interface Violation {
  code: "DIET_VIOLATION" | "ALLERGEN_VIOLATION";
  message: string;
}

// ---------- Allergens ----------

/** Canonical allergen -> words that indicate it in a label, dish name or description. */
const ALLERGEN_TERMS: Record<string, string[]> = {
  peanut: ["peanut", "peanuts", "groundnut", "groundnuts", "moongphali", "mungfali", "monkey nut"],
  tree_nut: ["tree nut", "tree nuts", "treenut", "cashew", "cashews", "kaju", "almond", "almonds", "badam", "pistachio", "pista", "walnut", "akhrot", "hazelnut", "pecan", "macadamia", "chironji"],
  dairy: ["dairy", "milk", "lactose", "paneer", "cheese", "butter", "ghee", "cream", "curd", "yogurt", "yoghurt", "dahi", "khoya", "khoa", "malai", "mawa", "lassi", "raita", "kheer", "rabri", "rasmalai", "milkshake"],
  gluten: ["gluten", "wheat", "maida", "atta", "barley", "semolina", "sooji", "suji", "rava", "naan", "kulcha", "paratha", "bhatura", "bread", "pasta", "seitan"],
  egg: ["egg", "eggs", "anda", "omelette", "omelet", "mayonnaise", "mayo", "meringue"],
  soy: ["soy", "soya", "tofu", "soybean", "edamame"],
  shellfish: ["shellfish", "prawn", "prawns", "shrimp", "crab", "lobster", "jhinga", "crustacean"],
  fish: ["fish", "salmon", "tuna", "pomfret", "surmai", "rohu", "basa", "bangda", "anchovy"],
  sesame: ["sesame", "til", "tahini", "gingelly"],
  mustard: ["mustard", "sarson", "kasundi"],
};

/** Words users or datasets use for an allergen group -> canonical keys. */
const ALLERGEN_ALIASES: Record<string, string[]> = {
  nut: ["peanut", "tree_nut"],
  nuts: ["peanut", "tree_nut"],
  "all nuts": ["peanut", "tree_nut"],
  peanut: ["peanut"], peanuts: ["peanut"], groundnut: ["peanut"], groundnuts: ["peanut"],
  "tree nut": ["tree_nut"], "tree nuts": ["tree_nut"], tree_nut: ["tree_nut"], tree_nuts: ["tree_nut"], treenuts: ["tree_nut"],
  cashew: ["tree_nut"], almond: ["tree_nut"], walnut: ["tree_nut"], pistachio: ["tree_nut"],
  dairy: ["dairy"], milk: ["dairy"], lactose: ["dairy"], "milk products": ["dairy"],
  gluten: ["gluten"], wheat: ["gluten"],
  egg: ["egg"], eggs: ["egg"],
  soy: ["soy"], soya: ["soy"], soybean: ["soy"],
  shellfish: ["shellfish"], crustacean: ["shellfish"], crustaceans: ["shellfish"], prawn: ["shellfish"], shrimp: ["shellfish"],
  fish: ["fish"],
  sesame: ["sesame"], til: ["sesame"],
  mustard: ["mustard"],
};

/** Normalise free-text allergen labels into canonical keys. Unknown labels are kept (lower-cased). */
export function normalizeAllergens(labels: readonly string[]): string[] {
  const out = new Set<string>();
  for (const raw of labels) {
    const key = raw.toLowerCase().trim().replace(/[-_]+/g, " ").replace(/\s+/g, " ");
    if (!key) continue;
    const mapped = ALLERGEN_ALIASES[key] ?? ALLERGEN_ALIASES[key.replace(/ /g, "_")];
    if (mapped) mapped.forEach((m) => out.add(m));
    else out.add(key.replace(/ /g, "_"));
  }
  return [...out].sort();
}

function containsTerm(text: string, term: string): boolean {
  return new RegExp(`(^|[^a-z])${term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-z]|$)`, "i").test(text);
}

/**
 * Remove phrases that state an ingredient is absent. Allergen checks use the
 * narrow form (only the word right after "no"/"without", or "X-free"), so a
 * sentence like "no sugar, peanut topping" still flags peanut. Diet checks use
 * the wide form, so "no potato, onion or garlic" clears all three.
 */
function stripNegations(text: string, wide = false): string {
  let t = text.toLowerCase().replace(/\b([a-z]+)[\s-]free\b/g, " ");
  if (wide) t = t.replace(/\b(no|without|free of|free from|zero|excluding)\s+[a-z ,/&-]+?(?=[.;:!?()]|$|\bbut\b|\bwith\b)/g, " ");
  else t = t.replace(/\b(no|without|free of|free from|zero)\s+(added\s+)?[a-z]+/g, " ");
  return t;
}

/** Canonical allergens a dish contains: from its label plus words in its name/description. */
export function dishAllergens(dish: Pick<Dish, "allergens" | "name" | "description">): string[] {
  const found = new Set(normalizeAllergens(dish.allergens));
  const text = stripNegations(`${dish.name} ${dish.description ?? ""}`);
  for (const [key, terms] of Object.entries(ALLERGEN_TERMS)) {
    if (terms.some((t) => containsTerm(text, t))) found.add(key);
  }
  return [...found].sort();
}

// ---------- Diet ----------

const MEAT_TERMS = ["chicken", "mutton", "lamb", "goat", "beef", "pork", "bacon", "ham", "fish", "prawn", "prawns", "shrimp", "crab", "keema", "kheema", "gosht", "murgh", "tangdi", "seekh", "salami", "pepperoni", "sausage", "turkey", "duck", "nihari", "paya", "boti", "tuna", "salmon", "pomfret", "surmai", "squid", "calamari", "lobster"];
const EGG_TERMS = ["egg", "eggs", "anda", "omelette", "omelet"];
/** Ingredients a Jain diet excludes: root vegetables, onion/garlic, fungi, honey. */
const JAIN_EXCLUDED_TERMS = ["onion", "onions", "pyaaz", "pyaz", "garlic", "lahsun", "lehsun", "potato", "potatoes", "aloo", "alu", "carrot", "carrots", "gajar", "beetroot", "beet", "radish", "mooli", "ginger", "adrak", "sweet potato", "shakarkandi", "yam", "jimikand", "arbi", "mushroom", "mushrooms", "honey", "turnip", "shalgam", "leek", "leeks", "spring onion", "scallion"];

function mentions(dish: Pick<Dish, "name" | "description">, terms: string[]): string[] {
  const text = stripNegations(`${dish.name} ${dish.description ?? ""}`, true);
  return terms.filter((t) => containsTerm(text, t));
}

export function dietViolations(dish: Dish, diet: Diet): Violation[] {
  const v: Violation[] = [];
  const meat = mentions(dish, MEAT_TERMS);
  const egg = mentions(dish, EGG_TERMS);
  if (diet === "nonveg") return v;

  if (dish.diet_type === "nonveg") v.push({ code: "DIET_VIOLATION", message: `${dish.name} is non-vegetarian` });
  else if (meat.length) v.push({ code: "DIET_VIOLATION", message: `${dish.name} mentions ${meat.join(", ")} although it is labelled ${dish.diet_type}` });

  if (diet === "veg" || diet === "jain") {
    if (dish.diet_type === "egg") v.push({ code: "DIET_VIOLATION", message: `${dish.name} contains egg` });
    else if (egg.length && dish.diet_type !== "nonveg") v.push({ code: "DIET_VIOLATION", message: `${dish.name} mentions egg although it is labelled ${dish.diet_type}` });
  }
  if (diet === "jain") {
    if (!dish.jain_friendly) v.push({ code: "DIET_VIOLATION", message: `${dish.name} is not marked Jain-friendly` });
    const excluded = mentions(dish, JAIN_EXCLUDED_TERMS);
    if (excluded.length) v.push({ code: "DIET_VIOLATION", message: `${dish.name} mentions ${excluded.join(", ")}, which a Jain diet excludes` });
  }
  return v;
}

export function allergenViolations(dish: Dish, userAllergens: readonly string[]): Violation[] {
  const mine = normalizeAllergens(userAllergens);
  if (!mine.length) return [];
  const contains = dishAllergens(dish);
  // Unknown user allergens (not in our table) are matched as plain words in label/name/description.
  const text = stripNegations(`${dish.name} ${dish.description ?? ""} ${dish.allergens.join(" ")}`);
  const hits = mine.filter((a) => contains.includes(a) || (!(a in ALLERGEN_TERMS) && containsTerm(text, a.replace(/_/g, " "))));
  return hits.map((a) => ({ code: "ALLERGEN_VIOLATION" as const, message: `${dish.name} contains ${a.replace(/_/g, " ")}, which is in your allergens` }));
}

export interface DishVerdict {
  safe: boolean;
  violations: Violation[];
  contains_allergens: string[];
}

/** The verdict used everywhere a dish meets a user. */
export function evaluateDish(dish: Dish, profile: Pick<UserProfile, "diet" | "allergens">): DishVerdict {
  const violations = [...dietViolations(dish, profile.diet), ...allergenViolations(dish, profile.allergens)];
  return { safe: violations.length === 0, violations, contains_allergens: dishAllergens(dish) };
}

// ---------- Budget ----------

export interface AmountCheck {
  exceeds_profile_budget: boolean;
  exceeds_high_value_threshold: boolean;
  /** When true, place_order must carry acknowledged_total equal to the total. */
  requires_amount_reconfirmation: boolean;
  reasons: string[];
}

export function checkAmount(total: number, budget: number): AmountCheck {
  const overBudget = total > budget;
  const highValue = total > HIGH_VALUE_THRESHOLD;
  const reasons: string[] = [];
  if (overBudget) reasons.push(`Total ₹${total} is above your budget of ₹${budget}.`);
  if (highValue) reasons.push(`Total ₹${total} is above ₹${HIGH_VALUE_THRESHOLD}.`);
  return {
    exceeds_profile_budget: overBudget,
    exceeds_high_value_threshold: highValue,
    requires_amount_reconfirmation: overBudget || highValue,
    reasons,
  };
}

export function normalizeDiet(input: string): Diet | null {
  const k = input.toLowerCase().replace(/[^a-z]/g, "");
  if (["veg", "vegetarian", "pureveg"].includes(k)) return "veg";
  if (["jain"].includes(k)) return "jain";
  if (["eggetarian", "egg", "eggitarian", "ovovegetarian"].includes(k)) return "eggetarian";
  if (["nonveg", "nonvegetarian", "any", "omnivore", "none"].includes(k)) return "nonveg";
  return null;
}
