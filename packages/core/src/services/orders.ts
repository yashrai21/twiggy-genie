import { randomBytes } from "node:crypto";
import type { Db } from "../db/db.js";
import { DomainError } from "../domain/errors.js";
import { ORDER_STATUSES, type OrderStatus, type UserProfile } from "../domain/types.js";
import { sanitizeUntrusted } from "../domain/untrusted.js";
import type { EventBus } from "./events.js";

export const newOrderId = () => `ord_${randomBytes(8).toString("hex")}`;

export const CANCELLABLE: OrderStatus[] = ["PLACED", "ACCEPTED"];

/** Simulator clock: 1 = real time; 0.1 = a 30-minute delivery takes 3 minutes. */
export const timeScale = () => Number(process.env.SIM_TIME_SCALE ?? 0.1);

/**
 * Minutes after placement (real-world scale) at which each status is reached.
 * Accepted after 1 min, cooking from 2 min, rider leaves when the longest
 * dish is ready, delivered at the ETA.
 */
export function statusSchedule(prepMinutes: number, etaMinutes: number): Record<Exclude<OrderStatus, "CANCELLED">, number> {
  const out = Math.max(3, prepMinutes);
  return { PLACED: 0, ACCEPTED: 1, PREPARING: 2, OUT_FOR_DELIVERY: out, DELIVERED: Math.max(out + 1, etaMinutes) };
}

export function expectedStatus(order: { prep_minutes: number; eta_minutes: number; placed_at: Date | string }, now = Date.now()): Exclude<OrderStatus, "CANCELLED"> {
  const elapsedRealMin = (now - new Date(order.placed_at).getTime()) / 60_000 / timeScale();
  const schedule = statusSchedule(order.prep_minutes, order.eta_minutes);
  let s: Exclude<OrderStatus, "CANCELLED"> = "PLACED";
  for (const st of ORDER_STATUSES) if (elapsedRealMin >= schedule[st]) s = st;
  return s;
}

export class OrderService {
  constructor(private db: Db, private bus: EventBus) {}

  private present(o: any, events: any[]) {
    const scale = timeScale();
    const placed = new Date(o.placed_at).getTime();
    const deliverAt = new Date(placed + statusSchedule(o.prep_minutes, o.eta_minutes).DELIVERED * scale * 60_000);
    const active = !["DELIVERED", "CANCELLED"].includes(o.status);
    return {
      order_id: o.id,
      status: o.status as OrderStatus,
      restaurant: { restaurant_id: o.restaurant_id, name: o.restaurant_name },
      items: o.items,
      subtotal: o.subtotal,
      delivery_fee: o.delivery_fee,
      platform_fee: o.platform_fee,
      taxes: o.taxes,
      total: o.total,
      distance_km: Number(o.distance_km),
      eta_minutes: o.eta_minutes,
      prep_minutes: o.prep_minutes,
      travel_minutes: o.travel_minutes,
      placed_at: new Date(o.placed_at).toISOString(),
      estimated_delivery_at: o.status === "CANCELLED" ? null : deliverAt.toISOString(),
      minutes_remaining: active ? Math.max(0, Math.ceil((deliverAt.getTime() - Date.now()) / 60_000)) : 0,
      simulator_time_scale: scale,
      delivery_address: o.delivery_address,
      cancellable: CANCELLABLE.includes(o.status),
      cancel_reason: o.cancel_reason,
      lifecycle: [...ORDER_STATUSES],
      timeline: events.map((e) => ({ status: e.status, at: new Date(e.at).toISOString(), note: e.note })),
      rating: o.rating_stars ? { stars: o.rating_stars, comment: o.rating_comment ?? "" } : null,
      can_rate: o.status === "DELIVERED",
    };
  }

  /** Owner-scoped lookup. Another user's order id is reported as not found. */
  async track(user: UserProfile, orderId?: string) {
    await this.advanceDue();
    const rows = orderId
      ? await this.db.query(`SELECT o.*, r.name AS restaurant_name, rt.stars AS rating_stars, rt.comment AS rating_comment FROM orders o JOIN restaurants r ON r.id=o.restaurant_id LEFT JOIN order_ratings rt ON rt.order_id=o.id WHERE o.id=$1 AND o.user_id=$2`, [orderId, user.id])
      : await this.db.query(`SELECT o.*, r.name AS restaurant_name, rt.stars AS rating_stars, rt.comment AS rating_comment FROM orders o JOIN restaurants r ON r.id=o.restaurant_id LEFT JOIN order_ratings rt ON rt.order_id=o.id WHERE o.user_id=$1 ORDER BY placed_at DESC LIMIT 1`, [user.id]);
    if (!rows.length) throw new DomainError("NOT_FOUND", orderId ? `No order ${orderId} for this account` : "This account has no orders yet");
    const events = await this.db.query(`SELECT status, note, at FROM order_events WHERE order_id=$1 ORDER BY id`, [rows[0].id]);
    return this.present(rows[0], events);
  }

  async list(user: UserProfile, limit = 20) {
    await this.advanceDue();
    const rows = await this.db.query(
      `SELECT o.id, o.status, o.total, o.placed_at, o.items, o.restaurant_id, r.name AS restaurant_name
       FROM orders o JOIN restaurants r ON r.id=o.restaurant_id WHERE o.user_id=$1 ORDER BY placed_at DESC LIMIT $2`, [user.id, limit]);
    return rows.map((o) => ({ order_id: o.id, status: o.status, total: o.total, placed_at: new Date(o.placed_at).toISOString(), restaurant: { restaurant_id: o.restaurant_id, name: o.restaurant_name }, items: o.items }));
  }

  /** Rate a delivered order (1-5 stars, optional comment). Rating again replaces the earlier one. */
  async rate(user: UserProfile, orderId: string, input: { stars?: unknown; comment?: unknown }) {
    const stars = Number(input.stars);
    if (!Number.isInteger(stars) || stars < 1 || stars > 5) throw new DomainError("VALIDATION_ERROR", "stars must be a whole number from 1 to 5");
    const comment = sanitizeUntrusted(typeof input.comment === "string" ? input.comment : "", 500).text;
    await this.advanceDue();
    const [o] = await this.db.query(`SELECT status FROM orders WHERE id=$1 AND user_id=$2`, [orderId, user.id]);
    if (!o) throw new DomainError("NOT_FOUND", `No order ${orderId} for this account`);
    if (o.status !== "DELIVERED") throw new DomainError("ORDER_NOT_DELIVERED", `Order ${orderId} is ${o.status}; you can rate it once it is delivered.`);
    await this.db.query(
      `INSERT INTO order_ratings (order_id, user_id, stars, comment) VALUES ($1,$2,$3,$4)
       ON CONFLICT (order_id) DO UPDATE SET stars=EXCLUDED.stars, comment=EXCLUDED.comment, created_at=now()`, [orderId, user.id, stars, comment]);
    return this.track(user, orderId);
  }

  async cancel(user: UserProfile, orderId: string, reason?: string) {
    await this.advanceDue();
    const status = await this.db.tx(async (q) => {
      const [o] = await q.query(`SELECT id, status FROM orders WHERE id=$1 AND user_id=$2 FOR UPDATE`, [orderId, user.id]);
      if (!o) throw new DomainError("NOT_FOUND", `No order ${orderId} for this account`);
      if (!CANCELLABLE.includes(o.status)) {
        throw new DomainError("ORDER_NOT_CANCELLABLE", `Order ${orderId} is ${o.status}; only PLACED or ACCEPTED orders can be cancelled.`, { status: o.status });
      }
      await q.query(`UPDATE orders SET status='CANCELLED', cancel_reason=$2, updated_at=now() WHERE id=$1`, [orderId, reason ?? "Cancelled by user"]);
      await q.query(`INSERT INTO order_events (order_id,status,note) VALUES ($1,'CANCELLED',$2)`, [orderId, reason ?? "Cancelled by user"]);
      return "CANCELLED";
    });
    this.bus.emit({ type: "order.updated", user_id: user.id, order_id: orderId, status, at: new Date().toISOString() });
    return this.track(user, orderId);
  }

  /**
   * Order simulator: moves every active order forward one step at a time
   * until it reaches the status its clock says it should have. Idempotent and
   * safe to run from several places (ticker, reads) at once.
   */
  async advanceDue(now = Date.now()): Promise<number> {
    const active = await this.db.query(`SELECT id, user_id, status, prep_minutes, eta_minutes, placed_at FROM orders WHERE status NOT IN ('DELIVERED','CANCELLED')`);
    let moved = 0;
    for (const o of active) {
      const target = expectedStatus(o, now);
      let current = o.status as Exclude<OrderStatus, "CANCELLED">;
      while (ORDER_STATUSES.indexOf(current) < ORDER_STATUSES.indexOf(target)) {
        const next = ORDER_STATUSES[ORDER_STATUSES.indexOf(current) + 1];
        const updated = await this.db.query(`UPDATE orders SET status=$3, updated_at=now() WHERE id=$1 AND status=$2 RETURNING id`, [o.id, current, next]);
        if (!updated.length) break; // cancelled or advanced concurrently
        await this.db.query(`INSERT INTO order_events (order_id,status,note) VALUES ($1,$2,$3)`, [o.id, next, NOTES[next]]);
        this.bus.emit({ type: "order.updated", user_id: o.user_id, order_id: o.id, status: next, at: new Date().toISOString() });
        current = next;
        moved++;
      }
    }
    return moved;
  }

  startSimulator(intervalMs = Number(process.env.SIM_TICK_MS ?? 2000)) {
    let running = false;
    const t = setInterval(async () => {
      if (running) return;
      running = true;
      try { await this.advanceDue(); } catch (e) { console.error("simulator tick failed", e); } finally { running = false; }
    }, intervalMs);
    t.unref();
    return () => clearInterval(t);
  }

  /** G2 preference memory: what this user usually orders. */
  async usual(user: UserProfile, limit = 3) {
    const rows = await this.db.query(
      `SELECT o.restaurant_id, r.name AS restaurant_name, item->>'dish_id' AS dish_id, item->>'name' AS dish_name,
              count(*)::int AS times, max(o.placed_at) AS last_at
       FROM orders o JOIN restaurants r ON r.id=o.restaurant_id, jsonb_array_elements(o.items) AS item
       WHERE o.user_id=$1 AND o.status <> 'CANCELLED'
         AND (item->'for_names' IS NULL OR (item->>'for_self')::boolean)  -- a friend's dish in a group order is not your usual
       GROUP BY o.restaurant_id, r.name, item->>'dish_id', item->>'name'
       ORDER BY times DESC, last_at DESC LIMIT $2`, [user.id, limit]);
    return rows.map((r) => ({ restaurant_id: r.restaurant_id, restaurant_name: r.restaurant_name, dish_id: r.dish_id, dish_name: r.dish_name, times_ordered: r.times }));
  }
}

const NOTES: Record<string, string> = {
  ACCEPTED: "Restaurant accepted the order",
  PREPARING: "Kitchen is preparing your food",
  OUT_FOR_DELIVERY: "Rider picked up the order",
  DELIVERED: "Delivered. Enjoy your meal!",
};
