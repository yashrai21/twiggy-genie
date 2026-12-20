import { ClipboardList, RotateCcw, Star } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { OrderTimeline } from "../components/OrderTimeline";
import { DishArt, Empty, ErrorNote, Spinner } from "../components/ui";
import { api, rupees } from "../lib/api";
import { useLive } from "../lib/live";

const STATUS_STYLE: Record<string, string> = {
  PLACED: "bg-blue-50 text-blue-700", ACCEPTED: "bg-blue-50 text-blue-700", PREPARING: "bg-amber-50 text-amber-700",
  OUT_FOR_DELIVERY: "bg-brand-50 text-brand-700", DELIVERED: "bg-green-50 text-green-700", CANCELLED: "bg-stone-100 text-stone-500",
};
export const StatusChip = ({ s }: { s: string }) => <span className={`chip ${STATUS_STYLE[s] ?? ""}`}>{s.replace(/_/g, " ").toLowerCase()}</span>;

export function Orders() {
  const { orderEvent, bumpCart } = useLive();
  const [orders, setOrders] = useState<any[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { api("/api/orders").then((r) => setOrders(r.orders)).catch((e) => setError(e.message)); }, [orderEvent]);
  return (
    <div className="mx-auto max-w-3xl px-4 py-6 sm:px-6">
      <h1 className="text-2xl font-extrabold">Your orders</h1>
      {error && <ErrorNote>{error}</ErrorNote>}
      {!orders && !error && <div className="mt-6"><Spinner label="Loading orders" /></div>}
      {orders?.length === 0 && <Empty icon={<ClipboardList className="h-6 w-6" />} title="No orders yet">Ask Genie for something tasty.</Empty>}
      <div className="mt-5 space-y-3">
        {orders?.map((o) => (
          <Link key={o.order_id} to={`/app/orders/${o.order_id}`} className="card flex items-center gap-4 p-4 transition hover:shadow-md">
            <DishArt name={o.items[0]?.name ?? "food"} />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2"><p className="font-semibold">{o.restaurant.name}</p><StatusChip s={o.status} /></div>
              <p className="truncate text-sm text-stone-500">{o.items.map((i: any) => `${i.quantity}× ${i.name}`).join(", ")}</p>
              <p className="text-xs text-stone-400">{new Date(o.placed_at).toLocaleString()} · {o.order_id}</p>
            </div>
            <span className="font-bold">{rupees(o.total)}</span>
          </Link>
        ))}
      </div>
    </div>
  );
}

export function OrderDetail() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const { orderEvent, bumpCart } = useLive();
  const [order, setOrder] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => { api(`/api/orders/${id}`).then(setOrder).catch((e) => setError(e.message)); }, [id, orderEvent]);
  // Fallback refresh in case the live stream drops.
  useEffect(() => { const t = setInterval(() => api(`/api/orders/${id}`).then(setOrder).catch(() => {}), 15000); return () => clearInterval(t); }, [id]);

  const [notice, setNotice] = useState<string | null>(null);
  const nav = useNavigate();
  const rate = async (stars: number) => {
    try { setOrder(await api(`/api/orders/${id}/rating`, { method: "POST", body: { stars, comment: order?.rating?.comment ?? "" } })); setNotice("Thanks for rating!"); } catch (e: any) { setError(e.message); }
  };
  const reorder = async (replace_cart = false) => {
    setBusy(true);
    try {
      const r = await api(`/api/orders/${id}/reorder`, { method: "POST", body: { replace_cart } });
      bumpCart();
      setNotice(`Added ${r.added.join(", ") || "nothing"} to your cart.${r.skipped.length ? ` Skipped: ${r.skipped.map((s: any) => `${s.name} (${s.reason})`).join("; ")}.` : ""}`);
      if (r.added.length) nav(`/app/restaurants/${order.restaurant.restaurant_id}`);
    } catch (e: any) {
      if (e.code === "CART_RESTAURANT_MISMATCH" && confirm("Your cart has dishes from another restaurant. Replace it with this order?")) { setBusy(false); return reorder(true); }
      setError(e.message);
    } finally { setBusy(false); }
  };
  const cancel = async () => {
    if (!confirm("Cancel this order?")) return;
    setBusy(true);
    try { setOrder(await api(`/api/orders/${id}/cancel`, { method: "POST", body: { reason: "Cancelled from order page" } })); } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };

  if (error && !order) return <div className="p-6"><ErrorNote>{error}</ErrorNote></div>;
  if (!order) return <div className="p-6"><Spinner label="Loading order" /></div>;
  return (
    <div className="mx-auto max-w-3xl px-4 py-6 sm:px-6">
      {params.get("placed") && <div className="mb-4 rounded-2xl bg-green-50 p-4 text-green-800"><p className="font-bold">Order placed! 🎉</p><p className="text-sm">We'll update this page live as it moves.</p></div>}
      <div className="grid gap-4 md:grid-cols-[1fr_280px]">
        <div className="card p-5">
          <div className="flex items-start justify-between">
            <div><h1 className="text-xl font-extrabold">{order.restaurant.name}</h1><p className="text-xs text-stone-500">{order.order_id} · {new Date(order.placed_at).toLocaleString()}</p></div>
            <StatusChip s={order.status} />
          </div>
          {order.status !== "CANCELLED" && order.status !== "DELIVERED" && <p className="mt-3 text-3xl font-extrabold text-brand-600">{order.minutes_remaining} min <span className="text-base font-semibold text-stone-500">to go</span></p>}
          <p className="mt-1 text-xs text-stone-400">ETA {order.eta_minutes} min = {order.prep_minutes} min prep + {order.travel_minutes} min ride ({order.distance_km} km){order.simulator_time_scale !== 1 ? ` · demo clock runs ${Math.round(1 / order.simulator_time_scale)}× faster` : ""}</p>
          <ul className="mt-5 space-y-1.5 text-sm">{order.items.map((i: any) => <li key={i.dish_id} className="flex justify-between"><span>{i.quantity}× {i.name}{i.for_names ? <span className="text-stone-400"> · for {i.for_names.join(", ")}</span> : null}</span><span>{rupees(i.line_total)}</span></li>)}</ul>
          <div className="mt-3 space-y-1 border-t border-stone-200 pt-3 text-sm text-stone-600">
            <div className="flex justify-between"><span>Delivery</span><span>{rupees(order.delivery_fee)}</span></div>
            <div className="flex justify-between"><span>Platform fee + GST</span><span>{rupees(order.platform_fee + order.taxes)}</span></div>
            <div className="flex justify-between text-base font-bold text-ink"><span>Total</span><span>{rupees(order.total)}</span></div>
          </div>
          <p className="mt-3 text-xs text-stone-500">Delivering to {order.delivery_address}</p>
          {error && <div className="mt-3"><ErrorNote>{error}</ErrorNote></div>}
          {notice && <p className="mt-3 rounded-xl bg-green-50 px-3 py-2 text-sm text-green-700">{notice}</p>}
          <div className="mt-4 flex flex-wrap gap-2">
            {order.cancellable && <button className="btn-outline text-red-600" disabled={busy} onClick={cancel}>Cancel order</button>}
            {order.status !== "PLACED" && order.status !== "ACCEPTED" && <button className="btn-outline" disabled={busy} onClick={() => reorder()}><RotateCcw className="h-4 w-4" />Order again</button>}
          </div>
          {order.can_rate && (
            <div className="mt-5 rounded-xl bg-stone-50 p-4">
              <p className="text-sm font-semibold">{order.rating ? "Your rating" : "How was it?"}</p>
              <div className="mt-1 flex gap-1" role="radiogroup" aria-label="Rate this order">
                {[1, 2, 3, 4, 5].map((n) => (
                  <button key={n} role="radio" aria-checked={order.rating?.stars === n} aria-label={`${n} star${n > 1 ? "s" : ""}`} onClick={() => rate(n)} className="p-0.5 transition hover:scale-110">
                    <Star className={`h-7 w-7 ${n <= (order.rating?.stars ?? 0) ? "fill-amber-400 text-amber-400" : "text-stone-300"}`} />
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
        <div className="card p-5"><h2 className="mb-4 font-bold">Live status</h2><OrderTimeline order={order} /></div>
      </div>
      <Link to="/app/orders" className="btn-ghost mt-4">← All orders</Link>
    </div>
  );
}
