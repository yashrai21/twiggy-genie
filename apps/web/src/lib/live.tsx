/**
 * One SSE connection per signed-in tab to /api/events. Cart and order changes
 * made anywhere (this tab, Genie, or Claude Desktop over MCP) arrive here.
 */
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { getToken, readSse } from "./api";
import { useAuth } from "./auth";

interface Live { cartVersion: number; orderEvent: any | null; bumpCart: () => void; connected: boolean }
const Ctx = createContext<Live>({ cartVersion: 0, orderEvent: null, bumpCart: () => {}, connected: false });

export function LiveProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const [cartVersion, setCartVersion] = useState(0);
  const [orderEvent, setOrderEvent] = useState<any>(null);
  const [connected, setConnected] = useState(false);
  const retry = useRef(0);

  useEffect(() => {
    if (!user) return;
    const ctrl = new AbortController();
    let stopped = false;
    const run = async () => {
      while (!stopped) {
        try {
          const res = await fetch("/api/events", { headers: { authorization: `Bearer ${getToken()}` }, signal: ctrl.signal });
          if (!res.ok) throw new Error("events failed");
          setConnected(true);
          retry.current = 0;
          await readSse(res, (e) => {
            if (e.type === "cart.updated") setCartVersion((v) => v + 1);
            if (e.type === "order.updated") setOrderEvent({ ...e, _t: Date.now() });
          }, ctrl.signal);
        } catch { /* reconnect below */ }
        setConnected(false);
        if (stopped) break;
        await new Promise((r) => setTimeout(r, Math.min(15000, 1000 * 2 ** retry.current++)));
      }
    };
    run();
    return () => { stopped = true; ctrl.abort(); };
  }, [user?.id]);

  return <Ctx.Provider value={{ cartVersion, orderEvent, connected, bumpCart: () => setCartVersion((v) => v + 1) }}>{children}</Ctx.Provider>;
}
export const useLive = () => useContext(Ctx);
