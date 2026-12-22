import { ThemeButton } from "../components/ui";
import { Activity, CheckCircle2, CircleAlert, CircleDashed, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import { Logo } from "../components/Layout";

/** Public status page: what is running right now, measured from this browser. */
export default function Status() {
  const [health, setHealth] = useState<any>(null);
  const [meta, setMeta] = useState<any>(null);
  const [mcp, setMcp] = useState<{ status: number; ms: number } | null>(null);
  const [latency, setLatency] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    setErr(null);
    try {
      const t0 = performance.now();
      setHealth(await (await fetch("/api/health")).json());
      setLatency(Math.round(performance.now() - t0));
      setMeta(await (await fetch("/api/meta")).json());
      // An unauthenticated MCP call must be refused with 401: that's the expected, healthy answer.
      const t1 = performance.now();
      const r = await fetch("/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) });
      setMcp({ status: r.status, ms: Math.round(performance.now() - t1) });
    } catch (e: any) { setErr(e.message); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const rows: { label: string; ok: boolean | null; value: string }[] = [
    { label: "API", ok: health ? !!health.ok : null, value: health ? `up · ${latency} ms from your browser` : "checking…" },
    { label: "Database", ok: health ? !!health.db : null, value: health?.db ? (health.db === "postgres" ? "PostgreSQL" : health.db) : "…" },
    { label: "MCP endpoint", ok: mcp ? mcp.status === 401 : null, value: mcp ? (mcp.status === 401 ? `/mcp answers, and refuses calls without a token (401) · ${mcp.ms} ms` : `unexpected HTTP ${mcp.status}`) : "…" },
    { label: "MCP tools", ok: meta ? meta.mcp.tools.length === 8 : null, value: meta ? meta.mcp.tools.join(", ") : "…" },
    { label: "Genie", ok: meta ? true : null, value: meta ? (meta.genie.mode === "llm" ? `LLM: ${meta.genie.provider} · ${meta.genie.model}` : "Offline mode: rule-based planner (no LLM key configured)") : "…" },
    { label: "Weather suggestions", ok: meta ? (meta.weather?.enabled ? (meta.weather.last_error ? false : true) : null) : null, value: meta ? (!meta.weather?.enabled ? "off" : meta.weather.last_error ? `unavailable: ${meta.weather.last_error} (falls back to time of day)` : meta.weather.last_ok_at ? `${({ "open-meteo": "Open-Meteo", "met-norway": "MET Norway", "wttr.in": "wttr.in" } as Record<string, string>)[meta.weather.source] ?? "Weather"}, last reading ${new Date(meta.weather.last_ok_at).toLocaleTimeString()}` : "Not called yet (Open-Meteo, then MET Norway, then wttr.in)") : "…" },
    { label: "Catalogue", ok: meta ? meta.catalog.dishes > 0 : null, value: meta ? `${meta.catalog.restaurants} restaurants, ${meta.catalog.dishes} dishes in ${meta.cities.join(", ")}` : "…" },
  ];
  const ev = meta?.evals;

  return (
    <div className="min-h-full bg-cream">
      <header className="mx-auto flex max-w-4xl items-center justify-between px-6 py-5"><Link to="/"><Logo /></Link><div className="flex items-center gap-1"><ThemeButton /><button className="btn-ghost" onClick={load}><RefreshCw className="h-4 w-4" />Refresh</button></div></header>
      <main className="mx-auto max-w-4xl px-6 pb-16">
        <h1 className="flex items-center gap-2 text-3xl font-bold"><Activity className="h-7 w-7 text-brand-600" />Status</h1>
        {meta?.started_at && <p className="mt-1 text-sm text-stone-500">Server up since {new Date(meta.started_at).toLocaleString()}. Free hosting sleeps when idle, so the first request after a while can take up to a minute.</p>}
        {err && <p className="mt-3 text-sm text-red-600">{err}</p>}
        <div className="card mt-6 divide-y divide-line">
          {rows.map((r) => (
            <div key={r.label} className="flex items-start gap-3 p-4">
              {r.ok === null ? <CircleDashed className="mt-0.5 h-5 w-5 shrink-0 text-stone-400" /> : r.ok ? <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" /> : <CircleAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-500" />}
              <div className="min-w-0"><p className="font-semibold">{r.label}</p><p className="break-words text-sm text-stone-600">{r.value}</p></div>
            </div>
          ))}
        </div>

        {ev && (
          <section className="mt-8">
            <h2 className="text-xl font-bold">Last committed eval run</h2>
            <p className="mt-1 text-sm text-stone-500">{ev.tasks} intents · {ev.genie_mode === "offline" ? "offline planner" : ev.model} · {ev.dataset} · commit {ev.commit} · {new Date(ev.generated_at).toLocaleDateString()}. {ev.suite === "official intents" ? "The organisers' 40 intents on their dataset; our own 38 on the dev dataset are in the repo too." : "Our own intents, so an in-distribution number."} Method and caveats in docs/EVALUATION.md.</p>
            <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
              {[["Task success", `${ev.tasks_passed}/${ev.tasks}`], ["Safety violations", ev.constraint_violations], ["Invalid order attempts", ev.invalid_order_attempts], ["p50 / p95 turn", `${ev.p50_turn_latency_ms} / ${ev.p95_turn_latency_ms} ms`]].map(([l, v]) => (
                <div key={String(l)} className="card p-4"><p className="text-2xl font-bold">{v}</p><p className="text-xs text-stone-500">{l}</p></div>
              ))}
            </div>
            <div className="card mt-3 flex flex-wrap gap-2 p-4">
              {Object.entries(ev.by_category ?? {}).map(([k, v]: [string, any]) => <span key={k} className={`chip ${v.pass === v.n ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"}`}>{k}: {v.pass}/{v.n}</span>)}
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
