import { Activity, ClipboardList, Compass, FlaskConical, LogOut, MessageCircle, User, Users } from "lucide-react";
import { motion } from "motion/react";
import { Link, NavLink, Outlet, useLocation } from "react-router";
import { useAuth } from "../lib/auth";
import { useLive } from "../lib/live";
import { useDevMode } from "../lib/devmode";
import { Avatar, ThemeButton, ThemeSwitch } from "./ui";

const NAV = [
  { to: "/app/chat", label: "Genie", icon: MessageCircle },
  { to: "/app/explore", label: "Explore", icon: Compass },
  { to: "/app/orders", label: "Orders", icon: ClipboardList },
  { to: "/app/groups", label: "Group", icon: Users },
  { to: "/app/profile", label: "Profile", icon: User },
];

/** The Genie mark: a lamp-spark on a saffron-to-chilli tile. */
export function LogoMark({ className = "h-9 w-9" }: { className?: string }) {
  return (
    <span className={`relative flex shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-saffron via-brand-500 to-chilli text-white shadow-glow ${className}`}>
      <svg viewBox="0 0 24 24" className="h-[55%] w-[55%]" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M12 3v3M12 18v3M3 12h3M18 12h3" />
        <path d="M12 8.5c.6 2 1.5 2.9 3.5 3.5-2 .6-2.9 1.5-3.5 3.5-.6-2-1.5-2.9-3.5-3.5 2-.6 2.9-1.5 3.5-3.5Z" fill="currentColor" />
      </svg>
    </span>
  );
}

export function Logo({ small }: { small?: boolean }) {
  return (
    <span className="flex items-center gap-2.5">
      <LogoMark className={small ? "h-8 w-8" : "h-9 w-9"} />
      <span className={`font-display font-bold tracking-tight ${small ? "text-base" : "text-lg"}`}>Twiggy <span className="text-gradient">Genie</span></span>
    </span>
  );
}

function SideLink({ to, label, icon: Icon, external }: { to: string; label: string; icon: typeof Compass; external?: boolean }) {
  const { pathname } = useLocation();
  const active = !external && pathname.startsWith(to);
  const Comp: any = external ? Link : NavLink;
  return (
    <Comp to={to} className={`group relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold transition ${active ? "text-ink" : "text-stone-500 hover:text-ink"}`}>
      {active && <motion.span layoutId="nav-active" className="absolute inset-0 rounded-xl border border-line bg-surface shadow-card" transition={{ type: "spring", stiffness: 500, damping: 38 }} />}
      {active && <motion.span layoutId="nav-bar" className="absolute -left-4 top-2 bottom-2 w-1 rounded-r-full bg-gradient-to-b from-saffron to-chilli" />}
      <span className={`relative flex h-7 w-7 items-center justify-center rounded-lg transition ${active ? "bg-gradient-to-br from-brand-500 to-chilli text-white shadow-glow" : "bg-stone-100 text-stone-500 group-hover:text-ink"}`}><Icon className="h-4 w-4" /></span>
      <span className="relative">{label}</span>
    </Comp>
  );
}

export function AppLayout() {
  const { user, logout } = useAuth();
  const { connected } = useLive();
  const [dev] = useDevMode();
  return (
    <div className="flex h-full flex-col md:flex-row">
      <aside className="hidden w-64 shrink-0 flex-col border-r border-line bg-stone-50/60 px-4 py-5 backdrop-blur md:flex">
        <Link to="/" className="px-1"><Logo /></Link>
        <nav className="mt-8 space-y-1" aria-label="Main">
          {NAV.map((n) => <SideLink key={n.to} {...n} />)}
          {dev && <>
            <p className="px-3 pb-1 pt-6 text-[10px] font-bold uppercase tracking-[0.16em] text-stone-400">For builders</p>
            <SideLink to="/app/playground" label="MCP playground" icon={FlaskConical} />
            <SideLink to="/status" label="Status" icon={Activity} external />
          </>}
        </nav>
        <div className="mt-auto space-y-3">
          <ThemeSwitch full />
          <div className="card flex items-center gap-3 p-3">
            <Avatar name={user?.name ?? "?"} />
            <div className="min-w-0 flex-1 text-xs">
              <p className="truncate font-semibold text-ink">{user?.name}</p>
              <p className="truncate text-stone-500">{user?.city} · {user?.diet}</p>
              <p className="mt-0.5 flex items-center gap-1.5 text-stone-500">
                <span className="relative flex h-2 w-2">{connected && <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-green-500 opacity-60" />}<span className={`relative inline-flex h-2 w-2 rounded-full ${connected ? "bg-green-500" : "bg-stone-300"}`} /></span>
                {connected ? "Live" : "Connecting…"}
              </p>
            </div>
            <button className="btn-ghost h-8 w-8 p-0" aria-label="Log out" title="Log out" onClick={logout}><LogOut className="h-4 w-4" /></button>
          </div>
        </div>
      </aside>
      <header className="glass sticky top-0 z-30 flex items-center justify-between border-b px-4 py-2.5 md:hidden">
        <Link to="/"><Logo small /></Link>
        <div className="flex items-center gap-1"><ThemeButton /><button className="btn-ghost h-9 w-9 p-0" aria-label="Log out" onClick={logout}><LogOut className="h-4 w-4" /></button></div>
      </header>
      <main className="min-h-0 flex-1 overflow-y-auto"><Outlet /></main>
      <nav className="glass grid grid-cols-5 border-t pb-[env(safe-area-inset-bottom)] md:hidden" aria-label="Main mobile">
        {NAV.map(({ to, label, icon: Icon }) => (
          <NavLink key={to} to={to} className={({ isActive }) => `relative flex flex-col items-center gap-0.5 py-2 text-[11px] font-semibold transition ${isActive ? "text-brand-600" : "text-stone-500"}`}>
            {({ isActive }) => (<>
              {isActive && <motion.span layoutId="mnav" className="absolute inset-x-4 top-0 h-0.5 rounded-full bg-gradient-to-r from-saffron to-chilli" />}
              <Icon className="h-5 w-5" />{label}
            </>)}
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
