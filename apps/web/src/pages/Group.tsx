import { Check, Copy, Crown, Minus, Plus, ShoppingBag, Users, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { CartPanel } from "../components/CartPanel";
import { DietMark, DishArt, ErrorNote, Spice, Spinner } from "../components/ui";
import { api, rupees } from "../lib/api";
import { useLive } from "../lib/live";

const STATUS: Record<string, { label: string; cls: string }> = {
  open: { label: "Open for picks", cls: "bg-green-50 text-green-700" },
  in_cart: { label: "In the host's cart", cls: "bg-amber-50 text-amber-700" },
  ordered: { label: "Ordered", cls: "bg-brand-50 text-brand-700" },
  cancelled: { label: "Cancelled", cls: "bg-stone-100 text-stone-600" },
  expired: { label: "Expired", cls: "bg-stone-100 text-stone-600" },
};

/** /app/groups: join with a code, or reopen a recent group. */
export function Groups() {
  const nav = useNavigate();
  const [code, setCode] = useState("");
  const [groups, setGroups] = useState<any[] | null>(null);
  useEffect(() => { api("/api/groups").then((r) => setGroups(r.groups)).catch(() => setGroups([])); }, []);
  return (
    <div className="mx-auto max-w-2xl px-4 py-6 sm:px-6">
      <h1 className="flex items-center gap-2 text-2xl font-extrabold"><Users className="h-6 w-6 text-brand-600" />Group orders</h1>
      <p className="mt-1 text-sm text-stone-500">One delivery, everyone picks their own. Each person's dishes are checked against <em>their own</em> diet and allergens; the host confirms and pays.</p>
      <form className="card mt-5 flex gap-2 p-4" onSubmit={(e) => { e.preventDefault(); if (code.trim()) nav(`/app/groups/${code.trim().toUpperCase()}`); }}>
        <input className="input flex-1 font-mono uppercase tracking-widest" placeholder="Invite code, e.g. K7M2QX9P" value={code} onChange={(e) => setCode(e.target.value)} aria-label="Invite code" maxLength={8} />
        <button className="btn-primary">Join</button>
      </form>
      <p className="mt-3 text-sm text-stone-500">To start one, open any restaurant from <Link className="font-semibold text-brand-700 underline" to="/app/explore">Explore</Link> and choose <b>Start a group order</b>.</p>
      <h2 className="mt-8 mb-2 text-sm font-bold uppercase tracking-wide text-stone-500">Recent</h2>
      {!groups ? <Spinner label="Loading" /> : groups.length === 0 ? <p className="text-sm text-stone-500">No group orders in the last two days.</p> : (
        <div className="card divide-y divide-stone-100">
          {groups.map((g) => (
            <Link key={g.code} to={`/app/groups/${g.code}`} className="flex items-center justify-between p-4 hover:bg-stone-50">
              <div><p className="font-semibold">{g.restaurant.name}</p><p className="text-xs text-stone-500">{g.is_host ? "You're hosting" : `Hosted by ${g.host_name}`} · {g.members.length} people · {g.item_count} items</p></div>
              <span className={`chip ${STATUS[g.status]?.cls}`}>{STATUS[g.status]?.label ?? g.status}</span>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

/** /app/groups/:code: the shared order. Polls every few seconds so everyone sees each other's picks. */
export default function Group() {
  const { code } = useParams();
  const { bumpCart } = useLive();
  const [g, setG] = useState<any>(null);
  const [menu, setMenu] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => api(`/api/groups/${code}`).then((x) => { setG(x); setError(null); }).catch((e) => setError(e.message)), [code]);
  useEffect(() => { load(); const t = setInterval(load, 4000); return () => clearInterval(t); }, [load]);
  useEffect(() => { if (g?.restaurant?.restaurant_id && !menu) api(`/api/restaurants/${g.restaurant.restaurant_id}/menu?only_safe=true`).then(setMenu).catch(() => {}); }, [g, menu]);

  const mine = g?.members.find((m: any) => m.is_you);
  const qtyOf = (dishId: string) => mine?.items.find((i: any) => i.dish_id === dishId)?.quantity ?? 0;
  const setQty = async (dish_id: string, quantity: number) => {
    setBusy(true); setNotice(null);
    try { setG(await api(`/api/groups/${code}/items`, { method: "PUT", body: { dish_id, quantity } })); } catch (e: any) { setNotice(e.message); } finally { setBusy(false); }
  };
  const checkout = async () => {
    if (!confirm("This replaces your current cart with the group's dishes and closes the group to new picks. Continue?")) return;
    setBusy(true);
    try { await api(`/api/groups/${code}/checkout`, { method: "POST", body: {} }); bumpCart(); await load(); setNotice("Moved to your cart. Review it on the right and place the order."); } catch (e: any) { setNotice(e.message); } finally { setBusy(false); }
  };
  const cancel = async () => {
    if (!confirm("Cancel this group order for everyone?")) return;
    try { setG(await api(`/api/groups/${code}/cancel`, { method: "POST", body: {} })); } catch (e: any) { setNotice(e.message); }
  };
  const copy = async () => {
    const text = `Join my Twiggy group order: ${location.origin}/app/groups/${g.code} (code ${g.code})`;
    try { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { prompt("Copy this invite", text); }
  };

  if (error && !g) return <div className="p-6"><ErrorNote>{error}</ErrorNote><Link to="/app/groups" className="btn-ghost mt-3">← Group orders</Link></div>;
  if (!g) return <div className="p-6"><Spinner label="Loading group order" /></div>;
  const open = g.status === "open";
  const st = STATUS[g.status] ?? { label: g.status, cls: "bg-stone-100" };

  return (
    <div className="flex h-full">
      <div className="min-w-0 flex-1 overflow-y-auto px-4 py-6 sm:px-6">
        <div className="mx-auto max-w-3xl space-y-4">
          <Link to="/app/groups" className="btn-ghost -ml-3">← Group orders</Link>
          <div className="card overflow-hidden">
            <div className="bg-gradient-to-br from-brand-600 to-brand-700 p-5 text-white">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wider text-white/70">Group order · hosted by {g.is_host ? "you" : g.host_name}</p>
                  <h1 className="mt-1 text-2xl font-extrabold">{g.restaurant.name}</h1>
                  <p className="text-sm text-white/80">Delivering to {g.estimate.delivery_to} · {g.members.length} {g.members.length === 1 ? "person" : "people"}</p>
                </div>
                <span className={`chip ${st.cls}`}>{st.label}</span>
              </div>
              {open && (
                <div className="mt-4 flex flex-wrap items-center gap-2">
                  <span className="rounded-xl bg-white/15 px-3 py-2 font-mono text-lg font-bold tracking-[0.3em]" data-testid="group-code">{g.code}</span>
                  <button className="btn bg-white text-brand-700 hover:bg-brand-50" onClick={copy}>{copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}{copied ? "Copied" : "Copy invite"}</button>
                  <span className="text-xs text-white/70">Open until {new Date(g.expires_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
                </div>
              )}
            </div>
            <p className="px-5 py-3 text-xs text-stone-500">{g.note}</p>
          </div>

          {notice && <div className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-800">{notice}</div>}
          {g.order_id && <Link to={`/app/orders/${g.order_id}`} className="card block p-4 font-semibold text-brand-700">Track the group's order →</Link>}

          <section className="card p-5">
            <h2 className="mb-3 font-bold">Who's having what</h2>
            {g.members.length === 0 ? <p className="text-sm text-stone-500">No picks yet. Share the code, and add yours below.</p> : (
              <div className="space-y-4">
                {g.members.map((m: any) => (
                  <div key={m.name + m.is_you}>
                    <div className="flex items-center justify-between">
                      <p className="flex items-center gap-1.5 font-semibold">{m.is_host && <Crown className="h-3.5 w-3.5 text-amber-500" aria-label="Host" />}{m.is_you ? `${m.name} (you)` : m.name}</p>
                      <p className="text-sm"><span className="text-stone-500">{rupees(m.subtotal)} food · </span><b>{rupees(m.share)}</b><span className="text-stone-500"> share</span></p>
                    </div>
                    <ul className="mt-1 space-y-0.5 text-sm text-stone-600">{m.items.map((i: any) => <li key={i.dish_id} className="flex items-center gap-1.5"><DietMark type={i.diet_type} />{i.quantity}× {i.name} <span className="ml-auto">{rupees(i.line_total)}</span></li>)}</ul>
                  </div>
                ))}
                <div className="space-y-1 border-t border-stone-200 pt-3 text-sm text-stone-600">
                  <div className="flex justify-between"><span>Food</span><span>{rupees(g.estimate.subtotal)}</span></div>
                  <div className="flex justify-between"><span>Delivery + platform fee + GST</span><span>{rupees(g.estimate.total - g.estimate.subtotal)}</span></div>
                  <div className="flex justify-between text-base font-bold text-ink"><span>Estimated total</span><span>{rupees(g.estimate.total)}</span></div>
                  <p className="text-xs text-stone-400">Shares split fees in proportion to each person's food. The final amount is confirmed by the host at checkout.</p>
                </div>
              </div>
            )}
            {g.is_host && open && (
              <div className="mt-4 flex flex-wrap gap-2">
                <button className="btn-primary" disabled={busy || g.item_count === 0} onClick={checkout}><ShoppingBag className="h-4 w-4" />Move to my cart & check out</button>
                <button className="btn-outline text-red-600" onClick={cancel}><X className="h-4 w-4" />Cancel group</button>
              </div>
            )}
          </section>

          {open && (
            <section>
              <h2 className="mb-2 text-sm font-bold uppercase tracking-wide text-stone-500">Add your picks</h2>
              {!menu ? <Spinner label="Loading menu" /> : (
                <div className="card divide-y divide-stone-100">
                  {menu.dishes.map((d: any) => {
                    const q = qtyOf(d.dish_id);
                    return (
                      <div key={d.dish_id} className="flex items-center gap-4 p-3">
                        <DishArt name={d.name} src={d.image_url} diet={d.diet_type} size="sm" />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5"><DietMark type={d.diet_type} /><p className="truncate text-sm font-semibold">{d.name}</p></div>
                          <div className="mt-0.5 flex items-center gap-3 text-xs"><b>{rupees(d.price)}</b><Spice level={d.spice_level} /></div>
                        </div>
                        {q === 0 ? <button className="btn-outline h-9 px-3" disabled={busy} onClick={() => setQty(d.dish_id, 1)} aria-label={`Add ${d.name} to the group`}><Plus className="h-4 w-4" />Add</button> : (
                          <div className="flex items-center overflow-hidden rounded-xl border border-stone-200">
                            <button className="p-2 hover:bg-stone-50" disabled={busy} onClick={() => setQty(d.dish_id, q - 1)} aria-label={`Fewer ${d.name}`}><Minus className="h-3.5 w-3.5" /></button>
                            <span className="w-7 text-center text-sm font-bold">{q}</span>
                            <button className="p-2 hover:bg-stone-50" disabled={busy} onClick={() => setQty(d.dish_id, q + 1)} aria-label={`More ${d.name}`}><Plus className="h-3.5 w-3.5" /></button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
              {menu?.hidden_unsafe_or_unavailable > 0 && <p className="mt-2 text-xs text-stone-500">{menu.hidden_unsafe_or_unavailable} dishes hidden because they don't fit <em>your</em> diet or allergens.</p>}
            </section>
          )}
        </div>
      </div>
      {g.is_host && <CartPanel />}
    </div>
  );
}
