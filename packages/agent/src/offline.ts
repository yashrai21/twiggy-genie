/**
 * Offline planner: a deterministic, rule-based stand-in for the LLM, used when
 * no API key is configured. It understands a fixed set of ordering phrases
 * (English and some Hinglish), keeps short-term memory of the options it
 * showed, and drives the SAME MCP tools through the same ToolRunner and gate.
 * It is intentionally simple and is labelled "offline mode" in the UI.
 */
import type { DishOption, GenieState, OfflineMemory } from "./events.js";
import { isExplicitYes } from "./gate.js";
import type { ToolRunner, TurnInput } from "./genie.js";
import type { AgentMessage } from "./llm/types.js";
import { mealPeriod } from "./prompt.js";

const NUM: Record<string, number> = { one: 1, a: 1, an: 1, ek: 1, two: 2, do: 2, double: 2, three: 3, teen: 3, four: 4, char: 4, five: 5, paanch: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const ORD: Record<string, number> = { first: 1, "1st": 1, second: 2, "2nd": 2, third: 3, "3rd": 3, fourth: 4, "4th": 4, fifth: 5, "5th": 5, last: -1 };

const FILLER = new Set(("i im i'm me my want wanna would like to get order some something anything food please can you could give show find me for with and or under below less than within upto up max rs inr rupees rupee in on of a an the that which arrives arrive arriving deliver delivered delivery minutes minute mins min spicy spice hot fiery teekha tikha mild not less non no veg vegetarian nonveg jain eggetarian allergic allergy quick fast jaldi cheap budget hungry kuch khana mangwa do chahiye dikhao bhai yaar something's dish dishes meal good best nice tasty top rated highly options option suggest recommend what's whats is are there any lunch dinner breakfast snack snacks tonight today now").split(" "));

export function parseSearch(text: string) {
  const t = text.toLowerCase();
  const args: Record<string, unknown> = {};
  const price = t.match(/(?:under|below|less than|within|upto|up to|max|budget(?: of)?|<)\s*(?:₹|rs\.?|inr)?\s*(\d{2,5})/) ?? t.match(/₹\s*(\d{2,5})/) ?? t.match(/(\d{2,5})\s*(?:rs|rupees|inr)\b/);
  if (price) args.max_price = Number(price[1]);
  if (/\b(not|less|non|no|kam)\s+(spicy|teekha|tikha|hot)|\bmild\b/.test(t)) args.max_spice_level = 1;
  else if (/\b(spicy|teekha|tikha|fiery|hot)\b/.test(t)) args.min_spice_level = 2;
  const eta = t.match(/(?:in|within|under)\s*(\d{1,3})\s*(?:minutes|mins|min)\b/);
  if (eta) args.max_eta_minutes = Number(eta[1]);
  // "quick" is a preference (fastest first), not a hard cutoff; "in 30 minutes" is a hard limit.
  else if (/\b(quick|fast|jaldi|asap)\b/.test(t)) args.sort_by = "eta";
  if (/\bjain\b/.test(t)) args.diet = "jain";
  else if (/\b(veg|vegetarian)\b/.test(t) && !/\bnon[- ]?veg\b/.test(t)) args.diet = "veg";
  if (/\b(top|best|highly)[- ]rated\b/.test(t)) { args.min_rating = 4; args.sort_by = "rating"; }
  const avoid = [...t.matchAll(/\b(?:no|without|allergic to|avoid)\s+([a-z]+)/g)].map((m) => m[1].replace(/s$/, "")).filter((w) => !["spicy", "spice", "onion", "garlic"].includes(w));
  const cleaned = t
    .replace(/(?:under|below|less than|within|upto|up to|max|budget(?: of)?|<)\s*(?:₹|rs\.?|inr)?\s*\d+/g, " ")
    .replace(/(?:in|within|under)\s*\d+\s*(?:minutes|mins|min)\b/g, " ")
    .replace(/\b(?:no|without|allergic to|avoid)\s+[a-z]+/g, " ")
    .replace(/[₹\d]+/g, " ");
  const words = cleaned.split(/[^a-z']+/).filter((w) => w.length > 1 && !FILLER.has(w));
  if (words.length) args.query = words.join(" ");
  return { args, avoid };
}

const fmtDish = (o: DishOption, i: number) =>
  `${i + 1}. **${o.name}** · ₹${o.price} · ${o.spice}${o.diet_type === "veg" ? " · veg" : o.diet_type === "egg" ? " · egg" : ""} · ${o.restaurant_name} (${o.rating ?? "–"}★, ~${o.eta_minutes} min)`;

function fmtCart(c: any): string {
  if (!c || !c.items?.length) return "Your cart is empty.";
  const lines = c.items.map((i: any) => `- ${i.quantity}× ${i.name} · ₹${i.line_total}`).join("\n");
  return `🛒 **${c.restaurant?.name}**\n${lines}\nSubtotal ₹${c.subtotal} + delivery ₹${c.delivery_fee} + fees/taxes ₹${c.platform_fee + c.taxes} = **₹${c.total}**${c.eta_minutes ? ` · ETA ~${c.eta_minutes} min` : ""}`;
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

function ordinalIn(text: string): number | undefined {
  const t = text.toLowerCase();
  for (const [w, n] of Object.entries(ORD)) if (new RegExp(`\\b${w}\\b`).test(t)) return n;
  const m = t.match(/(?:#|number|no\.?|option)\s*(\d)/);
  return m ? Number(m[1]) : undefined;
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

  const showCart = async (prefix = "") => {
    const r = await call("view_cart");
    if (r.ok) say(`${prefix}${fmtCart(r.data)}`);
  };

  const addDish = async (dishId: string, qty: number, mode: "add" | "set" = "add") => {
    const r = await call("add_to_cart", { dish_id: dishId, quantity: qty, mode });
    if (r.ok) {
      mem.last_dish_id = dishId;
      mem.last_restaurant_id = r.data.cart.restaurant?.restaurant_id;
      say(`Done: ${r.data.change}.\n\n${fmtCart(r.data.cart)}`);
      for (const w of r.data.warnings ?? []) say(`⚠️ ${w}`);
    } else if (r.data?.error?.code === "CART_RESTAURANT_MISMATCH") {
      say("That dish is from a different restaurant than your cart. Say **\"start a new cart with it\"** and I'll replace the cart, or pick something from the same restaurant.");
    } else say(`I couldn't add that: ${r.data?.error?.message ?? "unknown error"}`);
    return r;
  };

  const search = async (args: Record<string, unknown>, avoid: string[]) => {
    const r = await call("search_restaurants", { ...args, limit: 8 });
    if (!r.ok) { say(`Search failed: ${r.data?.error?.message}`); return; }
    const opts: DishOption[] = [];
    const rounds = [0, 1, 2];
    for (const k of rounds) {
      for (const rest of r.data.restaurants) {
        if (!rest.accepting_orders) continue;
        const d = rest.matching_dishes[k];
        if (!d || avoid.some((a) => d.allergens.some((x: string) => x.includes(a)) || d.name.toLowerCase().includes(a))) continue;
        opts.push({ ...d, restaurant_id: rest.restaurant_id, restaurant_name: rest.name, eta_minutes: rest.eta_minutes });
        if (opts.length >= 3) break;
      }
      if (opts.length >= 3) break;
    }
    mem.options = opts;
    if (!opts.length) {
      const fits = [args.max_price ? `under ₹${args.max_price}` : "", args.max_eta_minutes ? `within ${args.max_eta_minutes} min` : ""].filter(Boolean).join(" ");
      const why = [r.data.note, r.data.why_empty ? `(${r.data.why_empty})` : ""].filter(Boolean).join(" ");
      say(`I couldn't find a dish${fits ? ` ${fits}` : ""} that fits your diet and allergens and delivers to you${why ? ` ${why}` : ""}. Want me to try something else, or relax a filter like the budget?`);
      return;
    }
    emit({ type: "options", options: opts });
    say(`Here are ${opts.length} option(s) that fit your diet and allergens:\n${opts.map(fmtDish).join("\n")}\n\nSay "add the second one" (or a number), or ask for something else.`);
  };

  // 1. Confirming a shown preview.
  if (state.last_preview && isExplicitYes(text)) {
    const r = await call("place_order", { confirmation_id: state.last_preview.confirmation_id });
    if (r.ok) say(`✅ Order placed! Order id **${r.data.order_id}** from ${r.data.restaurant.name}, total ₹${r.data.total}. Estimated delivery in about ${r.data.eta_minutes} min. Ask me to "track my order" any time.`);
    else say(`The order was not placed: ${r.data?.error?.message}`);
  }
  // 2. Declining a shown preview.
  else if (state.last_preview && /^\s*(no|nope|nahi|not now|cancel|wait|stop)\b/i.test(text)) {
    state.last_preview = undefined;
    say("Okay, I haven't placed anything. Your cart is still there; tell me what to change.");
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
  // 5. Checkout -> preview.
  else if (/\b(checkout|check out|order (it|this|now)|place (the |my )?order|that'?s (all|it)|confirm (the )?order|book it|proceed|mangwa do|order kar do)\b/i.test(t)) {
    const r = await call("preview_order");
    if (!r.ok) say(`I can't prepare the order yet: ${r.data?.error?.message}`);
    else {
      const p = r.data;
      const items = p.items.map((i: any) => `- ${i.quantity}× ${i.name} · ₹${i.line_total}`).join("\n");
      say(`**Order preview** from ${p.restaurant.name}\n${items}\nSubtotal ₹${p.subtotal} · delivery ₹${p.delivery_fee} · platform ₹${p.platform_fee} · taxes ₹${p.taxes}\n**Total ₹${p.total}** · ETA ~${p.eta_minutes} min · to ${p.delivery_address}`);
      if (p.requires_amount_reconfirmation) say(`⚠️ ${p.amount_reasons.join(" ")} Please confirm you're okay paying **₹${p.total}**.`);
      say("Shall I place this order? Reply **yes** to confirm.");
    }
  }
  // 6. View cart.
  else if (/\b(cart|basket)\b/i.test(t) && !/\badd\b/i.test(t)) {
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
  // 10. "My usual".
  else if (/\b(usual|same as last time|repeat (my )?(last )?order)\b/i.test(t)) {
    const u = input.user.usual[0];
    if (!u?.dish_id) say("I don't have a usual order for you yet. What would you like?");
    else { say(`Your usual: ${u.dish_name} from ${u.restaurant_name}.`); await addDish(u.dish_id, 1); }
  }
  // 11. Add: by option number, by name among options, same restaurant, or by searching.
  else if (/\b(add|i'?ll take|give me|lena hai|daal do|chahiye)\b/i.test(t) && (ordinalIn(t) || mem.options.length || mem.last_restaurant_id || t.replace(/\badd\b/, "").trim().length > 2)) {
    const ord = ordinalIn(t);
    const replace = /\b(new cart|start (over|a new|fresh))\b/i.test(t);
    const qty = quantityIn(t) ?? 1;
    let chosen: DishOption | undefined;
    if (ord && mem.options.length) chosen = ord === -1 ? mem.options[mem.options.length - 1] : mem.options[ord - 1];
    const nameWords = t.replace(/\b(add|also|and|a|an|the|one|two|three|please|to|my|cart|too|as well|i'?ll take|give me)\b/g, " ").replace(/\d+/g, " ").split(/\s+/).filter((w) => w.length > 2);
    if (!chosen && nameWords.length) chosen = mem.options.find((o) => nameWords.every((w) => o.name.toLowerCase().includes(w)));
    if (chosen) {
      const r = replace ? await call("add_to_cart", { dish_id: chosen.dish_id, quantity: qty, replace_cart: true }) : null;
      if (r?.ok) { mem.last_dish_id = chosen.dish_id; say(`Started a new cart.\n\n${fmtCart(r.data.cart)}`); }
      else if (!r) await addDish(chosen.dish_id, qty);
      else say(`I couldn't add that: ${r.data?.error?.message}`);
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
        const { args } = parseSearch(q);
        await search(args, mem.avoid);
        if (mem.options.length) say("Which of these should I add?");
      }
    } else say("Which dish should I add?");
  }
  // 12. Greeting.
  else if (/^(hi|hello|hey|namaste|hola|yo)\b/i.test(t) && t.length < 20) {
    const meal = mealPeriod(input.user.now);
    say(`Hi ${input.user.name.split(" ")[0]}! It's ${meal.label} time. Want ${meal.hint.split(", ").slice(0, 3).join(", ")}? Tell me what you feel like, a budget, or how fast you need it.`);
  }
  // 13. Search (or one clarifying question if there is nothing to go on).
  else {
    const { args, avoid } = parseSearch(text);
    mem.avoid = [...new Set([...mem.avoid, ...avoid])];
    const constraints = Object.keys(args).length;
    if (!constraints && !state.asked_clarification_last_turn) {
      const meal = mealPeriod(input.user.now);
      say(`Happy to help! What are you in the mood for: maybe ${meal.hint.split(", ").slice(0, 3).join(", ")}? A budget or "spicy / mild" helps too.`);
      state.asked_clarification_last_turn = true;
      return finish();
    }
    if (!constraints) args.sort_by = "rating";
    await search(args, mem.avoid);
  }
  state.asked_clarification_last_turn = false;
  return finish();

  function finish() {
    emit({ type: "text", delta: reply });
    return { messages: [{ role: "user" as const, text }, { role: "assistant" as const, text: reply, tool_calls: [] }], state, text: reply };
  }
}
