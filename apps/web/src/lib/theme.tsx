import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";

export type ThemeMode = "light" | "dark" | "system";
const KEY = "genie_theme";
const media = () => window.matchMedia("(prefers-color-scheme: dark)");
const resolve = (m: ThemeMode) => (m === "system" ? (media().matches ? "dark" : "light") : m);

interface ThemeCtx { mode: ThemeMode; resolved: "light" | "dark"; setMode: (m: ThemeMode) => void; toggle: () => void }
const Ctx = createContext<ThemeCtx | null>(null);

function apply(resolved: "light" | "dark", animate: boolean) {
  const root = document.documentElement;
  if (animate) {
    root.classList.add("theme-switching");
    window.setTimeout(() => root.classList.remove("theme-switching"), 300);
  }
  root.classList.toggle("dark", resolved === "dark");
}

/** Light, dark or follow the system. The choice lives in localStorage; public/theme-init.js applies it before paint. */
export function ThemeProvider({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState<ThemeMode>(() => (localStorage.getItem(KEY) as ThemeMode) || "system");
  const [resolved, setResolved] = useState<"light" | "dark">(() => resolve(mode));

  useEffect(() => {
    const r = resolve(mode);
    setResolved(r);
    apply(r, false);
    if (mode !== "system") return;
    const mq = media();
    const onChange = () => { const next = resolve("system"); setResolved(next); apply(next, true); };
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [mode]);

  const setMode = useCallback((m: ThemeMode) => {
    localStorage.setItem(KEY, m);
    apply(resolve(m), true);
    setModeState(m);
  }, []);
  const toggle = useCallback(() => setMode(resolve(mode) === "dark" ? "light" : "dark"), [mode, setMode]);

  return <Ctx.Provider value={{ mode, resolved, setMode, toggle }}>{children}</Ctx.Provider>;
}

export function useTheme() {
  const c = useContext(Ctx);
  if (!c) throw new Error("useTheme outside ThemeProvider");
  return c;
}
