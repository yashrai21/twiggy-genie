import { ArrowLeft, Clock, Info, Plus, ShieldAlert, Star, Users } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { CartPanel } from "../components/CartPanel";
import { Cover, DietMark, DishArt, ErrorNote, JainChip, Spice, Spinner } from "../components/ui";
import { api, rupees } from "../lib/api";
import { useLive } from "../lib/live";

export default function Restaurant() {
  const { id } = useParams();
  const { bumpCart } = useLive();
  const nav = useNavigate();
  const [data, setData] = useState<any>(null);
  const [showAll, setShowAll] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: "ok" | "err"; text: string; replaceDish?: string } | null>(null);

  useEffect(() => {
    api(`/api/restaurants/${id}/menu?only_safe=${!showAll}`).then(setData).catch((e) => setError(e.message));
  }, [id, showAll]);

  const add = async (dish_id: string, replace_cart = false) => {
    try {
      const r = await api("/api/cart/items", { method: "POST", body: { dish_id, quantity: 1, replace_cart } });
      setNotice({ kind: "ok", text: `Added. ${r.change}` });
      bumpCart();
    } catch (e: any) {
      setNotice({ kind: "err", text: e.message, replaceDish: e.code === "CART_RESTAURANT_MISMATCH" ? dish_id : undefined });
    }
  };

  const startGroup = async () => {
    try { const g = await api("/api/groups", { method: "POST", body: { restaurant_id: id } }); nav(`/app/groups/${g.code}`); }
    catch (e: any) { setNotice({ kind: "err", text: e.message }); }
  };

  if (error) return <div className="p-6"><ErrorNote>{error}</ErrorNote></div>;
  if (!data) return <div className="p-6"><Spinner label="Loading menu" /></div>;
  const r = data.restaurant;
  const groups = data.dishes.reduce((acc: Record<string, any[]>, d: any) => ((acc[d.category ?? "Menu"] ??= []).push(d), acc), {});

  return (
    <div className="flex h-full">
      <div className="min-w-0 flex-1 overflow-y-auto px-4 py-6 sm:px-6">
        <div className="mx-auto max-w-3xl">
          <Link to="/app/explore" className="btn-ghost -ml-3 mb-2"><ArrowLeft className="h-4 w-4" />Explore</Link>
          <div className="card overflow-hidden">
            <Cover cuisines={r.cuisines} dishes={data.dishes} height="h-48 sm:h-56"><div className="absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-black/45 to-transparent" /></Cover>
            <div className="p-5">
            <div className="flex items-start justify-between gap-3">
              <div><h1 className="text-3xl font-bold">{r.name}</h1><p className="text-sm text-stone-500">{r.cuisines.join(", ")} · {[r.area, r.city].filter(Boolean).join(", ")}</p></div>
              <span className="chip bg-green-600 px-2.5 py-1 text-sm font-bold text-white shadow-sm dark:bg-green-500/20 dark:text-green-700"><Star className="h-3.5 w-3.5 fill-current" />{r.rating}</span>
            </div>
            {r.description && <p className="mt-3 text-sm text-stone-600">{r.description}</p>}
            {r.content_warning && <p className="mt-2 flex items-center gap-1.5 text-xs text-amber-700"><ShieldAlert className="h-3.5 w-3.5" />{r.content_warning}</p>}
            <div className="mt-3 flex flex-wrap gap-2 text-xs">
              <span className="chip bg-stone-100 text-stone-700"><Clock className="h-3 w-3" />{r.eta_minutes} min ({r.prep_minutes} prep + {r.travel_minutes} travel)</span>
              <span className="chip bg-stone-100 text-stone-700">{r.distance_km} km</span>
              {!r.is_open && <span className="chip bg-black/75 text-white backdrop-blur">Closed: not taking orders</span>}
            </div>
            {r.accepting_orders && (
              <button className="btn-outline mt-4" onClick={startGroup}><Users className="h-4 w-4" />Start a group order</button>
            )}
            </div>
          </div>
          <nav aria-label="Menu sections" className="sticky top-0 z-10 -mx-1 mt-4 flex gap-2 overflow-x-auto bg-canvas/80 px-1 py-2.5 backdrop-blur-xl">
            {Object.keys(groups).map((cat) => <a key={cat} href={`#cat-${cat.replace(/\W+/g, "-")}`} className="chip shrink-0 border border-line bg-surface px-3.5 py-1.5 text-sm font-semibold text-stone-600 shadow-card transition hover:border-brand-300 hover:text-ink">{cat} · {groups[cat].length}</a>)}
          </nav>

          <div className="mt-4 flex items-center justify-between">
            <p className="flex items-center gap-1.5 text-xs text-stone-500"><Info className="h-3.5 w-3.5" />{data.hidden_unsafe_or_unavailable ? `${data.hidden_unsafe_or_unavailable} dishes hidden for your diet/allergens.` : "Every dish shown fits your profile."}</p>
            <label className="flex items-center gap-2 text-xs text-stone-600"><input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />Show all dishes</label>
          </div>
          {notice && (
            <div className={`mt-3 rounded-xl px-3 py-2 text-sm ${notice.kind === "ok" ? "bg-green-50 text-green-700" : "bg-red-50 text-red-700"}`}>
              {notice.text}
              {notice.replaceDish && <button className="ml-2 font-semibold underline" onClick={() => add(notice.replaceDish!, true)}>Start a new cart with this</button>}
            </div>
          )}

          {Object.entries(groups).map(([cat, dishes]) => (
            <section key={cat} id={`cat-${cat.replace(/\W+/g, "-")}`} className="mt-6 scroll-mt-16">
              <h2 className="mb-3 flex items-center gap-2 text-xl font-bold">{cat}<span className="chip bg-stone-100 text-stone-500">{(dishes as any[]).length}</span></h2>
              <div className="card divide-y divide-line overflow-hidden">
                {(dishes as any[]).map((d) => (
                  <div key={d.dish_id} className={`group flex gap-4 p-4 transition ${d.safe_for_you ? "hover:bg-stone-50" : "bg-stone-50/60 opacity-75"}`}>
                    <div className="transition duration-300 group-hover:scale-105"><DishArt name={d.name} src={d.image_url} diet={d.diet_type} size="md" /></div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5"><DietMark type={d.diet_type} /><h3 className="font-semibold">{d.name}</h3>{d.jain_friendly && <JainChip />}</div>
                      {d.description && <p className="mt-0.5 text-xs text-stone-500">{d.description}</p>}
                      <div className="mt-1.5 flex flex-wrap items-center gap-3 text-xs"><span className="font-display text-sm font-bold text-ink">{rupees(d.price)}</span><Spice level={d.spice_level} /><span className="text-stone-500">{d.prep_minutes} min prep</span>{d.allergens.length > 0 && <span className="text-stone-500">Contains: {d.allergens.join(", ").replace(/_/g, " ")}</span>}</div>
                      {!d.safe_for_you && <p className="mt-1 text-xs font-medium text-red-600">{d.blocked_reasons.join(" · ")}</p>}
                    </div>
                    <button className="btn h-9 self-center border border-brand-200 bg-brand-50 px-3.5 text-brand-700 hover:bg-brand-600 hover:text-white disabled:border-line disabled:bg-stone-100 disabled:text-stone-400" disabled={!d.safe_for_you || !r.accepting_orders} onClick={() => add(d.dish_id)} aria-label={`Add ${d.name}`}><Plus className="h-4 w-4" />Add</button>
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>
      </div>
      <aside className="hidden w-[360px] shrink-0 border-l border-line bg-surface/70 backdrop-blur lg:block"><CartPanel /></aside>
    </div>
  );
}
