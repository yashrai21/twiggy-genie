import { randomBytes } from "node:crypto";
import type { Db } from "../db/db.js";
import { DomainError } from "../domain/errors.js";
import { checkAmount } from "../domain/policy.js";
import type { UserProfile } from "../domain/types.js";
import { lockCart, priceCart, type CartView } from "./cart.js";
import type { EventBus } from "./events.js";
import { CITY_CENTROIDS, cityKey } from "../domain/geo.js";
import type { GeocodeService } from "./geocode.js";
import { newOrderId, OrderService } from "./orders.js";

export const CONFIRMATION_TTL_SECONDS = () => Number(process.env.CONFIRMATION_TTL_SECONDS ?? 300);

export interface OrderPreview {
  confirmation_id: string;
  expires_at: string;
  expires_in_seconds: number;
  restaurant: CartView["restaurant"];
  items: CartView["items"];
  subtotal: number;
  delivery_fee: number;
  platform_fee: number;
  taxes: number;
  total: number;
  distance_km: number | null;
  eta_minutes: number | null;
  delivery_address: string;
  /** "address": fee and ETA use the address's place on the map; "city_centre": it couldn't be found, so the city centre is used. */
  delivery_location: "address" | "city_centre";
  requires_amount_reconfirmation: boolean;
  amount_reasons: string[];
  instructions: string;
}

/**
 * The confirmation id is the only key that can turn a cart into an order.
 * It is random (144 bits), bound to one user and one exact cart version,
 * expires after a few minutes, is single-use, and is superseded by any newer
 * preview. place_order checks all of this inside one database transaction.
 */
export class CheckoutService {
  constructor(private db: Db, private bus: EventBus, private orders: OrderService, private geocoder?: GeocodeService) {}

  /** Where this order goes: the profile address, or one given for this order ("deliver to my office"). */
  private async destination(user: UserProfile, deliveryAddress?: string | null): Promise<{ to: UserProfile; location: "address" | "city_centre" }> {
    const addr = deliveryAddress?.replace(/[\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim();
    const centre = CITY_CENTROIDS[cityKey(user.city)];
    if (!addr || addr === user.address) {
      const atCentre = !centre || user.lat == null || (Math.abs(user.lat - centre.lat) < 1e-6 && Math.abs((user.lng ?? 0) - centre.lng) < 1e-6);
      return { to: user, location: atCentre ? "city_centre" : "address" };
    }
    if (addr.length < 5 || addr.length > 200) throw new DomainError("VALIDATION_ERROR", "The delivery address should be 5 to 200 characters.");
    const loc = this.geocoder ? await this.geocoder.locate(addr, user.city) : null;
    return { to: { ...user, address: addr, lat: loc?.lat ?? centre?.lat ?? user.lat, lng: loc?.lng ?? centre?.lng ?? user.lng }, location: loc?.basis ?? "city_centre" };
  }

  async preview(user: UserProfile, opts: { delivery_address?: string | null } = {}): Promise<OrderPreview> {
    const dest = await this.destination(user, opts.delivery_address);
    const profileUser = user;
    user = dest.to;
    return this.db.tx(async (q) => {
      const { cart, lines } = await lockCart(q, user.id);
      if (!lines.length) throw new DomainError("CART_EMPTY", "The cart is empty. Add dishes with add_to_cart first.");
      const priced = await priceCart(q, user, cart.version, cart.restaurant_id, lines);
      if (priced.problems.length) {
        throw new DomainError(firstCode(priced.problems), `Cannot preview this order: ${priced.problems.join("; ")}`, { problems: priced.problems });
      }
      const v = priced.view;
      const amount = checkAmount(v.total, user.default_budget);
      const id = `cnf_${randomBytes(18).toString("base64url")}`;
      const ttl = CONFIRMATION_TTL_SECONDS();
      const expires = new Date(Date.now() + ttl * 1000);
      const preview: OrderPreview = {
        confirmation_id: id,
        expires_at: expires.toISOString(),
        expires_in_seconds: ttl,
        restaurant: v.restaurant,
        items: v.items,
        subtotal: v.subtotal,
        delivery_fee: v.delivery_fee,
        platform_fee: v.platform_fee,
        taxes: v.taxes,
        total: v.total,
        distance_km: v.distance_km,
        eta_minutes: v.eta_minutes,
        delivery_address: user.address || user.city,
        delivery_location: dest.location,
        requires_amount_reconfirmation: amount.requires_amount_reconfirmation,
        amount_reasons: amount.reasons,
        instructions: amount.requires_amount_reconfirmation
          ? `Show this preview to the user and state the total ₹${v.total}. ${amount.reasons.join(" ")} Only if the user explicitly agrees to this amount, call place_order with this confirmation_id and acknowledged_total=${v.total}.`
          : "Show this preview to the user and wait for an explicit yes. Then call place_order with this confirmation_id. Any cart change invalidates it.",
      };
      // Only the newest preview is ever valid.
      await q.query(`UPDATE confirmations SET superseded_at=now() WHERE user_id=$1 AND used_at IS NULL AND superseded_at IS NULL`, [user.id]);
      // The place on the map is stored with the confirmation, so place_order prices and delivers exactly what was previewed.
      const stored = { ...preview, delivery_point: { lat: user.lat, lng: user.lng }, profile_address: profileUser.address };
      await q.query(
        `INSERT INTO confirmations (id,user_id,cart_version,cart_hash,total,requires_amount_ack,preview,expires_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [id, user.id, cart.version, priced.hash, v.total, amount.requires_amount_reconfirmation, JSON.stringify(stored), expires],
      );
      return preview;
    });
  }

  async place(user: UserProfile, input: { confirmation_id: string; acknowledged_total?: number | null }) {
    const order = await this.db.tx(async (q) => {
      const [conf] = await q.query(`SELECT * FROM confirmations WHERE id=$1 FOR UPDATE`, [input.confirmation_id]);
      // Same message for "does not exist" and "belongs to someone else": never leak other users' ids.
      if (!conf || conf.user_id !== user.id) {
        throw new DomainError("CONFIRMATION_INVALID", "This confirmation id is not valid. Call preview_order to get one, show it to the user, and wait for their yes.");
      }
      if (conf.used_at) {
        const [o] = await q.query(`SELECT id FROM orders WHERE confirmation_id=$1`, [conf.id]);
        throw new DomainError("CONFIRMATION_USED", `This confirmation was already used for order ${o?.id}. No new order was placed.`, { order_id: o?.id });
      }
      if (conf.superseded_at) throw new DomainError("CONFIRMATION_STALE", "A newer preview replaced this confirmation. Use the latest confirmation id, or call preview_order again.");
      if (new Date(conf.expires_at).getTime() <= Date.now()) {
        throw new DomainError("CONFIRMATION_EXPIRED", "This confirmation has expired. Call preview_order again and re-confirm with the user.");
      }

      // Deliver where the preview said, priced from that place.
      const pv = typeof conf.preview === "string" ? JSON.parse(conf.preview) : conf.preview;
      user = { ...user, address: pv?.delivery_address ?? user.address, lat: pv?.delivery_point?.lat ?? user.lat, lng: pv?.delivery_point?.lng ?? user.lng };
      const { cart, lines } = await lockCart(q, user.id);
      const priced = await priceCart(q, user, cart.version, cart.restaurant_id, lines);
      if (cart.version !== conf.cart_version || priced.hash !== conf.cart_hash) {
        throw new DomainError("CONFIRMATION_STALE", "The cart changed after this preview, so the confirmation is void. Call preview_order again and show the user the new preview.");
      }
      if (!lines.length) throw new DomainError("CART_EMPTY", "The cart is empty.");
      // Re-run every rule: the restaurant may have closed or a dish sold out since the preview.
      if (priced.problems.length) throw new DomainError(firstCode(priced.problems), `Order blocked: ${priced.problems.join("; ")}`, { problems: priced.problems });
      const v = priced.view;
      if (v.total !== conf.total) {
        throw new DomainError("CONFIRMATION_STALE", `Prices changed since the preview (₹${conf.total} → ₹${v.total}). Call preview_order again.`);
      }
      const amount = checkAmount(v.total, user.default_budget);
      if (amount.requires_amount_reconfirmation && input.acknowledged_total !== v.total) {
        throw new DomainError("AMOUNT_RECONFIRMATION_REQUIRED", `${amount.reasons.join(" ")} Ask the user to confirm ₹${v.total} explicitly, then call place_order again with acknowledged_total=${v.total}.`, { total: v.total });
      }

      const prep = Math.max(...priced.lines.map((l) => l.dish.prep_minutes));
      const orderId = newOrderId();
      const items = priced.lines.map((l) => ({ dish_id: l.dish.id, name: l.dish.name, unit_price: l.dish.price, quantity: l.quantity, line_total: l.dish.price * l.quantity, diet_type: l.dish.diet_type, allergens: l.dish.allergens, ...(l.for_names ? { for_names: l.for_names, for_self: l.for_self } : {}) }));
      await q.query(
        `INSERT INTO orders (id,user_id,restaurant_id,confirmation_id,status,items,subtotal,delivery_fee,platform_fee,taxes,total,distance_km,prep_minutes,travel_minutes,eta_minutes,delivery_address)
         VALUES ($1,$2,$3,$4,'PLACED',$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
        [orderId, user.id, cart.restaurant_id, conf.id, JSON.stringify(items), v.subtotal, v.delivery_fee, v.platform_fee, v.taxes, v.total,
         v.distance_km ?? 0, prep, (v.eta_minutes ?? prep) - prep, v.eta_minutes ?? prep, user.address || user.city],
      );
      await q.query(`INSERT INTO order_events (order_id,status,note) VALUES ($1,'PLACED','Order placed')`, [orderId]);
      if (lines.some((l) => l.for_user_ids?.length)) {
        await q.query(`UPDATE group_orders SET status='ordered', order_id=$1 WHERE host_user_id=$2 AND status='in_cart'`, [orderId, user.id]);
      }
      await q.query(`UPDATE confirmations SET used_at=now() WHERE id=$1`, [conf.id]);
      await q.query(`DELETE FROM cart_items WHERE user_id=$1`, [user.id]);
      await q.query(`UPDATE carts SET version=version+1, restaurant_id=NULL, updated_at=now() WHERE user_id=$1`, [user.id]);
      return orderId;
    });
    this.bus.emit({ type: "cart.updated", user_id: user.id, cart_version: -1, source: "place_order" });
    this.bus.emit({ type: "order.updated", user_id: user.id, order_id: order, status: "PLACED", at: new Date().toISOString() });
    return this.orders.track(user, order);
  }
}

function firstCode(problems: string[]) {
  const p = problems.join(" ");
  if (/allergens/.test(p)) return "ALLERGEN_VIOLATION" as const;
  if (/closed/.test(p)) return "RESTAURANT_CLOSED" as const;
  if (/unavailable|no longer exists/.test(p)) return "DISH_UNAVAILABLE" as const;
  if (/does not deliver/.test(p)) return "RESTAURANT_NOT_DELIVERABLE" as const;
  return "DIET_VIOLATION" as const;
}
