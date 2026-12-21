import { Code2, Copy, KeyRound, Trash2 } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { ErrorNote } from "../components/ui";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useDevMode } from "../lib/devmode";
import { ProfileFields } from "./Auth";

export default function Profile() {
  const { user, refresh } = useAuth();
  const [dev, setDev] = useDevMode();
  const [v, setV] = useState<any>(user);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tokens, setTokens] = useState<any[]>([]);
  const [fresh, setFresh] = useState<string | null>(null);
  const set = (k: string, val: any) => setV((p: any) => ({ ...p, [k]: val }));

  const loadTokens = () => api("/api/me/tokens").then((r) => setTokens(r.tokens)).catch(() => {});
  useEffect(() => { loadTokens(); }, []);
  useEffect(() => { setV(user); }, [user]);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await api("/api/me", { method: "PATCH", body: { name: v.name, phone: v.phone || null, address: v.address, city: v.city, diet: v.diet, allergens: v.allergens, default_budget: v.default_budget } });
      await refresh();
      setMsg("Saved. Genie and every MCP client now use these settings.");
      setError(null);
    } catch (err: any) { setError(err.message); }
  };
  const createToken = async () => {
    const r = await api("/api/me/tokens", { method: "POST", body: { label: "MCP client" } });
    setFresh(r.token);
    loadTokens();
  };
  const revoke = async (id: string) => { await api(`/api/me/tokens/${id}`, { method: "DELETE" }); loadTokens(); };
  if (!v) return null;
  const mcpUrl = `${location.origin}/mcp`;
  const config = JSON.stringify({ mcpServers: { twiggy: { command: "npx", args: ["-y", "mcp-remote", mcpUrl, "--header", "Authorization:Bearer ${TWIGGY_TOKEN}"], env: { TWIGGY_TOKEN: fresh ?? "<your token>" } } } }, null, 2);

  return (
    <div className="mx-auto grid max-w-5xl gap-6 px-4 py-6 sm:px-6 lg:grid-cols-2">
      <form onSubmit={save} className="card space-y-4 p-6">
        <h1 className="text-3xl font-bold">Profile</h1>
        <p className="text-sm text-stone-500">{v.email}</p>
        <ProfileFields v={v} set={set} />
        {msg && <p className="rounded-xl bg-green-50 px-3 py-2 text-sm text-green-700">{msg}</p>}
        {error && <ErrorNote>{error}</ErrorNote>}
        <button className="btn-primary">Save profile</button>
      </form>

      <section className="card space-y-4 p-6">
        <h2 className="flex items-center gap-2 text-xl font-bold"><KeyRound className="h-5 w-5 text-brand-600" />Connect an AI assistant</h2>
        <p className="text-sm text-stone-600">Create a personal token, then add Twiggy as a remote MCP server in Claude Desktop, Cursor or MCP Inspector. Endpoint: <code className="font-semibold">{mcpUrl}</code></p>
        <button className="btn-outline" onClick={createToken}>Create MCP token</button>
        {fresh && (
          <div className="rounded-xl bg-amber-50 p-3 text-sm">
            <p className="font-semibold text-amber-800">Copy it now, it is shown only once:</p>
            <div className="mt-2 flex items-center gap-2"><code className="min-w-0 flex-1 truncate rounded bg-surface px-2 py-1">{fresh}</code><button className="btn-ghost p-2" aria-label="Copy token" onClick={() => navigator.clipboard.writeText(fresh)}><Copy className="h-4 w-4" /></button></div>
          </div>
        )}
        <div>
          <p className="label">Claude Desktop config (claude_desktop_config.json)</p>
          <pre className="max-h-64 overflow-auto rounded-xl bg-code p-4 text-xs text-code-fg ring-1 ring-line">{config}</pre>
        </div>
        <div>
          <p className="label">Active tokens</p>
          {tokens.length === 0 ? <p className="text-sm text-stone-500">None yet.</p> : (
            <ul className="divide-y divide-line text-sm">
              {tokens.map((t) => (
                <li key={t.id} className="flex items-center justify-between py-2">
                  <span>{t.label} · created {new Date(t.created_at).toLocaleDateString()}{t.last_used_at ? ` · used ${new Date(t.last_used_at).toLocaleString()}` : ""}</span>
                  <button className="btn-ghost p-2 text-red-600" aria-label="Revoke token" onClick={() => revoke(t.id)}><Trash2 className="h-4 w-4" /></button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
      <section className="card flex items-start gap-4 p-6 lg:col-span-2">
        <div className="min-w-0 flex-1">
          <h2 className="flex items-center gap-2 text-xl font-bold"><Code2 className="h-5 w-5 text-brand-600" />Developer mode</h2>
          <p className="mt-1 text-sm text-stone-600">On: Genie's replies show each MCP tool call with its arguments, result and timing, and the menu shows the MCP playground and status page. Off: you see the same steps in plain words ("Checked the menu", "Updated your cart"). Saved in this browser.</p>
        </div>
        <button role="switch" aria-checked={dev} aria-label="Developer mode" data-testid="dev-mode-switch" onClick={() => setDev(!dev)} className={`relative mt-1 h-7 w-12 shrink-0 rounded-full transition ${dev ? "bg-brand-600" : "bg-stone-300"}`}>
          <span className={`absolute top-1 h-5 w-5 rounded-full bg-white shadow transition-all ${dev ? "left-6" : "left-1"}`} />
        </button>
      </section>
    </div>
  );
}
