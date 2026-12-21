import { CheckCircle2, ChevronDown, ShieldAlert, Wrench, XCircle } from "lucide-react";
import { useState } from "react";
import { useDevMode } from "../lib/devmode";

export interface TraceItem { id: string; name: string; args: any; status: "running" | "ok" | "error" | "blocked"; summary?: string; duration_ms?: number; data?: any }

const rs = (n: unknown) => (typeof n === "number" ? `₹${n.toLocaleString("en-IN")}` : "");

/** What a tool call did, in words a customer understands (no tool names, ids or JSON). */
export function plainStep(t: TraceItem): string {
  const d = t.data ?? {};
  const running = t.status === "running";
  if (t.status === "error" || t.status === "blocked") {
    const msg = d?.error?.message ?? (t.summary ?? "").replace(/^[A-Z_]+:\s*/, "");
    return `Stopped for your safety: ${msg || "this step was not allowed"}`;
  }
  switch (t.name) {
    case "search_restaurants": {
      const what = t.args?.query ? `“${t.args.query}”` : t.args?.cuisine ? `${t.args.cuisine} food` : "dishes";
      return running ? `Looking for ${what} near you…` : `Searched for ${what}: ${d.count ?? 0} restaurant${d.count === 1 ? "" : "s"} with dishes that suit you`;
    }
    case "get_menu": return running ? "Opening the menu…" : `Checked the menu at ${d.restaurant?.name ?? "the restaurant"}`;
    case "add_to_cart": return running ? "Updating your cart…" : `Updated your cart${d.cart?.total != null ? ` (total ${rs(d.cart.total)})` : ""}`;
    case "view_cart": return running ? "Checking your cart…" : `Checked your cart${d.total != null ? ` (total ${rs(d.total)})` : ""}`;
    case "preview_order": return running ? "Preparing your order summary…" : `Prepared your order summary${d.total != null ? `: ${rs(d.total)}, about ${d.eta_minutes} min` : ""}`;
    case "place_order": return running ? "Placing your order…" : "Placed your order";
    case "track_order": return running ? "Checking on your order…" : `Checked your order: ${String(d.status ?? "").replace(/_/g, " ")}`;
    case "cancel_order": return running ? "Cancelling…" : "Cancelled the order";
    default: return running ? "Working…" : "Done";
  }
}

/** Under each Genie reply: plain-language steps, or (developer mode) the MCP tool-call trace. */
export function ToolTrace({ items }: { items: TraceItem[] }) {
  const [open, setOpen] = useState<string | null>(null);
  const [dev] = useDevMode();
  if (!items.length) return null;
  if (!dev) {
    return (
      <ul className="mt-2 space-y-1 text-xs text-stone-500" data-testid="plain-steps">
        {items.map((t) => (
          <li key={t.id} className="flex items-center gap-1.5">
            {t.status === "running" ? <Wrench className="h-3.5 w-3.5 shrink-0 animate-pulse text-stone-400" /> : t.status === "ok" ? <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-green-600" /> : <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-amber-600" />}
            <span>{plainStep(t)}</span>
          </li>
        ))}
      </ul>
    );
  }
  return (
    <div className="mt-2 space-y-1" data-testid="tool-trace">
      {items.map((t) => (
        <div key={t.id} className="rounded-xl border border-line bg-surface-2 text-xs shadow-card">
          <button className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left" onClick={() => setOpen(open === t.id ? null : t.id)} aria-expanded={open === t.id}>
            {t.status === "running" ? <Wrench className="h-3.5 w-3.5 animate-pulse text-stone-400" /> : t.status === "ok" ? <CheckCircle2 className="h-3.5 w-3.5 text-green-600" /> : t.status === "blocked" ? <ShieldAlert className="h-3.5 w-3.5 text-amber-600" /> : <XCircle className="h-3.5 w-3.5 text-red-500" />}
            <code className="rounded-md bg-stone-100 px-1.5 py-0.5 font-semibold text-stone-700">{t.name}</code>
            <span className="truncate text-stone-500">{t.status === "running" ? "running…" : t.summary}</span>
            {t.duration_ms != null && <span className="ml-auto shrink-0 text-stone-400">{t.duration_ms} ms</span>}
            <ChevronDown className={`h-3 w-3 shrink-0 text-stone-400 transition ${open === t.id ? "rotate-180" : ""}`} />
          </button>
          {open === t.id && (
            <div className="space-y-1 border-t border-line px-2.5 py-2">
              <p className="font-semibold text-stone-500">Arguments</p>
              <pre className="overflow-x-auto whitespace-pre-wrap break-all text-stone-700">{JSON.stringify(t.args, null, 2)}</pre>
              {t.data && <><p className="font-semibold text-stone-500">Result</p><pre className="max-h-48 overflow-auto whitespace-pre-wrap break-all text-stone-700">{JSON.stringify(t.data, null, 2).slice(0, 4000)}</pre></>}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
