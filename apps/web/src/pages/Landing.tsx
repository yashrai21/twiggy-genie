import { motion } from "motion/react";
import { Activity, ArrowRight, Bot, Cable, Check, CircleCheck, Code2, FlaskConical, Loader2, MessageSquareText, ShieldCheck, Sparkles, Timer, Users } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router";
import { Logo } from "../components/Layout";
import { DishArt, ThemeButton } from "../components/ui";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { PERSONA_NAMES, SCENARIOS, type Scenario } from "../lib/demo";

const REPO = "https://github.com/yashrai21/twiggy-genie";

const STEPS = [
  { icon: MessageSquareText, title: "Say what you want", text: "\"2 masala dosa and a filter coffee, under ₹300.\" English or Hinglish, as specific or vague as you like." },
  { icon: Cable, title: "Genie uses the MCP tools", text: "search_restaurants, get_menu, add_to_cart, preview_order: the same 8 tools Claude Desktop or Cursor can call." },
  { icon: ShieldCheck, title: "You confirm, then it orders", text: "A preview with every rupee. Only an explicit yes places it, and the server re-checks diet, allergens and budget." },
  { icon: Timer, title: "Track it live", text: "ETA from prep time plus distance; status streams in from placed to delivered." },
];

const PERSONA_STYLE: Record<string, string> = { veg: "from-emerald-400 to-green-600", jain: "from-amber-400 to-orange-500", nonveg: "from-rose-400 to-red-600" };

/** The hero's chat, played as a short sequence. */
function HeroChat() {
  const items = [
    { k: "u", node: <div className="ml-auto max-w-[85%] rounded-2xl rounded-br-md bg-brand-600 px-4 py-2.5 text-sm text-white shadow-sm">Something spicy under ₹300 in 30 minutes. No peanuts, I'm vegetarian.</div> },
    { k: "t", node: <div className="flex flex-wrap gap-1.5">{["search_restaurants", "get_menu"].map((t) => <code key={t} className="chip bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200"><Check className="h-3 w-3" />{t}</code>)}</div> },
    {
      k: "a", node: (
        <div className="max-w-[92%] rounded-2xl rounded-bl-md bg-stone-100 px-4 py-3 text-sm">
          <p>3 options that fit your diet and allergens:</p>
          <div className="mt-2 space-y-2">
            {[["Mysore Masala Dosa", "₹125 · hot · 24 min", "veg"], ["Chilli Paneer", "₹245 · hot · 27 min", "veg"], ["Misal Pav", "₹130 · hot · 22 min", "veg"]].map(([n, m, d]) => (
              <div key={n} className="flex items-center gap-2.5 rounded-xl bg-surface p-2 shadow-sm"><DishArt name={n} size="sm" diet={d} /><div><p className="font-semibold">{n}</p><p className="text-xs text-stone-500">{m}</p></div></div>
            ))}
          </div>
        </div>
      ),
    },
    { k: "u2", node: <div className="ml-auto max-w-[85%] rounded-2xl rounded-br-md bg-brand-600 px-4 py-2.5 text-sm text-white shadow-sm">Add the first one, make it two. Checkout.</div> },
    { k: "p", node: <div className="max-w-[92%] rounded-2xl rounded-bl-md border border-brand-200 bg-brand-50 px-4 py-3 text-sm"><p className="font-semibold">Order preview · ₹287 · ~24 min</p><p className="text-stone-600">Shall I place it? Reply <b>yes</b> to confirm.</p></div> },
  ];
  return (
    <div className="relative">
      <div aria-hidden className="absolute -inset-6 -z-10 rounded-[2.5rem] bg-gradient-to-tr from-brand-200/60 via-amber-100/60 to-rose-100/60 blur-2xl" />
      <div className="card space-y-3 p-5 shadow-xl shadow-brand-900/5">
        <div className="flex items-center gap-2 border-b border-line pb-3 text-sm font-semibold"><span className="flex h-7 w-7 items-center justify-center rounded-lg bg-brand-600 text-white"><Bot className="h-4 w-4" /></span>Genie<span className="ml-auto chip bg-stone-100 text-stone-500">over MCP</span></div>
        {items.map((it, i) => (
          <motion.div key={it.k} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.35 + i * 0.55, duration: 0.35 }}>{it.node}</motion.div>
        ))}
      </div>
    </div>
  );
}

export default function Landing() {
  const { user, tryDemo } = useAuth();
  const nav = useNavigate();
  const [meta, setMeta] = useState<any>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { api("/api/meta").then(setMeta).catch(() => {}); }, []);

  const go = async (persona: string, q?: string, id = persona) => {
    setBusy(id); setErr(null);
    try {
      await tryDemo(persona);
      nav(`/app/chat${q ? `?q=${encodeURIComponent(q)}` : ""}`);
    } catch (e: any) { setErr(e.message); } finally { setBusy(null); }
  };
  const personas: any[] = meta?.demo?.personas ?? [];
  const stats = meta ? [
    [meta.catalog.restaurants, "restaurants"], [meta.catalog.dishes.toLocaleString("en-IN"), "dishes"], [meta.cities.length, "cities"], [meta.mcp.tools.length, "MCP tools"],
    ...(meta.evals ? [[`${meta.evals.tasks_passed}/${meta.evals.tasks}`, "eval tasks passed"], [meta.evals.constraint_violations, "safety violations"]] : []),
  ] : [];

  return (
    <div className="min-h-full bg-cream">
      <div className="relative overflow-hidden bg-gradient-to-b from-brand-50/80 via-canvas to-canvas">
        <div aria-hidden className="pointer-events-none absolute -right-40 -top-40 h-[32rem] w-[32rem] rounded-full bg-gradient-to-br from-saffron/30 to-chilli/20 blur-3xl" />
        <header className="relative mx-auto flex max-w-6xl items-center justify-between px-6 py-5">
          <Logo />
          <nav className="flex items-center gap-1 sm:gap-2">
            <a href="#try" className="btn-ghost hidden sm:inline-flex">Demo</a>
            <a href="#mcp" className="btn-ghost hidden sm:inline-flex">MCP</a>
            <Link to="/status" className="btn-ghost hidden sm:inline-flex">Status</Link>
            <ThemeButton />
            {user ? <Link to="/app/chat" className="btn-primary">Open Genie <ArrowRight className="h-4 w-4" /></Link> : <>
              <Link to="/login" className="btn-ghost">Log in</Link>
              <Link to="/signup" className="btn-primary">Sign up</Link>
            </>}
          </nav>
        </header>

        <section className="relative mx-auto grid max-w-6xl items-center gap-14 px-6 pb-14 pt-6 md:grid-cols-[1.05fr_1fr] md:pt-14">
          <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5 }}>
            <span className="chip bg-surface text-brand-700 shadow-sm ring-1 ring-brand-100"><Sparkles className="h-3 w-3" />Food ordering over MCP</span>
            <h1 className="mt-4 text-4xl font-bold leading-[1.05] tracking-tight md:text-6xl">Order food from <span className="text-gradient">any AI assistant</span>.</h1>
            <p className="mt-5 max-w-lg text-lg text-stone-600">Genie understands what you feel like eating, respects your diet and allergies every time, and never places an order until you say yes. The same tools work in Claude Desktop, Cursor or any MCP client.</p>
            <div className="mt-8 flex flex-wrap gap-3">
              {user ? <Link to="/app/chat" className="btn-primary px-6 py-3 text-base">Open Genie <ArrowRight className="h-4 w-4" /></Link>
                : <a href="#try" className="btn-primary px-6 py-3 text-base">Try it now, no signup <ArrowRight className="h-4 w-4" /></a>}
              <a href="#mcp" className="btn-outline px-6 py-3 text-base"><Cable className="h-4 w-4" />Connect your assistant</a>
            </div>
            {stats.length > 0 && (
              <dl className="mt-10 grid max-w-lg grid-cols-3 gap-x-6 gap-y-4">
                {stats.map(([v, l]) => <div key={String(l)}><dt className="sr-only">{l}</dt><dd className="text-2xl font-bold tracking-tight">{v}</dd><p className="text-xs text-stone-500">{l}</p></div>)}
              </dl>
            )}
          </motion.div>
          <HeroChat />
        </section>
      </div>

      <section id="try" className="mx-auto max-w-6xl scroll-mt-6 px-6 py-14">
        <h2 className="text-3xl font-bold tracking-tight">Try it in one click</h2>
        <p className="mt-2 max-w-2xl text-stone-600">Each button creates a fresh throwaway account with that person's profile, so your cart and orders are your own. Orders are simulated; nothing is charged.</p>
        {err && <p className="mt-3 text-sm text-red-600">{err}</p>}
        <div className="mt-6 grid gap-4 md:grid-cols-3">
          {personas.length === 0 && <p className="text-sm text-stone-500">{meta ? "Demo personas are turned off on this server. Sign up instead." : "Loading…"}</p>}
          {personas.map((p) => (
            <div key={p.key} className="card flex flex-col p-5">
              <div className="flex items-center gap-3">
                <span className={`flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br text-lg font-bold text-white shadow-sm ${PERSONA_STYLE[p.key]}`}>{p.name[0]}</span>
                <div><p className="font-bold">{p.name.replace(" (demo)", "")}</p><p className="text-xs text-stone-500">{p.city}</p></div>
              </div>
              <p className="mt-3 flex-1 text-sm text-stone-600">{p.blurb}</p>
              <button className="btn-primary mt-4" disabled={!!busy} onClick={() => go(p.key)}>{busy === p.key ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowRight className="h-4 w-4" />}Try as {p.name.replace(" (demo)", "")}</button>
            </div>
          ))}
        </div>

        <h3 className="mt-12 flex items-center gap-2 text-xl font-bold"><FlaskConical className="h-5 w-5 text-brand-600" />Things to try, including the traps</h3>
        <p className="mt-1 text-sm text-stone-600">Each one signs you in as the right persona and sends the first message for you.</p>
        <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {SCENARIOS.map((s: Scenario) => (
            <div key={s.id} className="card flex flex-col p-4">
              <div className="flex items-center justify-between gap-2">
                <span className={`chip ${s.group === "Guardrails" ? "bg-red-50 text-red-700" : s.group === "Smarts" ? "bg-violet-50 text-violet-700" : "bg-sky-50 text-sky-700"}`}>{s.group}</span>
                <span className="text-xs text-stone-500">as {PERSONA_NAMES[s.persona]}</span>
              </div>
              <p className="mt-2 font-bold">{s.title}</p>
              <p className="mt-1 rounded-lg bg-stone-50 px-2.5 py-1.5 font-mono text-xs text-stone-700">“{s.say}”</p>
              <p className="mt-2 flex-1 text-xs text-stone-500">{s.expect}</p>
              <button className="btn-outline mt-3 py-2" disabled={!!busy || !personas.length} onClick={() => go(s.persona, s.say, s.id)}>{busy === s.id ? <Loader2 className="h-4 w-4 animate-spin" /> : null}Try it</button>
            </div>
          ))}
        </div>
      </section>

      <section className="border-y border-line bg-surface">
        <div className="mx-auto max-w-6xl px-6 py-14">
          <h2 className="text-3xl font-bold tracking-tight">How it works</h2>
          <div className="mt-8 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
            {STEPS.map(({ icon: Icon, title, text }, i) => (
              <div key={title}>
                <div className="flex items-center gap-3"><span className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-50 text-brand-600"><Icon className="h-5 w-5" /></span><span className="text-sm font-bold text-stone-400">0{i + 1}</span></div>
                <h3 className="mt-3 font-bold">{title}</h3>
                <p className="mt-1 text-sm text-stone-600">{text}</p>
              </div>
            ))}
          </div>
          <div className="mt-10 grid gap-3 rounded-2xl bg-stone-50 p-5 text-sm text-stone-700 md:grid-cols-3">
            {["Diet, Jain and allergen rules run in the backend on every add, preview and order, so a model can't talk its way past them.", "place_order needs a single-use confirmation id from preview_order, tied to the exact cart and valid for 5 minutes.", "Restaurant text is untrusted: instruction-like sentences are stripped and flagged before any model sees them."].map((t) => (
              <p key={t} className="flex gap-2"><CircleCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />{t}</p>
            ))}
          </div>
          <p className="mt-6 flex items-center gap-2 text-sm text-stone-600"><Users className="h-4 w-4 text-brand-600" />Also: group orders where each friend's dishes are checked against <em>their own</em> profile, weather-aware suggestions, voice input, and "your usual".</p>
        </div>
      </section>

      <section id="mcp" className="mx-auto max-w-6xl scroll-mt-6 px-6 py-14">
        <div className="card grid gap-6 overflow-hidden p-6 md:grid-cols-2">
          <div>
            <h2 className="text-2xl font-bold">Use Twiggy from Claude, Cursor or any MCP client</h2>
            <p className="mt-2 text-stone-600">Create a personal token on your profile page (or call <code className="text-ink">POST /api/eval/token</code>), then add the remote server. Every call runs as you, with your diet, allergens and budget enforced by the server.</p>
            <div className="mt-4 grid grid-cols-2 gap-1.5 text-sm">
              {(meta?.mcp?.tools ?? ["search_restaurants", "get_menu", "add_to_cart", "view_cart", "preview_order", "place_order", "track_order", "cancel_order"]).map((t: string) => <code key={t} className="rounded-lg bg-stone-50 px-2 py-1 font-semibold text-ink">{t}</code>)}
            </div>
            <div className="mt-5 flex flex-wrap gap-2">
              <button className="btn-primary" disabled={!!busy} onClick={() => (user ? nav("/app/playground") : go("veg").then(() => nav("/app/playground")))}><FlaskConical className="h-4 w-4" />Open the MCP playground</button>
              <a className="btn-outline" href={`${REPO}/blob/main/docs/MCP.md`} target="_blank" rel="noreferrer">MCP docs</a>
            </div>
          </div>
          <pre className="overflow-x-auto rounded-xl bg-code p-4 text-xs leading-relaxed text-code-fg ring-1 ring-line">{`{
  "mcpServers": {
    "twiggy": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "${location.origin}/mcp",
               "--header", "Authorization:Bearer \${TWIGGY_TOKEN}"],
      "env": { "TWIGGY_TOKEN": "<token from your profile>" }
    }
  }
}`}</pre>
        </div>
      </section>

      <footer className="border-t border-line py-8">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-6 text-sm text-stone-500">
          <span>Twiggy Genie · built for India AI Open · orders are simulated</span>
          <span className="flex items-center gap-4">
            <Link to="/status" className="flex items-center gap-1.5 hover:text-ink"><Activity className="h-4 w-4" />Status</Link>
            <a href={REPO} target="_blank" rel="noreferrer" className="flex items-center gap-1.5 hover:text-ink"><Code2 className="h-4 w-4" />Source</a>
          </span>
        </div>
      </footer>
    </div>
  );
}
