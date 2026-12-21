import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router";
import { Logo } from "../components/Layout";
import { ErrorNote, ThemeSwitch } from "../components/ui";
import { useAuth } from "../lib/auth";

const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];
const ALLERGENS = ["peanut", "tree_nut", "dairy", "gluten", "egg", "soy", "shellfish", "fish", "sesame", "mustard"];
export const allergenLabel = (a: string) => a.replace("_", " ");

function Shell({ title, sub, children }: { title: string; sub: string; children: React.ReactNode }) {
  return (
    <div className="relative flex min-h-full items-center justify-center overflow-hidden px-4 py-10">
      <div aria-hidden className="pointer-events-none absolute -top-40 left-1/2 h-[30rem] w-[40rem] -translate-x-1/2 rounded-full bg-gradient-to-br from-saffron/25 to-chilli/15 blur-3xl" />
      <div className="absolute right-4 top-4"><ThemeSwitch /></div>
      <div className="relative w-full max-w-md">
        <Link to="/" className="mb-6 inline-block"><Logo /></Link>
        <div className="card p-6 shadow-lift sm:p-8"><h1 className="text-3xl font-bold">{title}</h1><p className="mb-6 mt-1 text-sm text-stone-500">{sub}</p>{children}</div>
      </div>
    </div>
  );
}

export function Login() {
  const { login } = useAuth();
  const nav = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try { await login(email, password); nav("/app/chat"); } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  };
  return (
    <Shell title="Welcome back" sub="Log in to order with Genie.">
      <form onSubmit={submit} className="space-y-4">
        <div><label className="label" htmlFor="email">Email</label><input id="email" className="input" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></div>
        <div><label className="label" htmlFor="pw">Password</label><input id="pw" className="input" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></div>
        {error && <ErrorNote>{error}</ErrorNote>}
        <button className="btn-primary w-full" disabled={busy}>{busy ? "Logging in…" : "Log in"}</button>
        <p className="text-center text-sm text-stone-500">New here? <Link className="font-semibold text-brand-600" to="/signup">Create an account</Link></p>
      </form>
    </Shell>
  );
}

export function ProfileFields({ v, set }: { v: any; set: (k: string, val: any) => void }) {
  const toggle = (a: string) => set("allergens", v.allergens.includes(a) ? v.allergens.filter((x: string) => x !== a) : [...v.allergens, a]);
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        <div><label className="label" htmlFor="name">Full name</label><input id="name" className="input" required value={v.name} onChange={(e) => set("name", e.target.value)} /></div>
        <div><label className="label" htmlFor="phone">Phone</label><input id="phone" className="input" inputMode="tel" value={v.phone ?? ""} onChange={(e) => set("phone", e.target.value)} /></div>
      </div>
      <div><label className="label" htmlFor="address">Delivery address</label><input id="address" className="input" required value={v.address} onChange={(e) => set("address", e.target.value)} /></div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div><label className="label" htmlFor="city">City</label><select id="city" className="input" value={v.city} onChange={(e) => set("city", e.target.value)}>{CITIES.map((c) => <option key={c}>{c}</option>)}</select></div>
        <div><label className="label" htmlFor="budget">Default budget (₹)</label><input id="budget" className="input" type="number" min={50} step={10} value={v.default_budget} onChange={(e) => set("default_budget", Number(e.target.value))} /></div>
      </div>
      <fieldset>
        <legend className="label">Diet</legend>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {[["veg", "Veg"], ["jain", "Jain"], ["eggetarian", "Eggetarian"], ["nonveg", "Non-veg"]].map(([k, l]) => (
            <label key={k} className={`cursor-pointer rounded-xl border px-3 py-2 text-center text-sm font-semibold transition ${v.diet === k ? "border-brand-500 bg-brand-50 text-brand-700" : "border-line hover:bg-stone-50"}`}>
              <input type="radio" name="diet" className="sr-only" checked={v.diet === k} onChange={() => set("diet", k)} />{l}
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend className="label">Allergens</legend>
        <div className="flex flex-wrap gap-2">
          {ALLERGENS.map((a) => (
            <label key={a} className={`chip cursor-pointer border capitalize ${v.allergens.includes(a) ? "border-red-300 bg-red-50 text-red-700" : "border-line bg-surface text-stone-600"}`}>
              <input type="checkbox" className="sr-only" checked={v.allergens.includes(a)} onChange={() => toggle(a)} />{allergenLabel(a)}
            </label>
          ))}
        </div>
      </fieldset>
    </>
  );
}

export function Signup() {
  const { signup } = useAuth();
  const nav = useNavigate();
  const [v, setV] = useState<any>({ email: "", password: "", name: "", phone: "", address: "", city: "Bengaluru", diet: "veg", allergens: [], default_budget: 500 });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: string, val: any) => setV((p: any) => ({ ...p, [k]: val }));
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try { await signup({ ...v, phone: v.phone || null }); nav("/app/chat"); } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  };
  return (
    <Shell title="Create your account" sub="Your diet and allergens protect every order, from any assistant.">
      <form onSubmit={submit} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <div><label className="label" htmlFor="email">Email</label><input id="email" className="input" type="email" autoComplete="email" required value={v.email} onChange={(e) => set("email", e.target.value)} /></div>
          <div><label className="label" htmlFor="pw">Password</label><input id="pw" className="input" type="password" autoComplete="new-password" minLength={8} required value={v.password} onChange={(e) => set("password", e.target.value)} /></div>
        </div>
        <ProfileFields v={v} set={set} />
        {error && <ErrorNote>{error}</ErrorNote>}
        <button className="btn-primary w-full" disabled={busy}>{busy ? "Creating…" : "Create account"}</button>
        <p className="text-center text-sm text-stone-500">Have an account? <Link className="font-semibold text-brand-600" to="/login">Log in</Link></p>
      </form>
    </Shell>
  );
}
