import { Clock, Search, Star } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { motion } from "motion/react";
import { Cover, Empty, ErrorNote, Skeleton } from "../components/ui";
import { api, rupees } from "../lib/api";
import { useAuth } from "../lib/auth";

const CUISINES = ["", "South Indian", "North Indian", "Biryani", "Chinese", "Street Food", "Healthy", "Seafood", "Desserts"];

const greeting = () => { const h = new Date().getHours(); return h < 5 ? "Late-night cravings" : h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening"; };

export default function Explore() {
  const { user } = useAuth();
  const [q, setQ] = useState({ query: "", cuisine: "", max_price: "", sort_by: "relevance", include_closed: false });
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const t = setTimeout(async () => {
      setLoading(true);
      const p = new URLSearchParams({ limit: "20", sort_by: q.sort_by, ...(q.query && { query: q.query }), ...(q.cuisine && { cuisine: q.cuisine }), ...(q.max_price && { max_price: q.max_price }), ...(q.include_closed && { include_closed: "true" }) });
      try { setData(await api(`/api/restaurants?${p}`)); setError(null); } catch (e: any) { setError(e.message); } finally { setLoading(false); }
    }, 250);
    return () => clearTimeout(t);
  }, [q]);

  return (
    <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
      <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-saffron via-brand-500 to-chilli p-6 text-white shadow-glow sm:p-8">
        <div className="absolute inset-0 opacity-20" style={{ backgroundImage: "radial-gradient(rgba(255,255,255,.9) 1px, transparent 1.4px)", backgroundSize: "16px 16px" }} />
        <div className="absolute -right-16 -top-20 h-64 w-64 rounded-full bg-white/15 blur-2xl" />
        <div className="relative">
          <p className="text-sm font-semibold text-white/80">{greeting()}, {user?.name.split(" ")[0]} 👋</p>
          <h1 className="mt-1 text-3xl font-bold sm:text-4xl">Explore {user?.city}</h1>
          <p className="mt-1.5 max-w-xl text-sm text-white/85">Only dishes that fit your {user?.diet} diet{user?.allergens.length ? ` and avoid ${user.allergens.join(", ")}` : ""} are shown.</p>
        </div>
      </section>
      <div className="relative z-10 mx-3 -mt-6 grid gap-2 rounded-2xl border border-line bg-surface p-2 shadow-lift sm:mx-6 md:grid-cols-[1fr_140px_150px]">
        <label className="relative"><span className="sr-only">Search</span><Search className="absolute left-3.5 top-3.5 h-4 w-4 text-stone-400" /><input className="input border-transparent bg-stone-50 pl-10" placeholder="Search dishes or restaurants" value={q.query} onChange={(e) => setQ({ ...q, query: e.target.value })} /></label>
        <input aria-label="Max dish price" className="input border-transparent bg-stone-50" type="number" placeholder="Max ₹" value={q.max_price} onChange={(e) => setQ({ ...q, max_price: e.target.value })} />
        <select aria-label="Sort" className="input border-transparent bg-stone-50" value={q.sort_by} onChange={(e) => setQ({ ...q, sort_by: e.target.value })}><option value="relevance">Relevance</option><option value="rating">Rating</option><option value="eta">Fastest</option><option value="price">Cheapest</option></select>
      </div>
      <div className="mt-5 flex gap-2 overflow-x-auto pb-1" role="group" aria-label="Cuisine">
        {CUISINES.map((c) => (
          <button key={c} aria-pressed={q.cuisine === c} onClick={() => setQ({ ...q, cuisine: c })} className={`chip shrink-0 px-4 py-2 text-sm font-semibold transition ${q.cuisine === c ? "bg-gradient-to-br from-brand-500 to-chilli text-white shadow-glow" : "border border-line bg-surface text-stone-600 shadow-card hover:border-brand-300 hover:text-ink"}`}>{c || "All cuisines"}</button>
        ))}
      </div>
      <label className="mt-3 inline-flex items-center gap-2 text-sm text-stone-600"><input type="checkbox" checked={q.include_closed} onChange={(e) => setQ({ ...q, include_closed: e.target.checked })} />Show closed restaurants</label>
      {error && <div className="mt-4"><ErrorNote>{error}</ErrorNote></div>}
      {loading && !data && <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3" aria-label="Finding restaurants">{Array.from({ length: 6 }).map((_, i) => <div key={i} className="card overflow-hidden"><Skeleton className="h-36 rounded-none" /><div className="space-y-2 p-4"><Skeleton className="h-4 w-2/3" /><Skeleton className="h-3 w-1/2" /><Skeleton className="h-3 w-3/4" /></div></div>)}</div>}
      {data && data.restaurants.length === 0 && <Empty icon={<Search className="h-6 w-6" />} title="Nothing matches">{data.note ?? "Try a different dish, a higher price or another cuisine."}</Empty>}
      <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {data?.restaurants.map((r: any, i: number) => (
          <motion.div key={r.restaurant_id} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: Math.min(i, 9) * 0.04 }}>
          <Link to={`/app/restaurants/${r.restaurant_id}`} className={`card card-hover group block overflow-hidden ${r.is_open ? "" : "opacity-60 grayscale-[.4]"}`}>
            <div className="overflow-hidden"><div className="transition duration-500 group-hover:scale-105"><Cover cuisines={r.cuisines} dishes={r.matching_dishes}>
              <div className="absolute inset-x-3 top-3 flex justify-between">
                <span className="chip bg-surface/90 text-ink shadow-sm backdrop-blur"><Clock className="h-3 w-3" />{r.eta_minutes} min</span>
                {r.is_open ? <span className="chip bg-surface/90 text-emerald-700 shadow-sm">Open</span> : <span className="chip bg-black/75 text-white backdrop-blur">Closed</span>}
              </div>
            </Cover></div></div>
            <div className="p-4">
              <div className="flex items-start justify-between gap-2"><h2 className="text-lg font-bold leading-tight">{r.name}</h2><span className="chip shrink-0 bg-green-50 text-green-700"><Star className="h-3 w-3 fill-current" />{r.rating ?? "–"}</span></div>
              <p className="mt-0.5 text-xs text-stone-500">{[r.cuisines.join(", "), r.area].filter(Boolean).join(" · ")}</p>
              <p className="mt-2 flex items-center gap-3 text-xs text-stone-600"><span>{r.distance_km} km</span><span>·</span><span>dishes from <b className="text-ink">{rupees(r.cheapest_match)}</b></span></p>
              <p className="mt-2 truncate text-xs text-stone-500">{r.matching_dishes.map((d: any) => d.name).join(" · ")}</p>
            </div>
          </Link>
          </motion.div>
        ))}
      </div>
    </div>
  );
}
