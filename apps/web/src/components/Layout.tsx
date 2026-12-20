import { Activity, ClipboardList, Compass, FlaskConical, LogOut, MessageCircle, Sparkles, User, Users } from "lucide-react";
import { Link, NavLink, Outlet } from "react-router";
import { useAuth } from "../lib/auth";
import { useLive } from "../lib/live";

const NAV = [
  { to: "/app/chat", label: "Genie", icon: MessageCircle },
  { to: "/app/explore", label: "Explore", icon: Compass },
  { to: "/app/orders", label: "Orders", icon: ClipboardList },
  { to: "/app/groups", label: "Group", icon: Users },
  { to: "/app/profile", label: "Profile", icon: User },
];

export function Logo({ small }: { small?: boolean }) {
  return (
    <span className="flex items-center gap-2 font-extrabold tracking-tight">
      <span className={`flex items-center justify-center rounded-xl bg-brand-600 text-white shadow-sm ${small ? "h-8 w-8" : "h-9 w-9"}`}><Sparkles className="h-4 w-4" /></span>
      <span className={small ? "text-base" : "text-lg"}>Twiggy <span className="text-brand-600">Genie</span></span>
    </span>
  );
}

export function AppLayout() {
  const { user, logout } = useAuth();
  const { connected } = useLive();
  return (
    <div className="flex h-full flex-col md:flex-row">
      <aside className="hidden w-60 shrink-0 flex-col border-r border-stone-200 bg-white px-4 py-5 md:flex">
        <Logo />
        <nav className="mt-8 space-y-1" aria-label="Main">
          {NAV.map(({ to, label, icon: Icon }) => (
            <NavLink key={to} to={to} className={({ isActive }) => `flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold transition ${isActive ? "bg-brand-50 text-brand-700" : "text-stone-600 hover:bg-stone-50"}`}>
              <Icon className="h-4.5 w-4.5" />{label}
            </NavLink>
          ))}
          <p className="px-3 pb-1 pt-5 text-[11px] font-bold uppercase tracking-wider text-stone-400">For builders</p>
          <NavLink to="/app/playground" className={({ isActive }) => `flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold transition ${isActive ? "bg-brand-50 text-brand-700" : "text-stone-600 hover:bg-stone-50"}`}><FlaskConical className="h-4.5 w-4.5" />MCP playground</NavLink>
          <Link to="/status" className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold text-stone-600 transition hover:bg-stone-50"><Activity className="h-4.5 w-4.5" />Status</Link>
        </nav>
        <div className="mt-auto space-y-3">
          <div className="rounded-xl bg-stone-50 p-3 text-xs text-stone-600">
            <p className="font-semibold text-ink">{user?.name}</p>
            <p>{user?.city} · {user?.diet}</p>
            <p className="mt-1 flex items-center gap-1.5"><span className={`h-2 w-2 rounded-full ${connected ? "bg-green-500" : "bg-stone-300"}`} />{connected ? "Live updates on" : "Connecting…"}</p>
          </div>
          <button className="btn-ghost w-full justify-start" onClick={logout}><LogOut className="h-4 w-4" />Log out</button>
        </div>
      </aside>
      <header className="flex items-center justify-between border-b border-stone-200 bg-white px-4 py-3 md:hidden"><Logo small /><button className="btn-ghost p-2" aria-label="Log out" onClick={logout}><LogOut className="h-4 w-4" /></button></header>
      <main className="min-h-0 flex-1 overflow-y-auto"><Outlet /></main>
      <nav className="grid grid-cols-5 border-t border-stone-200 bg-white md:hidden" aria-label="Main mobile">
        {NAV.map(({ to, label, icon: Icon }) => (
          <NavLink key={to} to={to} className={({ isActive }) => `flex flex-col items-center gap-0.5 py-2 text-[11px] font-semibold ${isActive ? "text-brand-600" : "text-stone-500"}`}><Icon className="h-5 w-5" />{label}</NavLink>
        ))}
      </nav>
    </div>
  );
}
