/** Generated food art: an emoji on a warm gradient chosen from the dish name, so every card has a picture. */
const EMOJI: [RegExp, string][] = [
  [/thali/i, "🍱"], [/custard/i, "🍮"], [/chikki/i, "🍬"], [/khichdi|upma/i, "🥣"], [/crab/i, "🦀"],
  [/biryani|pulao|rice|bath|pongal/i, "🍛"], [/dosa|uttapam|idli|vada|paniyaram/i, "🥞"], [/pizza/i, "🍕"], [/pasta|spaghetti|alfredo|arrabbiata|carbonara|risotto/i, "🍝"],
  [/noodle|hakka|chow/i, "🍜"], [/momo/i, "🥟"], [/burger/i, "🍔"], [/roll|frankie|wrap|shawarma/i, "🌯"], [/coffee|kaapi/i, "☕"], [/chai|tea/i, "🍵"],
  [/lassi|chaas|shake|mojito|sherbet|water|americano/i, "🥤"], [/salad/i, "🥗"], [/soup|rasam/i, "🍲"], [/paneer|soya|mushroom|aloo|veg\b|gobi|tofu/i, "🍲"], [/chicken|tangdi|tikka|kebab|65/i, "🍗"], [/fish/i, "🐟"],
  [/prawn|shrimp/i, "🍤"], [/egg|anda|omelette/i, "🍳"], [/naan|roti|bread|kulcha|pav|toast|sandwich|bun/i, "🥖"], [/jamun|kulfi|falooda|payasam|kheer|phirni|meetha|tiramisu|brownie|panna|dessert|ice cream|kesari|darsaan|rasmalai/i, "🍨"],
  [/puri|chaat|bhel|samosa|corn|bhaji|dabeli/i, "🥙"], [/paneer|dal|chole|curry|masala|makhani|kadai|gobi|korma|kofta|veg|mutton|keema|haleem|rogan/i, "🍲"],
];
const GRADIENTS = [
  ["#fed7aa", "#fb923c"], ["#fde68a", "#f59e0b"], ["#fecaca", "#f87171"], ["#bbf7d0", "#4ade80"], ["#fbcfe8", "#f472b6"], ["#ddd6fe", "#a78bfa"], ["#bae6fd", "#38bdf8"], ["#fed7aa", "#ef4444"],
];
const hash = (s: string) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
/** Veg dishes never get meat or seafood art, whatever their name says. */
const NONVEG_ART = new Set(["🍗", "🐟", "🍤", "🍳"]);
export const foodEmoji = (name: string, diet?: string) => {
  const e = EMOJI.find(([re]) => re.test(name))?.[1] ?? "🍽️";
  return diet && diet !== "nonveg" && NONVEG_ART.has(e) && !(diet === "egg" && e === "🍳") ? "🍽️" : e;
};
export const foodGradient = (name: string) => {
  const [a, b] = GRADIENTS[hash(name) % GRADIENTS.length];
  return `linear-gradient(135deg, ${a}, ${b})`;
};
export const spiceLabel = (n: number) => ["No spice", "Mild", "Medium", "Hot"][n] ?? "Mild";
