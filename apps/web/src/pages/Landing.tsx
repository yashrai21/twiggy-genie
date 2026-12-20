import { motion } from "motion/react";
import { ArrowRight, Bot, Cable, ShieldCheck, Timer } from "lucide-react";
import { Link } from "react-router";
import { Logo } from "../components/Layout";
import { DishArt } from "../components/ui";
import { useAuth } from "../lib/auth";

const FEATURES = [
  { icon: Bot, title: "Talk, don't tap", text: "\"Something spicy under ₹300 in 30 minutes, no peanuts.\" Genie searches, builds your cart and edits it as you go." },
  { icon: ShieldCheck, title: "Safe by construction", text: "Diet, Jain and allergen rules are enforced in the backend. Nothing is ordered without a preview and your explicit yes." },
  { icon: Cable, title: "Works in any AI assistant", text: "The same tools are a remote MCP server. Connect Claude Desktop, Cursor or MCP Inspector with one token." },
  { icon: Timer, title: "Live tracking", text: "Real ETAs from prep time and distance, then live status from placed to delivered." },
];

export default function Landing() {
  const { user } = useAuth();
  return (
    <div className="min-h-full bg-gradient-to-b from-brand-50 via-cream to-cream">
      <header className="mx-auto flex max-w-6xl items-center justify-between px-6 py-5">
        <Logo />
        <div className="flex gap-2">
          {user ? <Link to="/app/chat" className="btn-primary">Open Genie <ArrowRight className="h-4 w-4" /></Link> : <>
            <Link to="/login" className="btn-ghost">Log in</Link>
            <Link to="/signup" className="btn-primary">Get started</Link>
          </>}
        </div>
      </header>

      <section className="mx-auto grid max-w-6xl items-center gap-12 px-6 pb-16 pt-8 md:grid-cols-2 md:pt-16">
        <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5 }}>
          <span className="chip bg-white text-brand-700 shadow-sm">Food ordering over MCP</span>
          <h1 className="mt-4 text-4xl font-extrabold leading-tight tracking-tight md:text-6xl">Order food from <span className="text-brand-600">any AI assistant</span>.</h1>
          <p className="mt-5 max-w-lg text-lg text-stone-600">Twiggy Genie understands what you feel like eating, respects your diet and allergies every time, and never places an order until you say yes.</p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link to={user ? "/app/chat" : "/signup"} className="btn-primary px-6 py-3 text-base">Start ordering <ArrowRight className="h-4 w-4" /></Link>
            <a href="#mcp" className="btn-outline px-6 py-3 text-base">Connect Claude Desktop</a>
          </div>
        </motion.div>

        <motion.div initial={{ opacity: 0, scale: 0.97 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.5, delay: 0.15 }} className="card space-y-3 p-5">
          <div className="ml-auto max-w-[85%] rounded-2xl rounded-br-md bg-brand-600 px-4 py-2.5 text-sm text-white">Something spicy under ₹300 that arrives in 30 minutes. No peanuts, I'm vegetarian.</div>
          <div className="flex flex-wrap gap-1.5">{["search_restaurants", "get_menu"].map((t) => <code key={t} className="chip bg-stone-100 text-stone-600">✓ {t}</code>)}</div>
          <div className="max-w-[92%] rounded-2xl rounded-bl-md bg-stone-100 px-4 py-3 text-sm">
            <p>Here are 3 options that fit:</p>
            <div className="mt-2 space-y-2">
              {[["Mysore Masala Dosa", "₹125 · Hot · 24 min"], ["Chilli Paneer", "₹245 · Hot · 27 min"], ["Misal Pav", "₹130 · Hot · 22 min"]].map(([n, m]) => (
                <div key={n} className="flex items-center gap-2.5 rounded-xl bg-white p-2"><DishArt name={n} size="sm" /><div><p className="font-semibold">{n}</p><p className="text-xs text-stone-500">{m}</p></div></div>
              ))}
            </div>
          </div>
          <div className="ml-auto max-w-[85%] rounded-2xl rounded-br-md bg-brand-600 px-4 py-2.5 text-sm text-white">Add the first one, make it two.</div>
        </motion.div>
      </section>

      <section className="mx-auto grid max-w-6xl gap-4 px-6 pb-16 sm:grid-cols-2 lg:grid-cols-4">
        {FEATURES.map(({ icon: Icon, title, text }) => (
          <div key={title} className="card p-5"><Icon className="h-6 w-6 text-brand-600" /><h3 className="mt-3 font-bold">{title}</h3><p className="mt-1 text-sm text-stone-600">{text}</p></div>
        ))}
      </section>

      <section id="mcp" className="mx-auto max-w-6xl px-6 pb-20">
        <div className="card grid gap-6 p-6 md:grid-cols-2">
          <div>
            <h2 className="text-2xl font-extrabold">Use Twiggy from Claude, Cursor or any MCP client</h2>
            <p className="mt-2 text-stone-600">Create a personal token on your profile page, then add the remote server. Every call runs as you, with your diet, allergens and budget enforced.</p>
            <ul className="mt-4 space-y-1 text-sm text-stone-600">
              {["search_restaurants", "get_menu", "add_to_cart", "view_cart", "preview_order", "place_order", "track_order", "cancel_order"].map((t) => <li key={t}><code className="font-semibold text-ink">{t}</code></li>)}
            </ul>
          </div>
          <pre className="overflow-x-auto rounded-xl bg-ink p-4 text-xs leading-relaxed text-stone-100">{`{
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
      <footer className="border-t border-stone-200 py-6 text-center text-xs text-stone-500">Twiggy Genie · built for India AI Open</footer>
    </div>
  );
}
