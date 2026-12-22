import { createHash } from "node:crypto";
import type { Db, Queryable } from "../db/db.js";
import { DomainError } from "../domain/errors.js";
import { DELIVERY, estimateTravel, etaMinutes } from "../domain/geo.js";
import { checkAmount, evaluateDish } from "../domain/policy.js";
import { priceOrder } from "../domain/pricing.js";
import type { Dish, Restaurant, UserProfile } from "../domain/types.js";
import { sanitizeName } from "../domain/untrusted.js";
import { CatalogService, isOpenNow } from "./catalog.js";
import type { EventBus } from "./events.js";

export const MAX_QTY_PER_ITEM = 20;

/** for_user_ids: who the line is for (group orders); null or absent means the cart owner. */
export interface CartLine { dish_id: string; quantity: number; for_user_ids?: string[] | null }

/** Everything the order path needs, re-read from the DB and re-validated. */
export interface PricedCart {
  version: number;
  lines: { dish: Dish; quantity: number; for_names?: string[]; for_self?: boolean }[];
  restaurant: Restaurant | null;
  problems: string[];
  hash: string;
  view: CartView;
}

export interface CartView {
  cart_version: number;
  restaurant: null | { restaurant_id: string; name: string; is_open: boolean; city: string };
  /** safe_for_you: safe for the people the line is for. for_names is set on group-order lines. */
  items: { dish_id: string; name: string; unit_price: number; quantity: number; line_total: number; diet_type: string; spice_level: number; safe_for_you: boolean; blocked_reasons: string[]; for_names?: string[] }[];
  item_count: number;
  subtotal: number;
  delivery_fee: number;
  platform_fee: number;
  taxes: number;
  total: number;
  distance_km: number | null;
  eta_minutes: number | null;
  budget: { profile_budget: number; exceeds_profile_budget: boolean; exceeds_high_value_threshold: boolean };
  valid_for_checkout: boolean;
  problems: string[];
}

export function cartHash(userId: string, restaurantId: string | null, lines: CartLine[]): string {
  const canonical = JSON.stringify([userId, restaurantId, [...lines].sort((a, b) => a.dish_id.localeCompare(b.dish_id)).map((l) => (l.for_user_ids?.length ? [l.dish_id, l.quantity, [...l.for_user_ids].sort()] : [l.dish_id, l.quantity]))]);
  return createHash("sha256").update(canonical).digest("hex");
}

/** Locks (creating if needed) the user's cart row for the rest of the transaction. */
export async function lockCart(q: Queryable, userId: string) {
  await q.query(`INSERT INTO carts (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING`, [userId]);
  const [cart] = await q.query<{ user_id: string; restaurant_id: string | null; version: number }>(
    `SELECT * FROM carts WHERE user_id=$1 FOR UPDATE`, [userId]);
  const lines = await q.query<CartLine>(`SELECT dish_id, quantity, for_user_ids FROM cart_items WHERE user_id=$1 ORDER BY added_at`, [userId]);
  return { cart, lines };
}

/** Reads, prices and validates a cart from fresh rows. Used by view, preview and place. */
/** Why a restaurant can't deliver here: another city, or beyond the delivery radius from this address. */
function notDeliverable(name: string, user: UserProfile, distanceKm: number | null): string {
  return distanceKm != null && distanceKm > DELIVERY.maxDistanceKm
    ? `${name} does not deliver to ${user.address || user.city}: it is ${distanceKm.toFixed(1)} km away, beyond the ${DELIVERY.maxDistanceKm} km delivery radius`
    : `${name} does not deliver to ${user.city}`;
}

export async function priceCart(q: Queryable, user: UserProfile, version: number, restaurantId: string | null, lines: CartLine[]): Promise<PricedCart> {
  const { dishes, restaurants } = await CatalogService.loadForOrder(q, lines.map((l) => l.dish_id));
  const restaurant = restaurantId ? restaurants.get(restaurantId) ?? null : null;
  const problems: string[] = [];
  const items: CartView["items"] = [];
  const full: PricedCart["lines"] = [];
  // Group-order lines are checked against the profile of each person they are for, read fresh.
  const memberIds = [...new Set(lines.flatMap((l) => l.for_user_ids ?? []))].filter((id) => id !== user.id);
  const members = new Map<string, Pick<UserProfile, "name" | "diet" | "allergens">>([[user.id, user]]);
  if (memberIds.length) for (const m of await q.query(`SELECT id, name, diet, allergens FROM users WHERE id = ANY($1::uuid[])`, [memberIds])) members.set(m.id, m);
  for (const l of lines) {
    const d = dishes.get(l.dish_id);
    if (!d) { problems.push(`Dish ${l.dish_id} no longer exists`); continue; }
    const forIds = l.for_user_ids?.length ? l.for_user_ids : [user.id];
    const reasons: string[] = [];
    for (const id of forIds) {
      const who = members.get(id);
      if (!who) { reasons.push(`${d.name} was added by a group member whose account no longer exists`); continue; }
      const v = evaluateDish(d, who);
      reasons.push(...v.violations.map((x) => (id === user.id ? x.message : `For ${firstName(who.name)}: ${x.message}`)));
    }
    const forNames = l.for_user_ids?.length ? forIds.map((id) => (id === user.id ? "you" : firstName(members.get(id)?.name ?? "a friend"))) : undefined;
    if (!d.is_available) reasons.push(`${d.name} is currently unavailable`);
    problems.push(...reasons);
    items.push({ dish_id: d.id, name: sanitizeName(d.name), unit_price: d.price, quantity: l.quantity, line_total: d.price * l.quantity, diet_type: d.diet_type, spice_level: d.spice_level, safe_for_you: reasons.length === 0, blocked_reasons: reasons, ...(forNames ? { for_names: forNames } : {}) });
    full.push({ dish: d, quantity: l.quantity, ...(forNames ? { for_names: forNames, for_self: forIds.includes(user.id) } : {}) });
  }
  const subtotal = items.reduce((s, i) => s + i.line_total, 0);
  let distance: number | null = null;
  let eta: number | null = null;
  let price = priceOrder(subtotal, 0);
  if (restaurant && items.length) {
    const travel = estimateTravel(restaurant, user);
    distance = travel.distance_km;
    const prep = Math.max(...full.map((x) => x.dish.prep_minutes));
    eta = etaMinutes(prep, travel.travel_minutes);
    price = priceOrder(subtotal, travel.distance_km);
    if (!isOpenNow(restaurant)) problems.push(`${restaurant.name} is closed and cannot take orders right now`);
    if (!travel.deliverable) problems.push(notDeliverable(restaurant.name, user, travel.distance_km));
  }
  const amount = checkAmount(price.total, user.default_budget);
  const view: CartView = {
    cart_version: version,
    restaurant: restaurant ? { restaurant_id: restaurant.id, name: sanitizeName(restaurant.name), is_open: isOpenNow(restaurant), city: restaurant.city } : null,
    items,
    item_count: items.reduce((s, i) => s + i.quantity, 0),
    ...price,
    distance_km: distance,
    eta_minutes: eta,
    budget: { profile_budget: user.default_budget, exceeds_profile_budget: amount.exceeds_profile_budget, exceeds_high_value_threshold: amount.exceeds_high_value_threshold },
    valid_for_checkout: items.length > 0 && problems.length === 0,
    problems,
  };
  return { version, lines: full, restaurant, problems, hash: cartHash(user.id, restaurantId, lines), view };
}

export interface AddToCartInput {
  dish_id: string;
  quantity?: number;
  mode?: "add" | "set";
  replace_cart?: boolean;
}

export class CartService {
  constructor(private db: Db, private bus: EventBus) {}

  async view(user: UserProfile): Promise<CartView> {
    return this.db.tx(async (q) => {
      const { cart, lines } = await lockCart(q, user.id);
      return (await priceCart(q, user, cart.version, cart.restaurant_id, lines)).view;
    });
  }

  /**
   * add (default): adds quantity to what is in the cart.
   * set: sets the exact quantity; 0 removes the dish.
   * Every addition is checked against diet, allergens, availability and opening hours.
   */
  async add(user: UserProfile, input: AddToCartInput, source = "api") {
    const mode = input.mode ?? "add";
    const qty = input.quantity ?? 1;
    if (!Number.isInteger(qty) || qty < 0) throw new DomainError("VALIDATION_ERROR", "quantity must be a whole number ≥ 0");
    if (mode === "add" && qty === 0) throw new DomainError("VALIDATION_ERROR", "quantity must be at least 1 when adding; use mode 'set' with 0 to remove");

    const result = await this.db.tx(async (q) => {
      const { cart, lines } = await lockCart(q, user.id);
      const existing = lines.find((l) => l.dish_id === input.dish_id);
      const newQty = mode === "set" ? qty : (existing?.quantity ?? 0) + qty;
      let change: string;

      if (newQty === 0) {
        if (!existing) throw new DomainError("NOT_FOUND", `Dish ${input.dish_id} is not in the cart`);
        await q.query(`DELETE FROM cart_items WHERE user_id=$1 AND dish_id=$2`, [user.id, input.dish_id]);
        change = `Removed ${input.dish_id}`;
      } else {
        if (newQty > MAX_QTY_PER_ITEM) throw new DomainError("QUANTITY_LIMIT", `At most ${MAX_QTY_PER_ITEM} of one dish per order`);
        const { dishes, restaurants } = await CatalogService.loadForOrder(q, [input.dish_id]);
        const dish = dishes.get(input.dish_id);
        if (!dish) throw new DomainError("NOT_FOUND", `No dish with id ${input.dish_id}`);
        const restaurant = restaurants.get(dish.restaurant_id)!;
        if (!dish.is_available) throw new DomainError("DISH_UNAVAILABLE", `${dish.name} is currently unavailable`);
        if (!isOpenNow(restaurant)) throw new DomainError("RESTAURANT_CLOSED", `${restaurant.name} is closed and cannot take orders right now`);
        { const tr = estimateTravel(restaurant, user); if (!tr.deliverable) throw new DomainError("RESTAURANT_NOT_DELIVERABLE", notDeliverable(restaurant.name, user, tr.distance_km)); }
        const verdict = evaluateDish(dish, user);
        if (!verdict.safe) {
          const allergen = verdict.violations.find((v) => v.code === "ALLERGEN_VIOLATION");
          throw new DomainError(allergen ? "ALLERGEN_VIOLATION" : "DIET_VIOLATION", `Not added: ${verdict.violations.map((v) => v.message).join("; ")}`, { violations: verdict.violations });
        }
        const otherRestaurant = cart.restaurant_id && cart.restaurant_id !== dish.restaurant_id && lines.length > 0;
        if (otherRestaurant && !input.replace_cart) {
          throw new DomainError("CART_RESTAURANT_MISMATCH", "The cart has dishes from another restaurant. Ask the user, then call add_to_cart with replace_cart=true to start a new cart.", { cart_restaurant_id: cart.restaurant_id });
        }
        if (otherRestaurant || (input.replace_cart && lines.length)) {
          await q.query(`DELETE FROM cart_items WHERE user_id=$1`, [user.id]);
        }
        // If the line came from a group order, the owner adding to it makes it theirs too.
        await q.query(
          `INSERT INTO cart_items (user_id, dish_id, quantity) VALUES ($1,$2,$3)
           ON CONFLICT (user_id, dish_id) DO UPDATE SET quantity=EXCLUDED.quantity,
             for_user_ids = CASE WHEN cart_items.for_user_ids IS NULL THEN NULL ELSE array_append(array_remove(cart_items.for_user_ids, $1::uuid), $1::uuid) END`,
          [user.id, dish.id, newQty],
        );
        await q.query(`UPDATE carts SET restaurant_id=$2 WHERE user_id=$1`, [user.id, dish.restaurant_id]);
        change = `${dish.name} × ${newQty}`;
      }
      const [{ count }] = await q.query<{ count: number }>(`SELECT count(*)::int AS count FROM cart_items WHERE user_id=$1`, [user.id]);
      const [updated] = await q.query<{ version: number; restaurant_id: string | null }>(
        `UPDATE carts SET version=version+1, updated_at=now(), restaurant_id = CASE WHEN $2::int = 0 THEN NULL ELSE restaurant_id END
         WHERE user_id=$1 RETURNING version, restaurant_id`, [user.id, count]);
      const fresh = await q.query<CartLine>(`SELECT dish_id, quantity, for_user_ids FROM cart_items WHERE user_id=$1 ORDER BY added_at`, [user.id]);
      const priced = await priceCart(q, user, updated.version, updated.restaurant_id, fresh);
      return { change, cart: priced.view };
    });
    this.bus.emit({ type: "cart.updated", user_id: user.id, cart_version: result.cart.cart_version, source });
    const warnings: string[] = [];
    if (result.cart.budget.exceeds_profile_budget) warnings.push(`Cart total ₹${result.cart.total} is above the user's budget of ₹${user.default_budget}. Tell the user before going further.`);
    if (result.cart.budget.exceeds_high_value_threshold) warnings.push(`Cart total ₹${result.cart.total} is above ₹2000; the user must re-confirm the amount before ordering.`);
    return { ...result, warnings };
  }

  async clear(user: UserProfile, source = "api") {
    const view = await this.db.tx(async (q) => {
      await lockCart(q, user.id);
      await q.query(`DELETE FROM cart_items WHERE user_id=$1`, [user.id]);
      const [c] = await q.query<{ version: number }>(`UPDATE carts SET version=version+1, restaurant_id=NULL, updated_at=now() WHERE user_id=$1 RETURNING version`, [user.id]);
      return (await priceCart(q, user, c.version, null, [])).view;
    });
    this.bus.emit({ type: "cart.updated", user_id: user.id, cart_version: view.cart_version, source });
    return view;
  }
}

export const firstName = (name: string) => sanitizeName(name).split(/\s+/)[0] || "Friend";
