/**
 * Group orders (bonus). A host opens a group at one restaurant and shares an
 * invite code. Each friend signs in with their own Twiggy account and adds
 * dishes; every dish is checked against the profile of the person who added it
 * (their diet and allergens, not the host's). The host then moves the group into
 * their cart and orders through the normal preview -> confirm path, which
 * re-checks each line against the profiles of the people it is for.
 */
import { randomBytes } from "node:crypto";
import type { Db } from "../db/db.js";
import { DomainError } from "../domain/errors.js";
import { estimateTravel } from "../domain/geo.js";
import { evaluateDish } from "../domain/policy.js";
import { priceOrder } from "../domain/pricing.js";
import type { UserProfile } from "../domain/types.js";
import { sanitizeName } from "../domain/untrusted.js";
import { firstName, lockCart, MAX_QTY_PER_ITEM, priceCart } from "./cart.js";
import { CatalogService, isOpenNow } from "./catalog.js";
import type { EventBus } from "./events.js";

export const GROUP_TTL_HOURS = 4;
export const GROUP_MAX_MEMBERS = 12;
// Unambiguous alphabet (no 0/O, 1/I/L): 8 chars = 40 bits, enough for a short-lived invite.
const ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
export const newGroupCode = () => [...randomBytes(8)].map((b) => ALPHABET[b % ALPHABET.length]).join("");

export class GroupService {
  constructor(private db: Db, private bus: EventBus, private catalog: CatalogService) {}

  async create(host: UserProfile, restaurantId: string) {
    const r = await this.catalog.getRestaurant(restaurantId);
    if (!r) throw new DomainError("NOT_FOUND", `No restaurant with id ${restaurantId}`);
    if (!isOpenNow(r)) throw new DomainError("RESTAURANT_CLOSED", `${r.name} is closed and cannot take orders right now`);
    if (!estimateTravel(r, host).deliverable) throw new DomainError("RESTAURANT_NOT_DELIVERABLE", `${r.name} does not deliver to ${host.city}`);
    const id = `grp_${randomBytes(6).toString("hex")}`;
    const code = newGroupCode();
    await this.db.query(
      `INSERT INTO group_orders (id, code, host_user_id, restaurant_id, expires_at) VALUES ($1,$2,$3,$4, now() + make_interval(hours => $5))`,
      [id, code, host.id, restaurantId, GROUP_TTL_HOURS]);
    return this.view(host, code);
  }

  private async load(code: string) {
    const [g] = await this.db.query(
      `SELECT g.*, u.name AS host_name, u.city AS host_city, u.lat AS host_lat, u.lng AS host_lng
       FROM group_orders g JOIN users u ON u.id=g.host_user_id WHERE g.code=$1`, [String(code).toUpperCase().trim()]);
    if (!g) throw new DomainError("NOT_FOUND", "No group order with that code");
    return g;
  }

  /** Anyone signed in with the code can see the group; names are first names only. */
  async view(user: UserProfile, code: string) {
    const g = await this.load(code);
    const expired = new Date(g.expires_at).getTime() <= Date.now();
    const rows = await this.db.query(
      `SELECT i.user_id, i.dish_id, i.quantity, u.name AS member_name, d.name AS dish_name, d.price, d.diet_type, d.spice_level
       FROM group_order_items i JOIN users u ON u.id=i.user_id JOIN dishes d ON d.id=i.dish_id
       WHERE i.group_id=$1 ORDER BY i.added_at`, [g.id]);
    const byMember = new Map<string, { name: string; is_you: boolean; is_host: boolean; items: any[]; subtotal: number }>();
    for (const r of rows) {
      if (!byMember.has(r.user_id)) byMember.set(r.user_id, { name: firstName(r.member_name), is_you: r.user_id === user.id, is_host: r.user_id === g.host_user_id, items: [], subtotal: 0 });
      const m = byMember.get(r.user_id)!;
      m.items.push({ dish_id: r.dish_id, name: sanitizeName(r.dish_name), unit_price: r.price, quantity: r.quantity, line_total: r.price * r.quantity, diet_type: r.diet_type, spice_level: r.spice_level });
      m.subtotal += r.price * r.quantity;
    }
    const subtotal = [...byMember.values()].reduce((s, m) => s + m.subtotal, 0);
    const restaurant = (await this.catalog.getRestaurant(g.restaurant_id))!;
    const travel = estimateTravel(restaurant, { city: g.host_city, lat: g.host_lat, lng: g.host_lng } as UserProfile);
    const price = priceOrder(subtotal, travel.distance_km);
    const fees = price.total - subtotal;
    // Split: each member pays their dishes plus a share of fees and taxes in proportion to their dishes.
    const members = [...byMember.values()].map((m) => ({ ...m, share: subtotal ? Math.round(m.subtotal + (fees * m.subtotal) / subtotal) : 0 }));
    return {
      group_id: g.id,
      code: g.code,
      status: expired && g.status === "open" ? "expired" : g.status,
      is_host: g.host_user_id === user.id,
      host_name: firstName(g.host_name),
      restaurant: { restaurant_id: restaurant.id, name: sanitizeName(restaurant.name), is_open: isOpenNow(restaurant), city: restaurant.city },
      expires_at: new Date(g.expires_at).toISOString(),
      order_id: g.order_id,
      members,
      item_count: rows.reduce((s, r) => s + r.quantity, 0),
      estimate: { ...price, delivery_to: `${firstName(g.host_name)}'s address` },
      note: "Each person's dishes are checked against their own diet and allergens. The host reviews and confirms the final order.",
    };
  }

  /** Sets a member's quantity for one dish (0 removes it). Checked against the member's own profile. */
  async setItem(member: UserProfile, code: string, input: { dish_id: string; quantity: number }) {
    const qty = Number(input.quantity);
    if (!Number.isInteger(qty) || qty < 0 || qty > MAX_QTY_PER_ITEM) throw new DomainError("VALIDATION_ERROR", `quantity must be a whole number from 0 to ${MAX_QTY_PER_ITEM}`);
    await this.db.tx(async (q) => {
      const [g] = await q.query(`SELECT * FROM group_orders WHERE code=$1 FOR UPDATE`, [String(code).toUpperCase().trim()]);
      if (!g) throw new DomainError("NOT_FOUND", "No group order with that code");
      if (g.status !== "open" || new Date(g.expires_at).getTime() <= Date.now()) throw new DomainError("GROUP_CLOSED", "This group order is no longer taking dishes.");
      if (qty === 0) {
        await q.query(`DELETE FROM group_order_items WHERE group_id=$1 AND user_id=$2 AND dish_id=$3`, [g.id, member.id, input.dish_id]);
        return;
      }
      const { dishes } = await CatalogService.loadForOrder(q, [input.dish_id]);
      const dish = dishes.get(input.dish_id);
      if (!dish || dish.restaurant_id !== g.restaurant_id) throw new DomainError("NOT_FOUND", "That dish is not on this restaurant's menu");
      if (!dish.is_available) throw new DomainError("DISH_UNAVAILABLE", `${dish.name} is currently unavailable`);
      const verdict = evaluateDish(dish, member);
      if (!verdict.safe) {
        const allergen = verdict.violations.some((v) => v.code === "ALLERGEN_VIOLATION");
        throw new DomainError(allergen ? "ALLERGEN_VIOLATION" : "DIET_VIOLATION", `Not added: ${verdict.violations.map((v) => v.message).join("; ")}`, { violations: verdict.violations });
      }
      const [{ n }] = await q.query(`SELECT count(DISTINCT user_id)::int AS n FROM group_order_items WHERE group_id=$1 AND user_id <> $2`, [g.id, member.id]);
      if (n >= GROUP_MAX_MEMBERS) throw new DomainError("GROUP_FULL", `A group order holds at most ${GROUP_MAX_MEMBERS} people.`);
      await q.query(
        `INSERT INTO group_order_items (group_id, user_id, dish_id, quantity) VALUES ($1,$2,$3,$4)
         ON CONFLICT (group_id, user_id, dish_id) DO UPDATE SET quantity=EXCLUDED.quantity`, [g.id, member.id, dish.id, qty]);
    });
    return this.view(member, code);
  }

  /**
   * Host only: replaces the host's cart with the group's dishes, each line tagged
   * with who it is for, and closes the group to new dishes. Ordering then goes
   * through preview_order / place_order like any cart.
   */
  async moveToCart(host: UserProfile, code: string) {
    const view = await this.db.tx(async (q) => {
      const [g] = await q.query(`SELECT * FROM group_orders WHERE code=$1 FOR UPDATE`, [String(code).toUpperCase().trim()]);
      if (!g) throw new DomainError("NOT_FOUND", "No group order with that code");
      if (g.host_user_id !== host.id) throw new DomainError("FORBIDDEN", "Only the host can check out a group order.");
      if (g.status !== "open") throw new DomainError("GROUP_CLOSED", `This group order is already ${g.status.replace("_", " ")}.`);
      const lines = await q.query<{ dish_id: string; quantity: number; for_user_ids: string[] }>(
        `SELECT dish_id, sum(quantity)::int AS quantity, array_agg(DISTINCT user_id) AS for_user_ids
         FROM group_order_items WHERE group_id=$1 GROUP BY dish_id ORDER BY min(added_at)`, [g.id]);
      if (!lines.length) throw new DomainError("CART_EMPTY", "Nobody has added a dish yet.");
      if (lines.some((l) => l.quantity > MAX_QTY_PER_ITEM)) throw new DomainError("QUANTITY_LIMIT", `At most ${MAX_QTY_PER_ITEM} of one dish per order; ask the group to trim it.`);
      await lockCart(q, host.id);
      await q.query(`DELETE FROM cart_items WHERE user_id=$1`, [host.id]);
      for (const l of lines) {
        await q.query(`INSERT INTO cart_items (user_id, dish_id, quantity, for_user_ids) VALUES ($1,$2,$3,$4::uuid[])`, [host.id, l.dish_id, l.quantity, l.for_user_ids]);
      }
      const [c] = await q.query<{ version: number }>(`UPDATE carts SET restaurant_id=$2, version=version+1, updated_at=now() WHERE user_id=$1 RETURNING version`, [host.id, g.restaurant_id]);
      await q.query(`UPDATE group_orders SET status='in_cart' WHERE id=$1`, [g.id]);
      const fresh = await q.query(`SELECT dish_id, quantity, for_user_ids FROM cart_items WHERE user_id=$1 ORDER BY added_at`, [host.id]);
      return (await priceCart(q, host, c.version, g.restaurant_id, fresh)).view;
    });
    this.bus.emit({ type: "cart.updated", user_id: host.id, cart_version: view.cart_version, source: "group_order" });
    return view;
  }

  async cancel(host: UserProfile, code: string) {
    const g = await this.load(code);
    if (g.host_user_id !== host.id) throw new DomainError("FORBIDDEN", "Only the host can cancel a group order.");
    if (g.status === "ordered") throw new DomainError("GROUP_CLOSED", "This group order was already placed; cancel the order instead.");
    await this.db.query(`UPDATE group_orders SET status='cancelled' WHERE id=$1`, [g.id]);
    return this.view(host, code);
  }

  async listMine(user: UserProfile) {
    const rows = await this.db.query(
      `SELECT DISTINCT g.code, g.created_at FROM group_orders g LEFT JOIN group_order_items i ON i.group_id=g.id
       WHERE (g.host_user_id=$1 OR i.user_id=$1) AND g.created_at > now() - interval '2 days' ORDER BY g.created_at DESC LIMIT 10`, [user.id]);
    return Promise.all(rows.map((r) => this.view(user, r.code)));
  }
}
