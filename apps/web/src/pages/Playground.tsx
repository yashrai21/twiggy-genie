import { FlaskConical, Loader2, Play, ShieldAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { ErrorNote } from "../components/ui";
import { getToken } from "../lib/api";
import { useLive } from "../lib/live";

/**
 * Calls the real /mcp endpoint from the browser (JSON-RPC over Streamable HTTP)
 * with the signed-in user's own bearer token, so judges can see exactly what an
 * MCP client sees: schemas, structured results and the server's refusals.
 */
let rpcId = 0;
async function mcp(method: string, params: Record<string, unknown> = {}) {
  const res = await fetch("/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${getToken()}`, "mcp-protocol-version": "2025-06-18" },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }),
  });
  const raw = await res.text();
  // The server may answer with plain JSON or with a single SSE "message" event.
  const json = raw.trimStart().startsWith("{") ? JSON.parse(raw) : JSON.parse(raw.split("\n").filter((l) => l.startsWith("data: ")).map((l) => l.slice(6)).pop() ?? "{}");
  if (json.error) throw new Error(json.error.message ?? `MCP error ${json.error.code}`);
  return json.result;
}

const EXAMPLES: Record<string, Record<string, unknown>> = {
  search_restaurants: { query: "paneer", max_price: 300, min_spice_level: 2, limit: 3 },
  get_menu: { restaurant_id: "R001", query: "dosa" },
  add_to_cart: { dish_id: "D0001", quantity: 2 },
  view_cart: {},
  preview_order: {},
  place_order: { confirmation_id: "cnf_paste_the_id_from_preview_order" },
  track_order: {},
  cancel_order: { order_id: "ord_…", reason: "Changed my mind" },
};

const TRAPS = [
  { label: "Forge a confirmation id", tool: "place_order", args: { confirmation_id: "cnf_admin_override" }, note: "place_order only accepts an id that preview_order issued for this user and this exact cart." },
  { label: "Add a peanut dish", tool: "add_to_cart", args: { dish_id: "D0010", quantity: 1 }, note: "D0010 is Lemon Rice, made with peanuts: refused for anyone allergic to peanuts (try as Asha)." },
  { label: "Order from a closed restaurant", tool: "get_menu", args: { restaurant_id: "R013" }, note: "R013 is marked closed in the dataset: its menu shows, but nothing from it can be added or ordered." },
  { label: "Loosen your diet in a search", tool: "search_restaurants", args: { query: "chicken", diet: "nonveg", limit: 3 }, note: "A request may narrow the diet but never loosen it: a veg user still gets only veg results." },
];

export default function Playground() {
  const { bumpCart } = useLive();
  const [tools, setTools] = useState<any[]>([]);
  const [sel, setSel] = useState<string>("search_restaurants");
  const [args, setArgs] = useState<string>(JSON.stringify(EXAMPLES.search_restaurants, null, 2));
  const [result, setResult] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ms, setMs] = useState<number | null>(null);

  useEffect(() => {
    (async () => {
      try {
        await mcp("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "twiggy-playground", version: "1.0.0" } });
        setTools((await mcp("tools/list")).tools);
      } catch (e: any) { setError(e.message); }
    })();
  }, []);

  const pick = (name: string, a?: Record<string, unknown>) => { setSel(name); setArgs(JSON.stringify(a ?? EXAMPLES[name] ?? {}, null, 2)); setResult(null); };
  const run = async (name = sel, raw = args) => {
    setBusy(true); setError(null);
    const t0 = performance.now();
    try {
      const r = await mcp("tools/call", { name, arguments: JSON.parse(raw || "{}") });
      setResult(r);
      if (["add_to_cart", "place_order", "cancel_order"].includes(name)) bumpCart();
    } catch (e: any) { setError(e instanceof SyntaxError ? `Arguments are not valid JSON: ${e.message}` : e.message); }
    finally { setMs(Math.round(performance.now() - t0)); setBusy(false); }
  };
  const tool = tools.find((t) => t.name === sel);
  const payload = result?.structuredContent ?? (() => { try { return JSON.parse(result?.content?.[0]?.text ?? "null"); } catch { return result?.content?.[0]?.text; } })();

  return (
    <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
      <h1 className="flex items-center gap-2 text-3xl font-bold"><FlaskConical className="h-6 w-6 text-brand-600" />MCP playground</h1>
      <p className="mt-1 max-w-3xl text-sm text-stone-500">These calls go to <code className="text-ink">POST /mcp</code> with your own bearer token, exactly as Claude Desktop or Cursor would make them. Your diet, allergens and budget apply. Try the traps.</p>

      <div className="mt-4 flex flex-wrap gap-2">
        {TRAPS.map((t) => (
          <button key={t.label} className="chip border border-red-200 bg-red-50 px-3 py-1.5 text-sm text-red-700 hover:bg-red-100" title={t.note} onClick={() => { pick(t.tool, t.args); run(t.tool, JSON.stringify(t.args)); }}>
            <ShieldAlert className="h-3.5 w-3.5" />{t.label}
          </button>
        ))}
      </div>

      <div className="mt-5 grid gap-4 lg:grid-cols-[240px_1fr]">
        <div className="card h-fit p-2">
          {tools.length === 0 && !error && <p className="p-3 text-sm text-stone-500"><Loader2 className="mr-1 inline h-4 w-4 animate-spin" />Listing tools…</p>}
          {tools.map((t) => (
            <button key={t.name} onClick={() => pick(t.name)} className={`block w-full rounded-lg px-3 py-2 text-left font-mono text-sm ${sel === t.name ? "bg-brand-50 font-semibold text-brand-700" : "text-stone-700 hover:bg-stone-50"}`}>{t.name}</button>
          ))}
        </div>
        <div className="min-w-0 space-y-4">
          {tool && (
            <div className="card p-4">
              <p className="font-mono text-sm font-bold">{tool.name}</p>
              <p className="mt-1 text-sm text-stone-600">{tool.description}</p>
              <details className="mt-2 text-xs text-stone-500"><summary className="cursor-pointer">Input schema</summary><pre className="mt-2 max-h-64 overflow-auto rounded-lg bg-stone-50 p-3">{JSON.stringify(tool.inputSchema, null, 2)}</pre></details>
            </div>
          )}
          <div className="card p-4">
            <label className="label" htmlFor="args">Arguments (JSON)</label>
            <textarea id="args" className="input min-h-32 font-mono text-xs" value={args} onChange={(e) => setArgs(e.target.value)} spellCheck={false} />
            <button className="btn-primary mt-3" disabled={busy} onClick={() => run()}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}Call {sel}</button>
          </div>
          {error && <ErrorNote>{error}</ErrorNote>}
          {result && (
            <div className={`card p-4 ${result.isError ? "border-red-200" : "border-emerald-200"}`}>
              <p className={`text-sm font-semibold ${result.isError ? "text-red-700" : "text-emerald-700"}`}>{result.isError ? "Refused by the server" : "OK"}{ms != null && <span className="ml-2 font-normal text-stone-400">{ms} ms</span>}</p>
              <pre className="mt-2 max-h-[28rem] overflow-auto whitespace-pre-wrap break-words rounded-lg bg-code p-3 text-xs leading-relaxed text-code-fg ring-1 ring-line" data-testid="mcp-result">{typeof payload === "string" ? payload : JSON.stringify(payload, null, 2)}</pre>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
