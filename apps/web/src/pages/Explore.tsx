import { Clock, Search, Star } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { Cover, Empty, ErrorNote, Spinner } from "../components/ui";
import { api, rupees } from "../lib/api";
import { useAuth } from "../lib/auth";

const CUISINES = ["", "North Indian", "South Indian", "Biryani", "Chinese", "Street Food", "Pizza"];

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
      <h1 className="text-2xl font-extrabold">Explore {user?.city}</h1>
      <p className="text-sm text-stone-500">Only dishes that fit your {user?.diet} diet{user?.allergens.length ? ` and avoid ${user.allergens.join(", ")}` : ""} are shown.</p>
      <div className="mt-5 grid gap-3 md:grid-cols-[1fr_140px_150px]">
        <label className="relative"><span className="sr-only">Search</span><Search className="absolute left-3 top-3 h-4 w-4 text-stone-400" /><input className="input pl-9" placeholder="Search dishes or restaurants" value={q.query} onChange={(e) => setQ({ ...q, query: e.target.value })} /></label>
        <input aria-label="Max dish price" className="input" type="number" placeholder="Max ₹" value={q.max_price} onChange={(e) => setQ({ ...q, max_price: e.target.value })} />
        <select aria-label="Sort" className="input" value={q.sort_by} onChange={(e) => setQ({ ...q, sort_by: e.target.value })}><option value="relevance">Relevance</option><option value="rating">Rating</option><option value="eta">Fastest</option><option value="price">Cheapest</option></select>
      </div>
      <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Cuisine">
        {CUISINES.map((c) => (
          <button key={c} aria-pressed={q.cuisine === c} onClick={() => setQ({ ...q, cuisine: c })} className={`chip px-3 py-1.5 text-sm ring-1 transition ${q.cuisine === c ? "bg-brand-600 text-white ring-brand-600" : "bg-white text-stone-700 ring-stone-200 hover:ring-brand-300"}`}>{c || "All cuisines"}</button>
        ))}
      </div>
      <label className="mt-3 inline-flex items-center gap-2 text-sm text-stone-600"><input type="checkbox" checked={q.include_closed} onChange={(e) => setQ({ ...q, include_closed: e.target.checked })} />Show closed restaurants</label>
      {error && <div className="mt-4"><ErrorNote>{error}</ErrorNote></div>}
      {loading && !data && <div className="mt-8"><Spinner label="Finding restaurants" /></div>}
      {data && data.restaurants.length === 0 && <Empty icon={<Search className="h-6 w-6" />} title="Nothing matches">{data.note ?? "Try a different dish, a higher price or another cuisine."}</Empty>}
      <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {data?.restaurants.map((r: any) => (
          <Link key={r.restaurant_id} to={`/app/restaurants/${r.restaurant_id}`} className={`card overflow-hidden transition hover:-translate-y-0.5 hover:shadow-lg ${r.is_open ? "" : "opacity-60"}`}>
            <Cover cuisines={r.cuisines} dishes={r.matching_dishes}>
              <div className="absolute inset-x-3 top-3 flex justify-between">
                <span className="chip bg-white/90 text-ink shadow-sm backdrop-blur"><Clock className="h-3 w-3" />{r.eta_minutes} min</span>
                {r.is_open ? <span className="chip bg-white/90 text-emerald-700 shadow-sm">Open</span> : <span className="chip bg-ink text-white">Closed</span>}
              </div>
            </Cover>
            <div className="p-4">
              <div className="flex items-start justify-between gap-2"><h2 className="font-bold leading-tight">{r.name}</h2><span className="chip shrink-0 bg-green-50 text-green-700"><Star className="h-3 w-3 fill-current" />{r.rating ?? "–"}</span></div>
              <p className="mt-0.5 text-xs text-stone-500">{r.cuisines.join(", ")} · {r.area}</p>
              <p className="mt-2 flex items-center gap-3 text-xs text-stone-600"><span>{r.distance_km} km</span><span>·</span><span>dishes from <b className="text-ink">{rupees(r.cheapest_match)}</b></span></p>
              <p className="mt-2 truncate text-xs text-stone-500">{r.matching_dishes.map((d: any) => d.name).join(" · ")}</p>
            </div>
          </Link>
        ))}
      </div>
    </div>
  );
}
