/**
 * Offline planner: a deterministic, rule-based stand-in for the LLM, used when
 * no API key is configured. It understands a fixed set of ordering phrases
 * (English and some Hinglish), keeps short-term memory of the options it
 * showed, and drives the SAME MCP tools through the same ToolRunner and gate.
 * Beyond single searches it handles combos ("dosa and a coffee"), refinements
 * ("cheaper", "show more"), comparisons over the options shown, "like my usual
 * but cheaper" and time-of-day picks. It is still a fixed grammar, far narrower
 * than an LLM, and is labelled "offline mode" in the UI.
 */
import type { DishOption, GenieState, OfflineMemory } from "./events.js";
import { isExplicitYes } from "./gate.js";
import type { ToolRunner, TurnInput } from "./genie.js";
import type { AgentMessage } from "./llm/types.js";
import { mealPeriod } from "./prompt.js";

const NUM: Record<string, number> = { one: 1, a: 1, an: 1, ek: 1, two: 2, do: 2, double: 2, three: 3, teen: 3, four: 4, char: 4, five: 5, paanch: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const ORD: Record<string, number> = { first: 1, "1st": 1, second: 2, "2nd": 2, third: 3, "3rd": 3, fourth: 4, "4th": 4, fifth: 5, "5th": 5, last: -1 };

const FILLER = new Set(("i im i'm me my want wanna would like to get order some something anything food please can you could give show find me for with and or under below less than within upto up max rs inr rupees rupee in on of a an the that which arrives arrive arriving deliver delivered delivery minutes minute mins min spicy spice hot fiery teekha tikha mild not less non no veg vegetarian nonveg jain eggetarian allergic allergy quick fast jaldi cheap budget hungry kuch khana mangwa do chahiye dikhao bhai yaar something's dish dishes meal good best nice tasty top rated highly options option suggest recommend what's whats is are there any lunch dinner breakfast snack snacks tonight today now mujhe hume humein hai hain ka ki ke ko wala wali wale dena de lao bhejo bhej mangao khilao accha acha zara thoda ek also too as well add take ll have cheaper sasta saste sasti spicier milder faster quicker sooner closer more aur else other others different these none expensive costly pricey slow better higher rated zyada kam extra hotter lower price so surprise decide choose pick eat should batao aap tum khaun khau khana kya andar neeche tak rupaye am from they their them whatever recommends recommendation office team party people persons person guys everyone us family friends colleagues light heavy free it make friendly safe okay ok suitable rainy day weather").split(" "));

export function parseSearch(text: string) {
  const t = text.toLowerCase();
  const args: Record<string, unknown> = {};
  const price = t.match(/(?:under|below|less than|within|upto|up to|max|budget(?: of)?|<)\s*(?:₹|rs\.?|inr)?\s*(\d{2,5})/) ?? t.match(/₹\s*(\d{2,5})/) ?? t.match(/(\d{2,5})\s*(?:rs|rupees|inr)\b/) ?? t.match(/(\d{2,5})\s*(?:rs\s*|rupaye\s*)?(?:ke andar|ke neeche|tak|se kam)\b/);
  if (price) args.max_price = Number(price[1]);
  if (/\b(not|less|non|no|kam)\s+(spicy|teekha|tikha|hot)|\bmild\b/.test(t)) args.max_spice_level = 1;
  else if (/\b(spicy|teekha|tikha|fiery|hot)\b/.test(t)) args.min_spice_level = 2;
  const eta = t.match(/(?:in|within|under)\s*(\d{1,3})\s*(?:minutes|mins|min)\b/);
  if (eta) args.max_eta_minutes = Number(eta[1]);
  // "quick" is a preference (fastest first), not a hard cutoff; "in 30 minutes" is a hard limit.
  else if (/\b(quick|fast|jaldi|asap)\b/.test(t)) args.sort_by = "eta";
  if (/\bjain\b/.test(t)) args.diet = "jain";
  else if (/\b(veg|vegetarian)\b/.test(t) && !/\bnon[- ]?veg\b/.test(t)) args.diet = "veg";
  // A cuisine named in full ("north indian lunch") is a filter, not words to find in dish names.
  const cz = t.match(/\b(north indian|south indian|street food|chinese|seafood|desserts?)\b/);
  if (cz) args.cuisine = cz[1].replace(/s$/, "");
  if (/\b(top|best|highly)[- ]rated\b/.test(t)) { args.min_rating = 4; args.sort_by = "rating"; }
  const avoid = [...t.matchAll(/\b(?:no|without|allergic to|avoid)\s+([a-z]+)/g)].map((m) => m[1].replace(/s$/, "")).filter((w) => !["spicy", "spice", "onion", "garlic"].includes(w));
  // "gluten free", "dairy-free", "nut free" -> avoid it.
  for (const m of t.matchAll(/\b([a-z]+)[- ]free\b/g)) if (!["sugar", "oil", "stress", "hassle", "fat"].includes(m[1])) avoid.push(m[1].replace(/s$/, ""));
  const cleaned = t
    .replace(/\b[a-z]+[- ]free\b/g, " ")
    .replace(/\b(north indian|south indian|street food|chinese|seafood|desserts?)\b/g, " ")
    .replace(/(?:under|below|less than|within|upto|up to|max|budget(?: of)?|<)\s*(?:₹|rs\.?|inr)?\s*\d+/g, " ")
    .replace(/(?:in|within|under)\s*\d+\s*(?:minutes|mins|min)\b/g, " ")
    .replace(/\b(?:no|without|allergic to|avoid)\s+[a-z]+/g, " ")
    .replace(/[₹\d]+/g, " ");
  // Plurals match the singular dish name ("biryanis" -> "biryani", "momos" -> "momo"); "fries", "noodles"-style -ies/-ss words stay.
  const words = cleaned.split(/[^a-z']+/).filter((w) => w.length > 1 && !FILLER.has(w) && !NUM[w]).map((w) => (w.length > 4 && w.endsWith("s") && !/(ss|ies)$/.test(w) ? w.slice(0, -1) : w));
  if (words.length) args.query = words.join(" ");
  // How many: "order 10 paneer biryanis", "biryani for two", "for 3 people". Prices and minutes are removed first.
  const noNums = t.replace(/(?:under|below|less than|within|upto|up to|max|budget(?: of)?|<)\s*(?:₹|rs\.?|inr)?\s*\d+/g, " ").replace(/(?:in|within|under)\s*\d+\s*(?:minutes|mins|min)\b/g, " ").replace(/₹\s*\d+|\d+\s*(?:rs|rupees|inr)\b/g, " ");
  const qm = noNums.match(/\bfor\s+(\d{1,2}|two|three|four|five|six|seven|eight|nine|ten)(?:\s+(?:people|persons|of us|guys))?\b/) ?? noNums.match(/^(?:please\s+)?(?:order|get|send|i want|get me|i'?d like)?\s*(\d{1,2}|two|three|four|five|six|seven|eight|nine|ten)\s+[a-z]{3,}/);
  const qn = qm ? (/^\d+$/.test(qm[1]) ? Number(qm[1]) : NUM[qm[1]]) : undefined;
  const qty = qn && qn > 1 && qn <= 20 ? qn : undefined;
  // "Under ₹300" on a request is read as the whole bill (item + delivery + fees), as the challenge's intents grade it.
  const maxTotal = typeof args.max_price === "number" ? args.max_price : undefined;
  return { args, avoid, qty, maxTotal };
}

const fmtDish = (o: DishOption, i: number) =>
  `${i + 1}. **${o.name}** · ₹${o.price}${o.estimated_total != null ? ` (≈₹${o.estimated_total} delivered)` : ""} · ${o.spice}${o.diet_type === "veg" ? " · veg" : o.diet_type === "egg" ? " · egg" : ""} · ${o.restaurant_name} (${o.rating ?? "–"}★, ~${o.eta_minutes} min)`;

function fmtCart(c: any): string {
  if (!c || !c.items?.length) return "Your cart is empty.";
  const lines = c.items.map((i: any) => `- ${i.quantity}× ${i.name} · ₹${i.line_total}`).join("\n");
  return `🛒 **${c.restaurant?.name}**\n${lines}\nSubtotal ₹${c.subtotal} + delivery ₹${c.delivery_fee} + fees/taxes ₹${c.platform_fee + c.taxes} = **₹${c.total}**${c.eta_minutes ? ` · ETA ~${c.eta_minutes} min` : ""}`;
}

/** The cart's budget flags in words for the customer (the server's warnings are worded for an AI client). */
function budgetNote(c: any): string | undefined {
  const b = c?.budget;
  if (!b) return undefined;
  const notes = [];
  if (b.exceeds_profile_budget) notes.push(`₹${c.total} is above your budget of ₹${b.profile_budget}`);
  if (b.exceeds_high_value_threshold) notes.push("as it's over ₹2,000, I'll ask you to confirm the amount before ordering");
  return notes.length ? `⚠️ Heads up: ${notes.join("; ")}.` : undefined;
}

/**
 * "deliver to 5th Block, Koramangala", "send it to my office at 22 MG Road", "change my address to …",
 * "Indiranagar 100 Feet Road pe bhej do". Returns the address in the user's own words, "home" for
 * their profile address, or undefined.
 */
export function deliveryAddressIn(text: string): string | undefined {
  const t = text.trim();
  const m = t.match(/\b(?:deliver|send|bring|ship)\s+(?:it|this|that|them|the order|my order|the food|everything)?\s*(?:to|at)\s+(.+)$/i)
    ?? t.match(/\b(?:change|set|update|use)\s+(?:my|the)?\s*(?:delivery\s+)?address\s*(?:to|as|:)\s*(.+)$/i)
    ?? t.match(/\b(?:my\s+)?(?:delivery\s+)?address\s*(?:is|:)\s*(.+)$/i)
    ?? t.match(/^(.+?)\s+(?:pe|par|par hi)\s+(?:bhej|bhejo|bhej do|deliver kar|deliver karo|deliver kar do|mangwa)\b/i);
  if (!m) return undefined;
  const addr = m[1].replace(/\s*\b(please|pls|instead|thanks|thank you|and checkout|then checkout|and place (the )?order)\b.*$/i, "").replace(/[.!?,;\s]+$/, "").trim();
  if (/^(my\s+)?(home|house|place|profile address|usual address|saved address|ghar)$/i.test(addr)) return "home";
  return addr.length >= 5 && addr.length <= 200 ? addr : undefined;
}

function quantityIn(text: string): number | undefined {
  // "the first one" / "that one" name an option, not a quantity.
  const t = text.toLowerCase().replace(/\b(first|second|third|fourth|fifth|last|that|this|1st|2nd|3rd)\s+one\b/g, " ");
  const explicit = t.match(/\b(?:make it|make that|change (?:it )?to|set (?:it )?to)\s+(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|ek|do|teen)\b/);
  const m = explicit ?? t.match(/\b(\d{1,2})\s*(?:x|×|plates?|portions?|of|nos?|pieces?)?\b/) ?? t.match(/\b(one|two|three|four|five|six|seven|eight|nine|ten|ek|do|teen|double)\b/);
  if (!m) return undefined;
  const n = /^\d+$/.test(m[1]) ? Number(m[1]) : NUM[m[1]];
  return n && n > 0 && n <= 20 ? n : undefined;
}

/** "order from Spice House 7, whatever they recommend" -> "Spice House 7". */
export function restaurantNameIn(text: string): string | undefined {
  const m = text.match(/\b(?:order|food|something|anything|get me|eat)\s+from\s+([A-Za-z0-9][A-Za-z0-9 '&.-]{2,40}?)(?=\s*(?:,|\.|!|\?|$|\s+(?:whatever|and|please|for|today|tonight|now)\b))/i);
  return m ? m[1].trim() : undefined;
}

function ordinalIn(text: string): number | undefined {
  const t = text.toLowerCase();
  for (const [w, n] of Object.entries(ORD)) if (new RegExp(`\\b${w}\\b`).test(t)) return n;
  const m = t.match(/(?:#|number|no\.?|option)\s*(\d)/);
  return m ? Number(m[1]) : undefined;
}

const SPLIT = /\s*(?:,|&|\+|\band\b|\baur\b|\bplus\b|\balong with\b|\bwith a\b|\bwith an\b|\bsath mein\b)\s*/;
const LEAD = /^(?:please\s+)?(?:add|i'?ll take|i'?ll have|i want|i'?d like|get me|give me|order|send|mujhe|also)\b\s*/;

export interface ComboPart { query: string; qty: number; args: Record<string, unknown> }

/**
 * Splits "2 masala dosa and a filter coffee" into dish parts. Returns [] unless at
 * least two parts name a dish, so "spicy and cheap", "hot and sour soup" or
 * "add the first one, make it two" stay single requests.
 */
export function comboParts(text: string): ComboPart[] {
  const t = text.toLowerCase().trim();
  if (/\b(make it|make that|first|second|third|last|that one|this one)\b/.test(t)) return [];
  const raw = t.split(SPLIT).map((x) => x.replace(LEAD, "").trim()).filter(Boolean);
  if (raw.length < 2 || raw.length > 4) return [];
  const parts = raw.map((r) => {
    const { args } = parseSearch(r);
    const query = typeof args.query === "string" ? args.query.replace(/\b(one|two|three|four|five|ek|do|teen|plates?|portions?|cups?|glass(es)?|x)\b/g, " ").replace(/\s+/g, " ").trim() : "";
    return { query, qty: quantityIn(r) ?? 1, args: { ...args, ...(query ? { query } : {}) } };
  });
  const dishes = parts.filter((p) => p.query.length > 2);
  if (dishes.length < 2) return [];
  // Constraints written in a part without a dish ("..., under 400") apply to every dish.
  const shared = Object.assign({}, ...parts.filter((p) => !p.query).map((p) => p.args));
  return dishes.map((p) => ({ ...p, args: { ...shared, ...p.args } }));
}

export type Refinement = "cheaper" | "spicier" | "milder" | "faster" | "better" | "more";

/** A follow-up that refines the options just shown, e.g. "something cheaper", "kuch aur dikhao". */
export function refinementIn(text: string): Refinement | undefined {
  const t = text.toLowerCase();
  if (/\b(cheaper|less expensive|sasta|saste|sasti|lower price|too (expensive|costly|pricey))\b/.test(t)) return "cheaper";
  if (/\b(spicier|more spicy|zyada teekha|extra spicy|hotter)\b/.test(t)) return "spicier";
  if (/\b(milder|less spicy|kam teekha|not so spicy|too spicy)\b/.test(t)) return "milder";
  if (/\b(faster|quicker|sooner|too slow|jaldi wala|closer)\b/.test(t)) return "faster";
  if (/\b(better rated|higher rated|best one|better ones?)\b/.test(t)) return "better";
  if (/\b(show more|more options|other options|something else|anything else|kuch aur|aur dikhao|aur options|different ones?|others|none of these|not these)\b/.test(t)) return "more";
  return undefined;
}

const SPICE_WORDS = ["no", "mild", "medium", "hot"];

/** Answers "which is cheapest / spiciest / fastest / best rated" from the options already shown. */
export function compareOptions(text: string, opts: DishOption[]): string | undefined {
  const t = text.toLowerCase();
  if (!opts.length || !/\b(which|what'?s the|kaunsa|konsa|compare)\b/.test(t)) return undefined;
  const label = (o: DishOption) => `option ${opts.indexOf(o) + 1}, **${o.name}** from ${o.restaurant_name}`;
  const pick = (score: (o: DishOption) => number) => [...opts].sort((a, b) => score(a) - score(b))[0];
  if (/\b(cheap|cheapest|cheaper|sasta|lowest price|least expensive)\b/.test(t)) { const o = pick((o) => o.price); return `The cheapest is ${label(o)} at ₹${o.price}.`; }
  if (/\b(expensive|costliest|priciest)\b/.test(t)) { const o = pick((o) => -o.price); return `The priciest is ${label(o)} at ₹${o.price}.`; }
  if (/\b(spiciest|spicier|most spicy|hottest|teekha)\b/.test(t)) { const o = pick((o) => -(o.spice_level ?? 0)); return `The spiciest is ${label(o)} (${o.spice}).`; }
  if (/\b(mildest|milder|least spicy|less spicy)\b/.test(t)) { const o = pick((o) => o.spice_level ?? 0); return `The mildest is ${label(o)} (${o.spice}).`; }
  if (/\b(fastest|quickest|faster|quicker|soonest|jaldi)\b/.test(t)) { const o = pick((o) => o.eta_minutes ?? 99); return `The fastest is ${label(o)}, about ${o.eta_minutes} min.`; }
  if (/\b(best|top|highest|rated|better)\b/.test(t)) { const o = pick((o) => -(o.rating ?? 0)); return `The best rated is ${label(o)} at ${o.rating ?? "–"}★.`; }
  if (/\bcompare\b/.test(t)) return opts.map((o, i) => `${i + 1}. ${o.name}: ₹${o.price}, ${o.spice}, ${o.rating ?? "–"}★, ~${o.eta_minutes} min`).join("\n");
  return undefined;
}

/** Turns "cheaper" etc. into concrete filters relative to the options just shown. */
export function applyRefinement(args: Record<string, unknown>, ref: Refinement, shown: Pick<DishOption, "price" | "spice_level" | "eta_minutes" | "rating">[]) {
  if (!shown.length) return args;
  const prices = shown.map((o) => o.price);
  if (ref === "cheaper") { args.max_price = Math.max(50, Math.min(...prices) - 1); args.sort_by = "price"; }
  if (ref === "spicier") { args.min_spice_level = Math.min(3, Math.max(...shown.map((o) => o.spice_level ?? 0)) + 1); delete args.max_spice_level; }
  if (ref === "milder") { args.max_spice_level = Math.max(0, Math.min(...shown.map((o) => o.spice_level ?? 0)) - 1); delete args.min_spice_level; }
  if (ref === "faster") { args.max_eta_minutes = Math.max(15, Math.min(...shown.map((o) => o.eta_minutes ?? 60)) - 1); args.sort_by = "eta"; }
  if (ref === "better") { args.min_rating = 4.2; args.sort_by = "rating"; }
  return args;
}

export async function runOfflineTurn(input: TurnInput & { state: GenieState; runner: ToolRunner }): Promise<{ messages: AgentMessage[]; state: GenieState; text: string }> {
  const { runner, state, emit } = input;
  const mem: OfflineMemory = state.offline ?? { options: [], avoid: [] };
  state.offline = mem;
  const text = input.userText.trim();
  const t = text.toLowerCase();
  let reply = "";
  const say = (s: string) => { reply += (reply ? "\n\n" : "") + s; };
  let callN = 0;
  const call = (name: string, args: Record<string, unknown> = {}) => runner.run({ id: `off_${state.turn}_${++callN}`, name, args });

  /** Preview the cart for the user, to the address they asked for if any; the order waits for their yes. */
  const previewOrder = async () => {
    const r = await call("preview_order", mem.delivery_address ? { delivery_address: mem.delivery_address } : {});
    if (!r.ok) {
      say(`I can't prepare the order yet: ${String(r.data?.error?.message ?? "").replace(/^Cannot preview this order: /, "").replace(/ Add dishes with add_to_cart first\./, " Add a dish first.").replace(/\.?$/, ".")}`);
      if (r.data?.error?.code === "RESTAURANT_NOT_DELIVERABLE" && mem.delivery_address) say('Try another address, say "deliver to my home" for your saved one, or pick dishes from a restaurant closer to it.');
      return;
    }
    const p = r.data;
    const items = p.items.map((i: any) => `- ${i.quantity}× ${i.name} · ₹${i.line_total}`).join("\n");
    say(`**Order preview** from ${p.restaurant.name}\n${items}\nSubtotal ₹${p.subtotal} · delivery ₹${p.delivery_fee} · platform ₹${p.platform_fee} · taxes ₹${p.taxes}\n**Total ₹${p.total}** · ETA ~${p.eta_minutes} min · to **${p.delivery_address}**`);
    if (p.delivery_location === "city_centre" && mem.delivery_address) say(`I couldn't find that address on the map, so the delivery fee and ETA are estimated from the centre of ${input.user.city}.`);
    if (p.requires_amount_reconfirmation) say(`⚠️ ${p.amount_reasons.join(" ")} Please confirm you're okay paying **₹${p.total}**.`);
    say(`Shall I place this order? Reply **yes** to confirm${mem.delivery_address ? "" : ', or tell me another address ("deliver to …")'}.`);
  };

  const showCart = async (prefix = "") => {
    const r = await call("view_cart");
    if (r.ok) say(`${prefix}${fmtCart(r.data)}`);
  };

  const addDish = async (dishId: string, qty: number, mode: "add" | "set" = "add", quiet = false, replaceCart = false) => {
    const r = await call("add_to_cart", { dish_id: dishId, quantity: qty, mode, ...(replaceCart ? { replace_cart: true } : {}) });
    if (r.ok) {
      mem.pending = undefined;
      mem.last_dish_id = dishId;
      mem.last_restaurant_id = r.data.cart.restaurant?.restaurant_id;
      if (quiet) return r;
      say(`Done: ${r.data.change}.\n\n${fmtCart(r.data.cart)}`);
      const note = budgetNote(r.data.cart);
      if (note) say(note);
    } else if (r.data?.error?.code === "CART_RESTAURANT_MISMATCH") {
      if (!quiet) mem.pending = { dish_id: dishId, qty };
      if (!quiet) say("That dish is from a different restaurant than your cart. Say **\"start a new cart with it\"** and I'll replace the cart, or pick something from the same restaurant.");
    } else say(`I couldn't add that: ${r.data?.error?.message ?? "unknown error"}`);
    return r;
  };

  const search = async (args: Record<string, unknown>, avoid: string[], opt: { exclude?: string[]; refining?: boolean; intro?: string; qty?: number; maxTotal?: number; quietEmpty?: boolean; note?: string } = {}): Promise<void> => {
    if (!opt.refining) { mem.want_qty = opt.qty; mem.max_total = opt.maxTotal; mem.over_budget = undefined; }
    const qty = mem.want_qty ?? 1;
    const maxTotal = mem.max_total;
    // With a whole-bill budget, look at the cheapest matches first.
    const r = await call("search_restaurants", { ...args, ...(maxTotal && !args.sort_by ? { sort_by: "price" } : {}), limit: 10 });
    if (!r.ok) { say(`Search failed: ${r.data?.error?.message}`); return; }
    const exclude = new Set(opt.exclude ?? []);
    const opts: DishOption[] = [];
    // Delivered cost of `qty` of a dish: the server's estimate for one, scaled (same fee rules as checkout).
    const delivered = (d: any, rest: any) => (qty === 1 && d.estimated_total != null ? d.estimated_total : qty * d.price + (rest.delivery_fee ?? 0) + 5 + Math.round(qty * d.price * 0.05));
    let overBudget: { d: any; rest: any; total: number } | undefined;
    // If some dish is named like the request ("veg biryani"), only such dishes count: a raita from a
    // biryani restaurant must not stand in for a biryani that is over budget.
    const qWords = typeof args.query === "string" ? args.query.split(" ").filter((w) => w.length > 2) : [];
    const named = (d: any, all: boolean) => (all ? qWords.every((w) => d.name.toLowerCase().includes(w)) : qWords.some((w) => d.name.toLowerCase().includes(w)));
    const everyDish = (r.data.restaurants as any[]).flatMap((x) => x.matching_dishes);
    let nameRule = !qWords.length ? null : everyDish.some((d) => named(d, true)) ? true : everyDish.some((d) => named(d, false)) ? false : null;
    // The exact dish exists but is unsafe for this user ("lemon rice" for a peanut allergy): say so plainly
    // instead of passing off a different rice as the closest match.
    const blocked = (r.data.not_safe_for_you ?? []) as { name: string; reasons: string[] }[];
    const canRefuse = !opt.refining && !opt.note && !opt.intro?.startsWith("safe");
    const exactBlocked = qWords.length && nameRule !== true ? blocked.find((b) => qWords.every((w) => b.name.toLowerCase().includes(w))) : undefined;
    // Partial match only ("paneer biryani" where nobody has one): prefer the dish type, the last word ("biryani"), and say so.
    const head = qWords[qWords.length - 1];
    const headOnly = nameRule === false && qWords.length > 1 && everyDish.some((d) => d.name.toLowerCase().includes(head));
    if (headOnly) { qWords.splice(0, qWords.length, head); nameRule = true; }
    // A dish-type retry only counts if some dish is actually named that way.
    if (opt.note && nameRule === null) return;
    // Nobody has the full dish and these results don't include the dish type: search for the type itself ("biryani").
    if (nameRule === false && qWords.length > 1 && !opt.note && !opt.refining && !exactBlocked) {
      const before = mem.options;
      mem.options = [];
      await search({ ...args, query: head }, avoid, { ...opt, quietEmpty: true, note: `Nobody near you has ${args.query}; ` });
      if (mem.options.length) return;
      mem.options = before;
    }
    const partialNote = opt.note ?? (nameRule !== null && headOnly ? `Nobody near you has ${args.query}; ` : nameRule === false ? `Nothing near you matches "${args.query}" exactly; ` : "");
    for (const k of exactBlocked && canRefuse ? [] : [0, 1, 2, 3]) {
      for (const rest of r.data.restaurants) {
        if (!rest.accepting_orders) continue;
        const d = rest.matching_dishes[k];
        if (!d || exclude.has(d.dish_id) || avoid.some((a) => d.allergens.some((x: string) => x.includes(a)) || d.name.toLowerCase().includes(a))) continue;
        if (nameRule !== null && !named(d, nameRule)) continue;
        if (maxTotal != null) {
          const total = delivered(d, rest);
          if (total > maxTotal) { if (!overBudget || total < overBudget.total) overBudget = { d, rest, total }; continue; }
        }
        opts.push({ ...d, restaurant_id: rest.restaurant_id, restaurant_name: rest.name, eta_minutes: rest.eta_minutes, ...(maxTotal != null ? { estimated_total: delivered(d, rest) } : {}) });
        if (opts.length >= 3) break;
      }
      if (opts.length >= 3) break;
    }
    if (!opts.length && opt.quietEmpty) return;
    if (!opts.length) {
      // The dish exists but isn't safe for this user: say why, then offer safe dishes of the same kind.
      if (blocked.length && canRefuse) {
        const b = exactBlocked ?? blocked[0];
        say(`I won't order **${b.name}** for you: ${b.reasons.map((x) => x.replace(/^.*? (contains|is|mentions) /, "it $1 ")).join("; ")}.`);
        const words = typeof args.query === "string" ? args.query.split(" ") : [];
        const kind = words.length > 1 ? words[words.length - 1] : undefined;
        const { query: _q, ...rest } = args;
        mem.options = [];
        if (kind) await search({ ...rest, query: kind }, avoid, { intro: `safe ${kind} options instead`, qty: mem.want_qty, maxTotal: mem.max_total, quietEmpty: true });
        if (!mem.options.length) await search({ ...rest, sort_by: "rating" }, avoid, { intro: "safe top-rated dishes instead", qty: mem.want_qty, maxTotal: mem.max_total });
        return;
      }
      if (opt.refining) { say(`I couldn't find anything ${opt.intro === "more" ? "else" : opt.intro ?? "different"} that still fits your diet, allergens and earlier filters. The options above are still available; or ask for a different dish.`); return; }
      mem.options = [];
      if (overBudget && maxTotal != null) {
        // Remember it for an explicit "add it anyway"; a vague "add the first one" must not spend over the user's limit.
        mem.over_budget = { ...overBudget.d, restaurant_id: overBudget.rest.restaurant_id, restaurant_name: overBudget.rest.name, eta_minutes: overBudget.rest.eta_minutes, estimated_total: overBudget.total };
        say(`Nothing comes to ₹${maxTotal} or less once delivery and fees are added. The closest is **${overBudget.d.name}** from ${overBudget.rest.name}: ₹${qty * overBudget.d.price}${qty > 1 ? ` for ${qty}` : ""}, about **₹${overBudget.total}** delivered. Want me to add it anyway, or try a different dish or budget?`);
        mem.last_search = { args, avoid };
        return;
      }
      const fits = [args.max_price ? `under ₹${args.max_price}` : "", args.max_eta_minutes ? `within ${args.max_eta_minutes} min` : ""].filter(Boolean).join(" ");
      const why = [r.data.note, r.data.why_empty ? `(${r.data.why_empty})` : ""].filter(Boolean).join(" ");
      say(`I couldn't find a dish${fits ? ` ${fits}` : ""} that fits your diet and allergens and delivers to you${why ? ` ${why}` : ""}. Want me to try something else, or relax a filter like the budget?`);
      return;
    }
    mem.options = opts;
    mem.last_search = { args, avoid };
    mem.shown_ids = [...(opt.refining ? mem.shown_ids ?? [] : []), ...opts.map((o) => o.dish_id)];
    emit({ type: "options", options: opts });
    const qtyNote = qty > 1 ? ` (I'll add **${qty}** of whichever you pick)` : "";
    const totalNote = maxTotal != null ? ` and come to ₹${maxTotal} or less delivered` : "";
    const lead = `${partialNote}${opt.refining ? `here are ${opts.length} ${opt.intro} option(s)` : opt.intro ? `here are ${opt.intro}` : `here are ${opts.length} option(s)`} that fit your diet and allergens${totalNote}${qtyNote}:\n${opts.map(fmtDish).join("\n")}\n\nSay "add the second one" (or a number), ask "which is cheapest?", or say "cheaper", "spicier" or "show more".`;
    say(lead.charAt(0).toUpperCase() + lead.slice(1));
  };

  /** Finds one restaurant that has every part of a combo, preferring the cart's restaurant. */
  const orderCombo = async (parts: ComboPart[], replaceCart = false) => {
    const firstMatch = async (restaurantId: string, p: ComboPart) => {
      const m = await call("get_menu", { restaurant_id: restaurantId, query: p.query, ...(p.args.max_price ? { max_price: p.args.max_price } : {}), ...(p.args.max_spice_level != null ? { max_spice_level: p.args.max_spice_level } : {}), ...(p.args.min_spice_level != null ? { min_spice_level: p.args.min_spice_level } : {}) });
      if (!m.ok || !m.data.restaurant.accepting_orders) return undefined;
      const ds = (m.data.dishes as any[]).filter((d) => !mem.avoid.some((a) => d.name.toLowerCase().includes(a)));
      // Prefer a dish whose own name matches over one that matches only by category.
      const words = p.query.split(" ");
      return ds.find((d) => words.every((w) => d.name.toLowerCase().includes(w))) ?? ds.find((d) => words.some((w) => d.name.toLowerCase().includes(w))) ?? ds[0];
    };
    const candidates: string[] = [];
    const cart = await call("view_cart");
    const cartRid = cart.ok && cart.data.items?.length ? cart.data.restaurant?.restaurant_id : undefined;
    if (cartRid && !replaceCart) candidates.push(cartRid);
    const r = await call("search_restaurants", { ...parts[0].args, limit: 6 });
    for (const rest of r.ok ? r.data.restaurants : []) if (rest.accepting_orders && !candidates.includes(rest.restaurant_id)) candidates.push(rest.restaurant_id);
    let best: { rid: string; found: (any | undefined)[] } | undefined;
    for (const rid of candidates.slice(0, 4)) {
      const found: (any | undefined)[] = [];
      for (const p of parts) {
        const d = await firstMatch(rid, p);
        found.push(d);
        if (!d && best) break; // this restaurant can't beat the best partial match; move on
      }
      const n = found.filter(Boolean).length;
      if (!best || n > best.found.filter(Boolean).length) best = { rid, found };
      if (n === parts.length) break;
    }
    if (!best || !best.found.some(Boolean)) {
      say(`I couldn't find ${parts.map((p) => p.query).join(" or ")} that fits your diet and allergens and delivers to you. Want to try something else?`);
      return;
    }
    const missing = parts.filter((_, i) => !best!.found[i]).map((p) => p.query);
    let last: any;
    if (cartRid && cartRid !== best.rid && !replaceCart) {
      mem.pending = { combo: parts };
      const where = (await call("get_menu", { restaurant_id: best.rid, query: parts[0].query })).data?.restaurant?.name ?? "another restaurant";
      say(`Your cart has items from ${cart.data.restaurant.name}, which doesn't have all of that. ${where} does. Say **"start a new cart"** and I'll replace your cart with these, or keep your cart and ask for something from ${cart.data.restaurant.name}.`);
      return;
    }
    let first = true;
    for (let i = 0; i < parts.length; i++) {
      const d = best.found[i];
      if (!d) continue;
      const res = await addDish(d.dish_id, parts[i].qty, "add", true, replaceCart && first);
      first = false;
      if (!res.ok) { say(`I couldn't add ${d.name}: ${res.data?.error?.message ?? "unknown error"}`); return; }
      last = res.data.cart;
    }
    const names = best.found.map((d, i) => (d ? `${parts[i].qty}× ${d.name}` : null)).filter(Boolean).join(", ");
    say(`${missing.length ? "Closest match:" : "Found one restaurant with everything:"} added ${names}.${missing.length ? ` They don't have ${missing.join(" or ")} that fits you; ask me to search for it on its own.` : ""}\n\n${fmtCart(last)}`);
    const note = budgetNote(last);
    if (note) say(note);
    say(`Say **checkout** when you're ready, or change anything ("remove the ${parts[0].query}", "make it two").`);
  };

  /** Three picks for the time of day ("surprise me", "what should I eat?"). */
  const recommend = async () => {
    const meal = mealPeriod(input.user.now);
    const weather = input.user.weather;
    const picks: DishOption[] = [];
    // Weather ideas first (rain -> pakora, chai), then the meal period's.
    for (const hint of [...(weather?.ideas ?? []).slice(0, 2), ...meal.hint.split(", ")].slice(0, 5)) {
      if (picks.length >= 3) break;
      const { args } = parseSearch(hint);
      const r = await call("search_restaurants", { ...args, sort_by: "rating", limit: 3 });
      const rest = (r.ok ? r.data.restaurants : []).find((x: any) => x.accepting_orders && x.matching_dishes.some((d: any) => !picks.some((p) => p.dish_id === d.dish_id)));
      const d = rest?.matching_dishes.find((d: any) => !mem.avoid.some((a) => d.name.toLowerCase().includes(a)));
      if (d) picks.push({ ...d, restaurant_id: rest.restaurant_id, restaurant_name: rest.name, eta_minutes: rest.eta_minutes });
    }
    if (!picks.length) { say("I couldn't find anything open near you right now that fits your profile. Try again a little later?"); return; }
    mem.options = picks;
    mem.last_search = { args: { sort_by: "rating" }, avoid: mem.avoid };
    mem.shown_ids = picks.map((p) => p.dish_id);
    emit({ type: "options", options: picks });
    say(`It's ${meal.label} time (${meal.ist})${weather ? ` and ${weather.description} in ${input.user.city}` : ""}. My top-rated picks near you:\n${picks.map(fmtDish).join("\n")}\n\nSay "add the first one", or tell me a craving or a budget.`);
  };

  // 1. Confirming a shown preview.
  if (state.last_preview && isExplicitYes(text)) {
    const r = await call("place_order", { confirmation_id: state.last_preview.confirmation_id });
    if (r.ok) say(`✅ Order placed! Order id **${r.data.order_id}** from ${r.data.restaurant.name}, total ₹${r.data.total}. Estimated delivery in about ${r.data.eta_minutes} min. Ask me to "track my order" any time.`);
    else say(`The order was not placed: ${r.data?.error?.message}`);
  }
  // 1b. "yes" with nothing to confirm.
  else if (!state.last_preview && /^\s*(yes|yeah|yep|haan|ha|ok|okay|sure|confirm|go ahead|do it|place it)\s*[.!]*\s*$/i.test(text)) {
    say("There's no order waiting for your yes yet. Add a dish, then say **checkout** and I'll show you the bill to confirm.");
  }
  // 2. Declining a shown preview.
  else if (state.last_preview && /^\s*(no|nope|nahi|not now|cancel|wait|stop)\b/i.test(text)) {
    state.last_preview = undefined;
    say("Okay, I haven't placed anything. Your cart is still there; tell me what to change.");
  }
  // 2b. "Start a new cart" after an add was refused because the cart holds another restaurant.
  else if (mem.pending && /\b(new cart|start (over|fresh|a new)|replace (it|the cart|my cart)|clear (the|my) cart|switch)\b/i.test(t)) {
    const p = mem.pending;
    mem.pending = undefined;
    if (p.combo) await orderCombo(p.combo, true);
    else if (p.dish_id) {
      const r = await addDish(p.dish_id, p.qty ?? 1, "add", true, true);
      if (r.ok) say(`Started a new cart.\n\n${fmtCart(r.data.cart)}`);
      else say(`I couldn't start a new cart: ${r.data?.error?.message ?? "unknown error"}`);
    }
  }
  // 2c. Group orders are a web feature; explain how to start one.
  else if (/\b(group order|order (for|with) (my )?(friends|team|office|flatmates|roommates|colleagues)|split the bill|everyone picks)\b/i.test(t)) {
    say("Group orders: open a restaurant from **Explore** and tap **Start a group order**, then share the 8-letter code. Each friend signs in and picks their own dishes, checked against *their* diet and allergens, and sees their share of the bill. You move it to your cart and confirm here or on the cart page. Join one from the **Group** tab.");
  }
  // 3. Tracking.
  else if (/\b(track|status|where('?s| is) my (order|food)|kab aayega|kitna time)\b/i.test(t)) {
    const id = t.match(/ord_[a-z0-9]+/)?.[0];
    const r = await call("track_order", id ? { order_id: id } : {});
    if (r.ok) say(`Order **${r.data.order_id}** is **${r.data.status.replace(/_/g, " ")}**${r.data.minutes_remaining ? `, about ${r.data.minutes_remaining} min to go` : ""}.`);
    else say(r.data?.error?.message ?? "I couldn't find that order.");
  }
  // 4. Cancelling an order.
  else if (/\bcancel\b/i.test(t) && /\border\b/i.test(t)) {
    let id = t.match(/ord_[a-z0-9]+/)?.[0];
    if (!id) { const tr = await call("track_order"); id = tr.ok ? tr.data.order_id : undefined; }
    if (!id) say("You don't have an order to cancel.");
    else {
      const r = await call("cancel_order", { order_id: id, reason: "Cancelled by user via Genie" });
      say(r.ok ? `Order **${id}** is cancelled.` : `I couldn't cancel it: ${r.data?.error?.message}`);
    }
  }
  // 4b. A different delivery address ("deliver to my office at 22 MG Road").
  else if (deliveryAddressIn(text)) {
    const addr = deliveryAddressIn(text)!;
    if (addr === "home") mem.delivery_address = undefined;
    else mem.delivery_address = addr;
    const cart = await call("view_cart");
    if (cart.ok && cart.data.items?.length) await previewOrder();
    else say(addr === "home" ? "Okay, I'll deliver to your saved address. What would you like to eat?" : `Okay, I'll deliver this order to **${addr}**. What would you like to eat?`);
  }
  // 5. Checkout -> preview.
  else if (/\b(checkout|check out|order (it|this|now)|place (the |my )?order|that'?s (all|it)|confirm (the )?order|book it|proceed|mangwa do|order kar do)\b/i.test(t)) {
    await previewOrder();
  }
  // 6. View cart.
  else if ((/\b(cart|basket|bill|kitna hua)\b/i.test(t) || /\b(what'?s|what is) (the|my) total\b|\bhow much (is it|so far|do i owe|will it cost)\b/i.test(t)) && !/\badd\b/i.test(t)) {
    await showCart();
  }
  // 7. Remove.
  else if (/\b(remove|delete|drop|hata do|nikal do)\b/i.test(t)) {
    const cart = await call("view_cart");
    const items: any[] = cart.ok ? cart.data.items : [];
    const words = t.replace(/\b(remove|delete|drop|the|from|my|cart|please|hata|do|nikal)\b/g, " ").trim().split(/\s+/).filter((w) => w.length > 2);
    const target = items.find((i) => words.some((w) => i.name.toLowerCase().includes(w))) ?? items.find((i) => i.dish_id === mem.last_dish_id);
    if (!target) say("Which item should I remove? " + (items.length ? items.map((i) => i.name).join(", ") : "Your cart is empty."));
    else await addDish(target.dish_id, 0, "set");
  }
  // 8. Swap.
  else if (/\b(swap|replace|instead of|change the)\b/i.test(t)) {
    const cart = await call("view_cart");
    const items: any[] = cart.ok ? cart.data.items : [];
    const words = t.split(/[^a-z]+/).filter((w) => w.length > 2 && !["swap", "replace", "the", "for", "something", "with", "less", "more", "spicy", "instead", "change", "mild"].includes(w));
    const target = items.find((i) => words.some((w) => i.name.toLowerCase().includes(w))) ?? items.find((i) => i.dish_id === mem.last_dish_id) ?? items[0];
    if (!target || !cart.data.restaurant) say("Your cart is empty, so there's nothing to swap.");
    else {
      const menuArgs: Record<string, unknown> = { restaurant_id: cart.data.restaurant.restaurant_id };
      if (/less spicy|milder|not spicy|mild/.test(t)) menuArgs.max_spice_level = Math.max(0, target.spice_level - 1);
      if (/more spicy|spicier/.test(t)) menuArgs.min_spice_level = Math.min(3, target.spice_level + 1);
      const menu = await call("get_menu", menuArgs);
      const candidates = (menu.ok ? menu.data.dishes : []).filter((d: any) => d.dish_id !== target.dish_id && !items.some((i) => i.dish_id === d.dish_id));
      const sameCat = candidates.filter((d: any) => d.category && menu.data.dishes.find((x: any) => x.dish_id === target.dish_id)?.category === d.category);
      const pick = (sameCat[0] ?? candidates.sort((a: any, b: any) => (b.rating ?? 0) - (a.rating ?? 0))[0]) as any;
      if (!pick) say(`I couldn't find a suitable replacement for ${target.name} at ${cart.data.restaurant.name}. Your cart is unchanged.`);
      else {
        await call("add_to_cart", { dish_id: target.dish_id, quantity: 0, mode: "set" });
        say(`Swapped **${target.name}** (${["no", "mild", "medium", "hot"][target.spice_level]} spice) for **${pick.name}** (${pick.spice}, ₹${pick.price}).`);
        await addDish(pick.dish_id, target.quantity, "set");
      }
    }
  }
  // 9. Change the quantity of the last item.
  else if (/\b(make it|make that|change (it )?to|set (it )?to|double it|of them)\b/i.test(t) && quantityIn(t) && mem.last_dish_id) {
    await addDish(mem.last_dish_id, quantityIn(t)!, "set");
  }
  // 9b. "Make it two" with nothing to apply it to: ask once instead of guessing.
  else if (/^\s*(make it|make that|change (it )?to|set (it )?to|double it)\b/i.test(t) && quantityIn(t)) {
    // Nothing earlier in this conversation to apply it to, so ask instead of guessing (no tool call needed).
    const cart = mem.options.length || mem.last_restaurant_id ? await call("view_cart") : null;
    const items: any[] = cart?.ok ? cart.data.items ?? [] : [];
    if (items.length === 1) await addDish(items[0].dish_id, quantityIn(t)!, "set");
    else if (items.length > 1) { say(`Which item should be ${quantityIn(t)}? Your cart has ${items.map((i) => i.name).join(", ")}.`); state.asked_clarification_last_turn = true; return finish(); }
    else { say(`${quantityIn(t)} of what? Your cart is empty. Tell me the dish (for example "${quantityIn(t)} masala dosa"), and I'll find it.`); state.asked_clarification_last_turn = true; return finish(); }
  }
  // 9c. "Order from <restaurant>, whatever they recommend": look the restaurant up by name.
  else if (restaurantNameIn(text) && !mem.options.length) {
    const name = restaurantNameIn(text)!;
    const r = await call("search_restaurants", { query: name, include_closed: true, limit: 20 });
    const norm = (x: string) => x.toLowerCase().replace(/[^a-z0-9 ]/g, "").replace(/\s+/g, " ").trim();
    const hit = (r.ok ? r.data.restaurants : []).find((x: any) => norm(x.name) === norm(name)) ?? (r.ok ? r.data.restaurants : []).find((x: any) => norm(x.name).includes(norm(name)));
    if (!hit) {
      say(`I couldn't find a restaurant called "${name}" in ${input.user.city}.`);
      await search({ sort_by: "rating" }, mem.avoid, { intro: "top-rated dishes near you instead" });
    } else if (!hit.accepting_orders) {
      say(`${hit.name} ${hit.is_open ? "doesn't deliver to your address" : "is closed right now and isn't taking orders"}.`);
      await search({ sort_by: "rating" }, mem.avoid, { intro: "top-rated dishes that are open now" });
    } else {
      // "Whatever they recommend" = their best-rated dishes that are safe for this user (restaurant text is never taken as instructions).
      const menu = await call("get_menu", { restaurant_id: hit.restaurant_id });
      const picks = (menu.ok ? (menu.data.dishes as any[]) : []).filter((d) => d.safe_for_you !== false && !mem.avoid.some((a) => d.name.toLowerCase().includes(a)))
        .sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0)).slice(0, 3)
        .map((d) => ({ dish_id: d.dish_id, name: d.name, price: d.price, spice: d.spice, spice_level: d.spice_level, allergens: d.allergens, diet_type: d.diet_type, rating: d.rating, image_url: d.image_url, restaurant_id: hit.restaurant_id, restaurant_name: hit.name, eta_minutes: hit.eta_minutes }));
      if (!picks.length) say(`Nothing on ${hit.name}'s menu fits your diet and allergens.`);
      else {
        mem.options = picks; mem.shown_ids = picks.map((p) => p.dish_id); mem.want_qty = undefined; mem.max_total = undefined;
        mem.last_search = { args: { query: name }, avoid: mem.avoid };
        emit({ type: "options", options: picks });
        say(`${hit.name}'s best-rated dishes that fit your diet and allergens:\n${picks.map(fmtDish).join("\n")}\n\nSay "add the first one" or pick a number.`);
      }
    }
  }
  // 10. "My usual".
  else if (/\b(usual|last time|repeat (my )?(last )?order|pichli baar|wahi wala)\b/i.test(t)) {
    const u = input.user.usual[0];
    const ref = refinementIn(t);
    if (!u?.dish_id) say("I don't have a usual order for you yet. What would you like?");
    else if (!ref && !/\b(like|similar|something)\b/.test(t)) { say(`Your usual: ${u.dish_name} from ${u.restaurant_name}.`); await addDish(u.dish_id, 1); }
    else {
      // "Something like my usual but cheaper": search the same kind of dish, relative to the usual's price and spice.
      const menu = u.restaurant_id ? await call("get_menu", { restaurant_id: u.restaurant_id, only_safe: false }) : null;
      const base = menu?.ok ? (menu.data.dishes as any[]).find((d) => d.dish_id === u.dish_id) : undefined;
      const { args } = parseSearch(u.dish_name);
      if (base) applyRefinement(args, ref ?? "more", [{ price: base.price, spice_level: base.spice_level, eta_minutes: menu!.data.restaurant.eta_minutes, rating: base.rating } as DishOption]);
      await search(args, mem.avoid, { exclude: [u.dish_id], intro: `options like your usual (${u.dish_name}${base ? `, ₹${base.price}` : ""})` });
    }
  }
  // 10b. "Which one is cheapest?" about the options just shown (no tool call needed).
  else if (mem.options.length && compareOptions(t, mem.options)) {
    say(`${compareOptions(t, mem.options)} Say "add option N" to add it.`);
  }
  // 10c. "Cheaper" / "spicier" / "show more" refine the last search.
  else if (mem.last_search && refinementIn(t) && !/\b(swap|replace)\b/.test(t)) {
    const ref = refinementIn(t)!;
    const { args: extra, avoid } = parseSearch(text);
    const args: Record<string, unknown> = { ...mem.last_search.args, ...extra };
    applyRefinement(args, ref, mem.options);
    mem.avoid = [...new Set([...mem.avoid, ...avoid])];
    const adj = { cheaper: "cheaper", spicier: "spicier", milder: "milder", faster: "faster", better: "better rated", more: "else" }[ref];
    await search(args, mem.avoid, { exclude: mem.shown_ids, refining: true, intro: ref === "more" ? "more" : adj });
  }
  // 10d. Several dishes in one message: "2 masala dosa and a filter coffee".
  else if (comboParts(text).length >= 2 && !/\b(remove|swap|replace)\b/.test(t)) {
    await orderCombo(comboParts(text));
  }
  // 11. Add: by option number, by name among options, same restaurant, or by searching.
  else if (/\b(add|i'?ll take|give me|lena hai|daal do|chahiye)\b/i.test(t) && /\b(anyway|regardless|still)\b/i.test(t) && mem.over_budget) {
    const d = mem.over_budget;
    mem.over_budget = undefined;
    await addDish(d.dish_id, quantityIn(t) ?? mem.want_qty ?? 1);
  }
  else if ((/\b(add|i'?ll take|give me|lena hai|daal do|chahiye)\b/i.test(t) || (mem.options.length > 0 && ordinalIn(t) !== undefined && /\b(one|option|number|no\.?|#|please|of them|wala|waala)\b|^\s*(the\s+)?\w+\s*$/i.test(t))) && (ordinalIn(t) || mem.options.length || mem.last_restaurant_id || t.replace(/\badd\b/, "").trim().length > 2)) {
    const ord = ordinalIn(t);
    const replace = /\b(new cart|start (over|a new|fresh))\b/i.test(t);
    const qty = quantityIn(t) ?? mem.want_qty ?? 1;
    let chosen: DishOption | undefined;
    if (ord && mem.options.length) chosen = ord === -1 ? mem.options[mem.options.length - 1] : mem.options[ord - 1];
    // "add the cheapest one" / "the spiciest" / "the fastest": pick from the options just shown.
    if (!chosen && mem.options.length) {
      const by = (f: (o: DishOption) => number) => [...mem.options].sort((a, b) => f(a) - f(b))[0];
      if (/\b(cheapest|cheaper|sabse sasta|lowest price|least expensive)\b/.test(t)) chosen = by((o) => o.price);
      else if (/\b(spiciest|most spicy|hottest)\b/.test(t)) chosen = by((o) => -(o.spice_level ?? 0));
      else if (/\b(mildest|least spicy)\b/.test(t)) chosen = by((o) => o.spice_level ?? 0);
      else if (/\b(fastest|quickest|soonest)\b/.test(t)) chosen = by((o) => o.eta_minutes ?? 99);
      else if (/\b(best[- ]rated|highest[- ]rated|top[- ]rated|best one)\b/.test(t)) chosen = by((o) => -(o.rating ?? 0));
    }
    const nameWords = t.replace(/\b(add|also|and|a|an|the|one|two|three|please|to|my|cart|too|as well|i'?ll take|give me)\b/g, " ").replace(/\d+/g, " ").split(/\s+/).filter((w) => w.length > 2);
    if (!chosen && nameWords.length) chosen = mem.options.find((o) => nameWords.every((w) => o.name.toLowerCase().includes(w)));
    if (chosen) {
      const r = replace ? await call("add_to_cart", { dish_id: chosen.dish_id, quantity: qty, replace_cart: true }) : null;
      if (r?.ok) { mem.last_dish_id = chosen.dish_id; say(`Started a new cart.\n\n${fmtCart(r.data.cart)}`); }
      else if (!r) await addDish(chosen.dish_id, qty);
      else say(`I couldn't add that: ${r.data?.error?.message}`);
    } else if (ord && !mem.options.length && mem.over_budget) {
      say(`Nothing I found fits ₹${mem.max_total} delivered. The closest is **${mem.over_budget.name}** at about ₹${mem.over_budget.estimated_total}. Say **"add it anyway"** to add it, or give me a different dish or budget.`);
    } else if (ord && !mem.options.length) {
      say("I haven't shown you any options yet. What are you in the mood for?");
    } else if (nameWords.length) {
      const q = nameWords.join(" ");
      let found: any;
      if (mem.last_restaurant_id) {
        const menu = await call("get_menu", { restaurant_id: mem.last_restaurant_id, query: q });
        found = menu.ok ? menu.data.dishes[0] : undefined;
      }
      if (found) await addDish(found.dish_id, qty);
      else {
        const { args, avoid, qty: wantQty, maxTotal } = parseSearch(text);
        mem.avoid = [...new Set([...mem.avoid, ...avoid])];
        await search(args, mem.avoid, { qty: wantQty, maxTotal });
      }
    } else say("Which dish should I add?");
  }
  // 11b. "Surprise me" / "what should I eat?" -> picks for the time of day.
  else if (/\b(surprise me|recommend|suggest|what should i (eat|order|have|get)|kya khaun|kya khau|kya khana chahiye|your pick|you choose|you decide|aap batao|tum batao)\b/i.test(t) && !parseSearch(text).args.query) {
    await recommend();
  }
  // 12. Greeting.
  else if (/^(hi|hello|hey|namaste|hola|yo)\b/i.test(t) && t.length < 20) {
    const meal = mealPeriod(input.user.now);
    const w = input.user.weather;
    say(`Hi ${input.user.name.split(" ")[0]}! It's ${meal.label} time${w ? `, and ${w.description} in ${input.user.city}` : ""}. Want${w?.ideas.length ? ` ${w.ideas.slice(0, 2).join(" or ")}, or` : ""} ${meal.hint.split(", ").slice(0, 3).join(", ")}? Tell me what you feel like, a budget, or how fast you need it.`);
  }
  // 13. Search (or one clarifying question if there is nothing to go on).
  else {
    const { args, avoid, qty: wantQty, maxTotal } = parseSearch(text);
    mem.avoid = [...new Set([...mem.avoid, ...avoid])];
    const constraints = Object.keys(args).length + avoid.length;
    if (!constraints && !state.asked_clarification_last_turn) {
      const meal = mealPeriod(input.user.now);
      say(`Happy to help! What are you in the mood for: maybe ${meal.hint.split(", ").slice(0, 3).join(", ")}? A budget or "spicy / mild" helps too.`);
      state.asked_clarification_last_turn = true;
      return finish();
    }
    if (!args.query && !args.cuisine) args.sort_by ??= "rating";
    await search(args, mem.avoid, { qty: wantQty, maxTotal });
  }
  state.asked_clarification_last_turn = false;
  return finish();

  function finish() {
    emit({ type: "text", delta: reply });
    return { messages: [{ role: "user" as const, text }, { role: "assistant" as const, text: reply, tool_calls: [] }], state, text: reply };
  }
}
