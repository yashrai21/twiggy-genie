import { AnimatePresence, motion } from "motion/react";
import { MapPin, Minus, Plus, ShoppingBag, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { api, ApiError, rupees } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useLive } from "../lib/live";
import { DietMark, DishArt, Empty, ErrorNote, Spinner } from "./ui";

/** Live cart. Re-fetches whenever any client (Genie, this page, or an external MCP client) changes the cart. */
export function CartPanel({ compact = false }: { compact?: boolean }) {
  const { cartVersion } = useLive();
  const [cart, setCart] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<any>(null);
  const [flash, setFlash] = useState(false);

  const load = useCallback(async () => {
    try { setCart(await api("/api/cart")); setError(null); } catch (e: any) { setError(e.message); }
  }, []);
  useEffect(() => { load(); }, [load, cartVersion]);
  useEffect(() => { if (cartVersion) { setFlash(true); const t = setTimeout(() => setFlash(false), 700); return () => clearTimeout(t); } }, [cartVersion]);

  const setQty = async (dish_id: string, quantity: number) => {
    setBusy(true);
    try { await api("/api/cart/items", { method: "POST", body: { dish_id, quantity, mode: "set" } }); await load(); }
    catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };
  const checkout = async () => {
    setBusy(true);
    try { setPreview(await api("/api/checkout/preview", { method: "POST" })); setError(null); }
    catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };

  if (!cart) return <div className="p-5">{error ? <ErrorNote>{error}</ErrorNote> : <Spinner label="Loading cart" />}</div>;

  return (
    <div className={`flex h-full flex-col transition ${flash ? "bg-brand-50/60" : ""}`}>
      <div className="flex items-center justify-between border-b border-line px-5 py-4">
        <div className="flex items-center gap-2.5 font-display text-lg font-bold"><span className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-50 text-brand-600"><ShoppingBag className="h-4 w-4" /></span>Your cart</div>
        {cart.items.length > 0 && <span className="chip bg-brand-100 text-brand-700">{cart.item_count} item{cart.item_count === 1 ? "" : "s"}</span>}
      </div>
      {cart.items.length === 0 ? (
        <Empty icon={<ShoppingBag className="h-6 w-6" />} title="Cart is empty">Ask Genie for something, or browse restaurants. Changes from Claude Desktop show up here live.</Empty>
      ) : (
        <>
          <div className="flex-1 space-y-3 overflow-y-auto px-5 py-4">
            <p className="text-sm text-stone-500">From <span className="font-semibold text-ink">{cart.restaurant?.name}</span></p>
            <AnimatePresence initial={false}>
              {cart.items.map((i: any) => (
                <motion.div key={i.dish_id} layout initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, x: 20 }} className="flex items-center gap-3 rounded-xl border border-line bg-surface-2 p-2">
                  <DishArt name={i.name} size="sm" diet={i.diet_type} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5"><DietMark type={i.diet_type} /><p className="truncate text-sm font-semibold">{i.name}</p></div>
                    <p className="text-xs text-stone-500">{rupees(i.unit_price)} each{i.for_names ? ` · for ${i.for_names.join(", ")}` : ""}</p>
                    {!i.safe_for_you && <p className="text-xs text-red-600">{i.blocked_reasons[0]}</p>}
                  </div>
                  {!compact && (
                    <div className="flex items-center rounded-full border border-line bg-surface shadow-card">
                      <button aria-label={`Decrease ${i.name}`} disabled={busy} onClick={() => setQty(i.dish_id, i.quantity - 1)} className="rounded-full p-1.5 text-stone-500 hover:bg-stone-100 hover:text-red-600">{i.quantity === 1 ? <Trash2 className="h-3.5 w-3.5" /> : <Minus className="h-3.5 w-3.5" />}</button>
                      <span className="w-6 text-center text-sm font-semibold">{i.quantity}</span>
                      <button aria-label={`Increase ${i.name}`} disabled={busy} onClick={() => setQty(i.dish_id, i.quantity + 1)} className="rounded-full p-1.5 text-brand-600 hover:bg-brand-50"><Plus className="h-3.5 w-3.5" /></button>
                    </div>
                  )}
                  {compact && <span className="text-sm font-semibold">×{i.quantity}</span>}
                </motion.div>
              ))}
            </AnimatePresence>
          </div>
          <div className="space-y-1.5 border-t border-line bg-surface-2/60 px-5 py-4 text-sm">
            <Row k="Subtotal" v={rupees(cart.subtotal)} />
            <Row k={`Delivery (${cart.distance_km} km)`} v={rupees(cart.delivery_fee)} />
            <Row k="Platform fee + GST" v={rupees(cart.platform_fee + cart.taxes)} />
            <div className="flex items-baseline justify-between border-t border-dashed border-line pt-2.5"><span className="font-bold">Total</span><span className="font-display text-2xl font-bold">{rupees(cart.total)}</span></div>
            {cart.eta_minutes && <p className="text-xs text-stone-500">Arrives in about {cart.eta_minutes} min</p>}
            {cart.budget.exceeds_profile_budget && <p className="text-xs font-medium text-amber-700">Above your budget of {rupees(cart.budget.profile_budget)}</p>}
            {cart.problems.map((p: string) => <p key={p} className="text-xs text-red-600">{p}</p>)}
            {error && <ErrorNote>{error}</ErrorNote>}
            {!compact && <button className="btn-primary mt-2 w-full" disabled={busy || !cart.valid_for_checkout} onClick={checkout}>Review order</button>}
          </div>
        </>
      )}
      <AnimatePresence>{preview && <PreviewModal preview={preview} onClose={() => setPreview(null)} />}</AnimatePresence>
    </div>
  );
}

const Row = ({ k, v }: { k: string; v: string }) => <div className="flex justify-between text-stone-600"><span>{k}</span><span>{v}</span></div>;

/** Same preview -> confirmation id -> place flow as the MCP tools. */
export function PreviewModal({ preview: first, onClose }: { preview: any; onClose: () => void }) {
  const nav = useNavigate();
  const { refresh } = useAuth();
  const [preview, setPreview] = useState<any>(first);
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [addr, setAddr] = useState<string>(first.delivery_address);
  const [save, setSave] = useState(false);
  // A new address means a new preview (fee and ETA are priced from it) and a new confirmation id.
  const changeAddress = async () => {
    setBusy(true);
    try {
      if (save) { await api("/api/me", { method: "PATCH", body: { address: addr.trim() } }); await refresh(); }
      setPreview(await api("/api/checkout/preview", { method: "POST", body: { delivery_address: addr.trim() } }));
      setAck(false); setEditing(false); setError(null);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Could not use that address");
    } finally { setBusy(false); }
  };
  const place = async () => {
    setBusy(true);
    try {
      const order = await api("/api/checkout/place", { method: "POST", body: { confirmation_id: preview.confirmation_id, ...(preview.requires_amount_reconfirmation ? { acknowledged_total: preview.total } : {}) } });
      nav(`/app/orders/${order.order_id}?placed=1`);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Could not place the order");
    } finally { setBusy(false); }
  };
  return (
    <motion.div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-4 backdrop-blur-sm sm:items-center" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose}>
      <motion.div role="dialog" aria-modal aria-label="Order preview" className="card w-full max-w-md p-6 shadow-lift" initial={{ y: 30, scale: 0.97 }} animate={{ y: 0, scale: 1 }} exit={{ y: 30, scale: 0.97 }} onClick={(e) => e.stopPropagation()}>
        <div className="mb-4 flex items-start justify-between">
          <div><h2 className="text-2xl font-bold">Confirm your order</h2><p className="text-sm text-stone-500">{preview.restaurant.name} · ~{preview.eta_minutes} min</p></div>
          <button aria-label="Close" className="btn-ghost p-1.5" onClick={onClose}><X className="h-4 w-4" /></button>
        </div>
        <ul className="mb-4 space-y-1.5 text-sm">{preview.items.map((i: any) => <li key={i.dish_id} className="flex justify-between"><span>{i.quantity}× {i.name}{i.for_names ? <span className="text-stone-400"> · for {i.for_names.join(", ")}</span> : null}</span><span>{rupees(i.line_total)}</span></li>)}</ul>
        <div className="space-y-1 border-t border-line pt-3 text-sm">
          <Row k="Subtotal" v={rupees(preview.subtotal)} />
          <Row k="Delivery" v={rupees(preview.delivery_fee)} />
          <Row k="Platform fee + GST" v={rupees(preview.platform_fee + preview.taxes)} />
          <div className="flex items-baseline justify-between border-t border-dashed border-line pt-2.5"><span className="font-bold">Total</span><span className="font-display text-2xl font-bold">{rupees(preview.total)}</span></div>
          {editing ? (
            <div className="space-y-2 pt-2">
              <label className="text-xs font-semibold text-stone-500" htmlFor="deliver-to">Deliver to</label>
              <input id="deliver-to" className="input" value={addr} maxLength={200} onChange={(e) => setAddr(e.target.value)} placeholder="Flat, street, area" autoFocus />
              <label className="flex items-center gap-2 text-xs text-stone-500"><input type="checkbox" checked={save} onChange={(e) => setSave(e.target.checked)} />Also save as my default address</label>
              <div className="flex gap-2">
                <button className="btn-primary px-3 py-1.5 text-sm" disabled={busy || addr.trim().length < 5} onClick={changeAddress}>Use this address</button>
                <button className="btn-ghost px-3 py-1.5 text-sm" onClick={() => { setEditing(false); setAddr(preview.delivery_address); }}>Cancel</button>
              </div>
            </div>
          ) : (
            <p className="flex items-center gap-2 pt-1 text-xs text-stone-500" data-testid="deliver-to">
              <MapPin className="h-3.5 w-3.5 shrink-0" /><span className="min-w-0 flex-1">Deliver to <b className="text-stone-700">{preview.delivery_address}</b>{preview.delivery_location === "city_centre" ? <span className="block text-amber-600">Not found on the map: fee and ETA use the city centre.</span> : null}</span>
              <button className="font-semibold text-brand-600 hover:underline" onClick={() => setEditing(true)}>Change</button>
            </p>
          )}
        </div>
        {preview.requires_amount_reconfirmation && (
          <label className="mt-4 flex items-start gap-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-800">
            <input type="checkbox" className="mt-0.5" checked={ack} onChange={(e) => setAck(e.target.checked)} />
            <span>{preview.amount_reasons.join(" ")} I confirm paying {rupees(preview.total)}.</span>
          </label>
        )}
        {error && <div className="mt-3"><ErrorNote>{error}</ErrorNote></div>}
        <button className="btn-primary mt-5 w-full" disabled={busy || editing || (preview.requires_amount_reconfirmation && !ack)} onClick={place}>{busy ? "Placing…" : `Place order · ${rupees(preview.total)}`}</button>
        <p className="mt-2 text-center text-xs text-stone-400">This confirmation expires in {Math.round(preview.expires_in_seconds / 60)} minutes and works once.</p>
      </motion.div>
    </motion.div>
  );
}
