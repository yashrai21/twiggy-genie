import { AlertTriangle, Flame, Leaf, Loader2, Monitor, Moon, Sun } from "lucide-react";
import { motion } from "motion/react";
import type { ReactNode } from "react";
import { useTheme, type ThemeMode } from "../lib/theme";
import { foodEmoji, foodGradient, spiceLabel } from "../lib/food";

export function DishArt({ name, size = "md", src, diet }: { name: string; size?: "sm" | "md" | "lg"; src?: string | null; diet?: string }) {
  const cls = size === "sm" ? "h-11 w-11 text-xl rounded-xl" : size === "lg" ? "h-28 w-full text-5xl rounded-2xl" : "h-16 w-16 text-3xl rounded-2xl";
  if (src) return <img src={src} alt="" className={`${cls} object-cover`} />;
  return (
    <div aria-hidden className={`${cls} relative flex shrink-0 items-center justify-center overflow-hidden ring-1 ring-inset ring-black/5 dark:ring-white/10 dark:brightness-[.8] dark:saturate-[1.15]`} style={{ background: foodGradient(name) }}>
      <span className="absolute -right-3 -top-3 h-2/3 w-2/3 rounded-full bg-white/30 blur-md" />
      <span className="relative drop-shadow-[0_4px_6px_rgba(0,0,0,0.25)]">{foodEmoji(name, diet)}</span>
    </div>
  );
}

const CUISINE_THEME: Record<string, [string, string]> = {
  "north indian": ["#f97316", "#b91c1c"], "south indian": ["#16a34a", "#a3e635"], biryani: ["#d97706", "#7c2d12"],
  chinese: ["#dc2626", "#f59e0b"], "street food": ["#facc15", "#ea580c"], pizza: ["#ef4444", "#fb923c"], italian: ["#ef4444", "#fb923c"],
  healthy: ["#22c55e", "#0d9488"], seafood: ["#0ea5e9", "#1d4ed8"], desserts: ["#ec4899", "#a855f7"],
};

/** Restaurant cover art: a cuisine-coloured backdrop with its top dishes, no external images. */
export function Cover({ cuisines, dishes, height = "h-36", children }: { cuisines: string[]; dishes: { name: string; diet_type?: string }[]; height?: string; children?: ReactNode }) {
  const key = cuisines.map((c) => c.toLowerCase()).find((c) => CUISINE_THEME[c]) ?? "";
  const [a, b] = CUISINE_THEME[key] ?? ["#fb923c", "#e11d48"];
  const picks = dishes.slice(0, 3);
  while (picks.length < 3 && dishes.length) picks.push(dishes[picks.length % dishes.length]);
  const emojis = picks.map((d) => foodEmoji(d.name, d.diet_type));
  return (
    <div aria-hidden className={`relative ${height} overflow-hidden dark:brightness-[.85]`} style={{ background: `linear-gradient(135deg, ${a}, ${b})` }}>
      <div className="absolute inset-0 opacity-25" style={{ backgroundImage: "radial-gradient(rgba(255,255,255,.9) 1px, transparent 1.4px)", backgroundSize: "14px 14px" }} />
      <div className="absolute -right-10 -top-10 h-40 w-40 rounded-full bg-surface/15" />
      <div className="absolute -bottom-12 -left-6 h-32 w-32 rounded-full bg-black/10" />
      <div className="absolute inset-0 flex items-center justify-center gap-1">
        {emojis[1] && <span className="-rotate-12 text-4xl opacity-90 drop-shadow-lg">{emojis[1]}</span>}
        <span className="text-6xl drop-shadow-xl">{emojis[0] ?? "🍽️"}</span>
        {emojis[2] && <span className="rotate-12 text-4xl opacity-90 drop-shadow-lg">{emojis[2]}</span>}
      </div>
      {children}
    </div>
  );
}

/** Indian food-label style marks: green square = veg, red = non-veg, amber = egg. */
export function DietMark({ type }: { type: string }) {
  const color = type === "veg" ? "border-green-600 text-green-600" : type === "egg" ? "border-amber-500 text-amber-500" : "border-red-600 text-red-600";
  const label = type === "veg" ? "Vegetarian" : type === "egg" ? "Contains egg" : "Non-vegetarian";
  return (
    <span title={label} aria-label={label} className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-[3px] border-2 ${color}`}>
      <span className="h-1.5 w-1.5 rounded-full bg-current" />
    </span>
  );
}

export function Spice({ level }: { level: number }) {
  if (level <= 0) return <span className="text-xs text-stone-400">No spice</span>;
  return (
    <span className="inline-flex items-center gap-0.5 text-xs text-red-500" title={spiceLabel(level)}>
      {Array.from({ length: level }).map((_, i) => <Flame key={i} className="h-3 w-3 fill-current" />)}
      <span className="ml-0.5 text-stone-500">{spiceLabel(level)}</span>
    </span>
  );
}

export function JainChip() {
  return <span className="chip bg-emerald-50 text-emerald-700"><Leaf className="h-3 w-3" />Jain</span>;
}

export function Spinner({ label }: { label?: string }) {
  return <div className="flex items-center gap-2 text-sm text-stone-500"><Loader2 className="h-4 w-4 animate-spin" />{label}</div>;
}

export function ErrorNote({ children }: { children: ReactNode }) {
  return <div role="alert" className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-700"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />{children}</div>;
}

export function Empty({ icon, title, children }: { icon: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
      <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-3xl bg-gradient-to-br from-brand-50 to-brand-100 text-brand-600 ring-1 ring-brand-200/60">{icon}</div>
      <p className="font-display text-lg font-semibold">{title}</p>
      {children && <div className="mt-1 max-w-sm text-sm text-stone-500">{children}</div>}
    </div>
  );
}

/** Tiny safe markdown: **bold**, - lists, 1. lists, line breaks. Renders React nodes, never raw HTML. */
export function Markdown({ text }: { text: string }) {
  const inline = (s: string) => s.split(/(\*\*[^*]+\*\*)/g).map((p, i) => (p.startsWith("**") && p.endsWith("**") ? <strong key={i}>{p.slice(2, -2)}</strong> : <span key={i}>{p}</span>));
  const blocks: ReactNode[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  const flush = () => {
    if (!list) return;
    const Tag = list.ordered ? "ol" : "ul";
    blocks.push(<Tag key={blocks.length} className={`my-1.5 space-y-1 pl-5 ${list.ordered ? "list-decimal" : "list-disc"}`}>{list.items.map((it, i) => <li key={i}>{inline(it)}</li>)}</Tag>);
    list = null;
  };
  for (const line of text.split("\n")) {
    const ul = line.match(/^\s*[-•*]\s+(.*)/);
    const ol = line.match(/^\s*\d+[.)]\s+(.*)/);
    if (ul || ol) {
      const ordered = !!ol;
      if (!list || list.ordered !== ordered) { flush(); list = { ordered, items: [] }; }
      list.items.push((ul ?? ol)![1]);
    } else {
      flush();
      if (line.trim()) blocks.push(<p key={blocks.length} className="my-1">{inline(line)}</p>);
    }
  }
  flush();
  return <div className="leading-relaxed">{blocks}</div>;
}

const THEME_OPTS: { mode: ThemeMode; icon: typeof Sun; label: string }[] = [
  { mode: "light", icon: Sun, label: "Light" },
  { mode: "dark", icon: Moon, label: "Dark" },
  { mode: "system", icon: Monitor, label: "System" },
];

/** Segmented light / dark / system switch. */
export function ThemeSwitch({ full }: { full?: boolean }) {
  const { mode, setMode } = useTheme();
  return (
    <div role="radiogroup" aria-label="Theme" className={`relative flex rounded-xl border border-line bg-stone-100/70 p-1 ${full ? "w-full" : ""}`}>
      {THEME_OPTS.map(({ mode: m, icon: Icon, label }) => (
        <button key={m} role="radio" aria-checked={mode === m} title={label} onClick={() => setMode(m)} data-testid={`theme-${m}`}
          className={`relative z-10 flex flex-1 items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${mode === m ? "text-ink" : "text-stone-500 hover:text-ink"}`}>
          {mode === m && <motion.span layoutId="theme-pill" className="absolute inset-0 -z-10 rounded-lg bg-surface shadow-card" transition={{ type: "spring", stiffness: 500, damping: 35 }} />}
          <Icon className="h-3.5 w-3.5" />{full && label}
        </button>
      ))}
    </div>
  );
}

/** One-tap sun/moon button for tight headers. */
export function ThemeButton({ className = "" }: { className?: string }) {
  const { resolved, toggle } = useTheme();
  const dark = resolved === "dark";
  return (
    <button onClick={toggle} aria-label={dark ? "Switch to light mode" : "Switch to dark mode"} title={dark ? "Light mode" : "Dark mode"} data-testid="theme-toggle"
      className={`btn-ghost relative h-9 w-9 overflow-hidden p-0 ${className}`}>
      <motion.span key={resolved} initial={{ y: 14, opacity: 0, rotate: -40 }} animate={{ y: 0, opacity: 1, rotate: 0 }} transition={{ type: "spring", stiffness: 400, damping: 22 }}>
        {dark ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
      </motion.span>
    </button>
  );
}

export function Skeleton({ className = "" }: { className?: string }) {
  return <div aria-hidden className={`skeleton ${className}`} />;
}

/** Gradient initials, used for the signed-in user and group members. */
export function Avatar({ name, size = "md" }: { name: string; size?: "sm" | "md" }) {
  const initials = name.split(/\s+/).map((p) => p[0]).slice(0, 2).join("").toUpperCase();
  return <span className={`inline-flex shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-saffron to-chilli font-bold text-white shadow-sm ${size === "sm" ? "h-7 w-7 text-[10px]" : "h-9 w-9 text-xs"}`}>{initials}</span>;
}

export function PageHeader({ title, subtitle, eyebrow, actions }: { title: ReactNode; subtitle?: ReactNode; eyebrow?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div>
        {eyebrow && <p className="mb-1 text-xs font-bold uppercase tracking-[0.14em] text-brand-600">{eyebrow}</p>}
        <h1 className="text-3xl font-bold sm:text-4xl">{title}</h1>
        {subtitle && <p className="mt-1.5 text-sm text-stone-500">{subtitle}</p>}
      </div>
      {actions}
    </div>
  );
}
