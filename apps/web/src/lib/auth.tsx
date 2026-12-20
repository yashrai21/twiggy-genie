import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { api, getToken, setToken } from "./api";

export interface User {
  id: string; email: string; name: string; phone: string | null; address: string; city: string;
  diet: "veg" | "jain" | "eggetarian" | "nonveg"; allergens: string[]; default_budget: number;
}
interface AuthState {
  user: User | null;
  usual: any[];
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  signup: (body: Record<string, unknown>) => Promise<void>;
  logout: () => Promise<void>;
  /** Signs in as a fresh throwaway user with a demo persona's profile. */
  tryDemo: (persona: string) => Promise<void>;
  refresh: () => Promise<void>;
}
const Ctx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [usual, setUsual] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    if (!getToken()) { setUser(null); setLoading(false); return; }
    try {
      const me = await api("/api/me");
      setUser(me.user);
      setUsual(me.usual ?? []);
    } catch { setToken(null); setUser(null); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => {
    refresh();
    const onUnauth = () => { setToken(null); setUser(null); };
    window.addEventListener("twiggy:unauthorized", onUnauth);
    return () => window.removeEventListener("twiggy:unauthorized", onUnauth);
  }, [refresh]);

  const login = async (email: string, password: string) => {
    const r = await api("/api/auth/login", { method: "POST", body: { email, password } });
    setToken(r.token);
    await refresh();
  };
  const signup = async (body: Record<string, unknown>) => {
    const r = await api("/api/auth/signup", { method: "POST", body });
    setToken(r.token);
    await refresh();
  };
  const tryDemo = async (persona: string) => {
    const r = await api("/api/auth/demo", { method: "POST", body: { persona } });
    localStorage.removeItem("genie_conversation");
    setToken(r.token);
    await refresh();
  };
  const logout = async () => {
    await api("/api/auth/logout", { method: "POST" }).catch(() => {});
    setToken(null);
    setUser(null);
  };
  return <Ctx.Provider value={{ user, usual, loading, login, signup, logout, refresh, tryDemo }}>{children}</Ctx.Provider>;
}

export const useAuth = () => {
  const c = useContext(Ctx);
  if (!c) throw new Error("useAuth outside provider");
  return c;
};
