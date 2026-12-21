import { CheckCircle2, ChevronDown, ShieldAlert, Wrench, XCircle } from "lucide-react";
import { useState } from "react";

export interface TraceItem { id: string; name: string; args: any; status: "running" | "ok" | "error" | "blocked"; summary?: string; duration_ms?: number; data?: any }

/** Readable MCP tool-call trace shown under each Genie reply. */
export function ToolTrace({ items }: { items: TraceItem[] }) {
  const [open, setOpen] = useState<string | null>(null);
  if (!items.length) return null;
  return (
    <div className="mt-2 space-y-1">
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
