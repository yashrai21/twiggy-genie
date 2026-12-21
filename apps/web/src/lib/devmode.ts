import { useSyncExternalStore } from "react";

/**
 * Developer mode: show Genie's MCP tool calls with names, arguments, results and timings.
 * Off, customers see the same steps in plain language. On by default so judges see the trace.
 */
const KEY = "genie_dev_mode";
const listeners = new Set<() => void>();
const read = () => localStorage.getItem(KEY) !== "0";

export function setDevMode(on: boolean) {
  localStorage.setItem(KEY, on ? "1" : "0");
  listeners.forEach((l) => l());
}

export function useDevMode(): [boolean, (on: boolean) => void] {
  const on = useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, read, () => true);
  return [on, setDevMode];
}
