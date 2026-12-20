import { AnimatePresence, motion } from "motion/react";
import { Bot, Clock, CloudSun, Mic, MicOff, Plus, Send, ShoppingBag, Volume2, VolumeX } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { CartPanel } from "../components/CartPanel";
import { ToolTrace, type TraceItem } from "../components/ToolTrace";
import { DietMark, DishArt, ErrorNote, Markdown, Spice } from "../components/ui";
import { api, rupees, streamPost } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useLive } from "../lib/live";
import { SCENARIOS } from "../lib/demo";

interface UiMessage {
  role: "user" | "assistant";
  text: string;
  trace: TraceItem[];
  options?: any[];
  preview?: any;
  order?: any;
  metrics?: any;
  error?: string;
}

const CONVO_KEY = "genie_conversation";

const FALLBACK_PROMPTS = ["Something spicy under ₹300 in 30 minutes", "Filter coffee and a masala dosa", "Surprise me"];

function suggestions(prompts: string[] | undefined, usual: any[]) {
  return [...(usual[0] ? [`My usual from ${usual[0].restaurant_name}`] : []), ...(prompts ?? FALLBACK_PROMPTS), "Track my order"];
}

/** Rebuild chat bubbles from stored provider-neutral messages. */
function fromHistory(msgs: any[]): UiMessage[] {
  const out: UiMessage[] = [];
  for (const m of msgs) {
    if (m.role === "user") out.push({ role: "user", text: m.text, trace: [] });
    else if (m.role === "assistant") {
      const last = out[out.length - 1];
      const target = last?.role === "assistant" ? last : (out.push({ role: "assistant", text: "", trace: [] }), out[out.length - 1]);
      if (m.text) target.text += (target.text ? "\n\n" : "") + m.text;
      for (const c of m.tool_calls ?? []) target.trace.push({ id: c.id, name: c.name, args: c.args, status: "ok" });
    } else if (m.role === "tool") {
      const target = out[out.length - 1];
      for (const r of m.results) {
        const t = target?.trace.find((x) => x.id === r.id);
        if (t) { t.status = r.is_error ? "error" : "ok"; t.summary = r.is_error ? "failed" : "done"; }
      }
    }
  }
  return out;
}

export default function Chat() {
  const { user, usual } = useAuth();
  const { bumpCart } = useLive();
  const [messages, setMessages] = useState<UiMessage[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [conversation, setConversation] = useState<string | null>(() => localStorage.getItem(CONVO_KEY));
  const [meta, setMeta] = useState<any>(null);
  const [showCart, setShowCart] = useState(false);
  const [listening, setListening] = useState(false);
  const [speak, setSpeak] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const recRef = useRef<any>(null);
  const [ideas, setIdeas] = useState<any>(null);
  const [params, setParams] = useSearchParams();
  const [tab, setTab] = useState<"Smarts" | "Guardrails">("Smarts");
  const chips = useMemo(() => suggestions(ideas?.prompts, usual), [ideas, usual]);

  useEffect(() => { api("/api/meta").then(setMeta).catch(() => {}); api("/api/suggestions").then(setIdeas).catch(() => {}); }, []);
  useEffect(() => {
    if (!conversation) return;
    api(`/api/conversations/${conversation}`).then((c) => setMessages(fromHistory(c.messages))).catch(() => { localStorage.removeItem(CONVO_KEY); setConversation(null); });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: "smooth" }); }, [messages]);
  // Deep link from the landing page's "Try it" buttons: /app/chat?q=...
  useEffect(() => {
    const q = params.get("q");
    if (!q || !user || busy) return;
    setParams({}, { replace: true });
    localStorage.removeItem(CONVO_KEY);
    setConversation(null);
    setMessages([]);
    send(q);
  }, [params, user]); // eslint-disable-line react-hooks/exhaustive-deps

  const update = (fn: (m: UiMessage) => void) => setMessages((all) => {
    const copy = [...all];
    const last = { ...copy[copy.length - 1], trace: [...copy[copy.length - 1].trace] };
    fn(last);
    copy[copy.length - 1] = last;
    return copy;
  });

  const send = async (text: string) => {
    const message = text.trim();
    if (!message || busy) return;
    setInput("");
    setBusy(true);
    setMessages((m) => [...m, { role: "user", text: message, trace: [] }, { role: "assistant", text: "", trace: [] }]);
    let reply = "";
    try {
      await streamPost("/api/chat", { message, conversation_id: conversation }, (e) => {
        switch (e.type) {
          case "conversation": setConversation(e.id); localStorage.setItem(CONVO_KEY, e.id); break;
          case "text": reply += e.delta; update((m) => { m.text += e.delta; }); break;
          case "tool_call": update((m) => { m.trace.push({ id: e.id, name: e.name, args: e.args, status: "running" }); }); break;
          case "tool_result": update((m) => { const t = m.trace.find((x) => x.id === e.id); if (t) Object.assign(t, { status: e.ok ? "ok" : "error", summary: e.summary, duration_ms: e.duration_ms, data: e.data }); }); break;
          case "blocked": update((m) => { const t = m.trace.find((x) => x.id === e.id); if (t) Object.assign(t, { status: "blocked", summary: `Blocked by Genie: ${e.reason}` }); }); break;
          case "options": update((m) => { m.options = e.options; }); break;
          case "preview": update((m) => { m.preview = e.preview; }); break;
          case "order": update((m) => { m.order = e.order; }); break;
          case "cart": bumpCart(); break;
          case "done": update((m) => { m.metrics = e.metrics; }); break;
          case "error": update((m) => { m.error = e.message; }); break;
        }
      });
      if (speak && reply && "speechSynthesis" in window) {
        const u = new SpeechSynthesisUtterance(reply.replace(/\*\*/g, "").replace(/[🛒✅⚠️]/gu, "").slice(0, 600));
        u.lang = "en-IN";
        speechSynthesis.cancel();
        speechSynthesis.speak(u);
      }
    } catch (err: any) {
      update((m) => { m.error = err.message; });
    } finally { setBusy(false); }
  };

  const newChat = () => { localStorage.removeItem(CONVO_KEY); setConversation(null); setMessages([]); };

  const toggleMic = () => {
    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SR) { alert("Voice input needs Chrome or Edge."); return; }
    if (listening) { recRef.current?.stop(); return; }
    const rec = new SR();
    rec.lang = "en-IN";
    rec.interimResults = true;
    rec.onresult = (ev: any) => {
      const t = Array.from(ev.results).map((r: any) => r[0].transcript).join(" ");
      setInput(t);
      if (ev.results[ev.results.length - 1].isFinal) { rec.stop(); send(t); }
    };
    rec.onend = () => setListening(false);
    recRef.current = rec;
    setListening(true);
    rec.start();
  };

  return (
    <div className="flex h-full">
      <section className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center justify-between border-b border-stone-200 bg-white/80 px-4 py-3 backdrop-blur sm:px-6">
          <div>
            <h1 className="flex items-center gap-2 font-bold"><Bot className="h-5 w-5 text-brand-600" />Genie</h1>
            <p className="text-xs text-stone-500">
              {meta?.genie?.mode === "offline" ? "Offline mode: rule-based planner (no LLM key set) · same MCP tools" : meta ? `${meta.genie.provider} · ${meta.genie.model}` : "…"}
              {user && ` · ${user.diet}${user.allergens.length ? `, no ${user.allergens.join("/")}` : ""} · budget ${rupees(user.default_budget)}`}
            </p>
          </div>
          <div className="flex gap-1">
            <button className="btn-ghost p-2" aria-label={speak ? "Turn off spoken replies" : "Read replies aloud"} title="Spoken replies" onClick={() => setSpeak(!speak)}>{speak ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}</button>
            <button className="btn-ghost p-2 lg:hidden" aria-label="Show cart" onClick={() => setShowCart(true)}><ShoppingBag className="h-4 w-4" /></button>
            <button className="btn-outline whitespace-nowrap py-1.5" onClick={newChat}><Plus className="h-4 w-4" />New chat</button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-6 sm:px-6">
          <div className="mx-auto max-w-3xl space-y-5">
            {messages.length === 0 && (
              <div className="py-10 text-center">
                <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-brand-600 text-white shadow-lg shadow-brand-200"><Bot className="h-7 w-7" /></div>
                <h2 className="text-2xl font-extrabold">What are you craving, {user?.name.split(" ")[0]}?</h2>
                <p className="mt-1 text-sm text-stone-500">Say it the way you'd tell a friend. I'll check your diet and allergens on every dish.</p>
                {ideas && (
                  <p className="mt-3 inline-flex items-center gap-2 rounded-full bg-amber-50 px-3 py-1 text-xs font-medium text-amber-800 ring-1 ring-amber-200" data-testid="context-badge">
                    {ideas.weather ? <CloudSun className="h-3.5 w-3.5" /> : <Clock className="h-3.5 w-3.5" />}
                    {ideas.meal.label} · {ideas.meal.ist}{ideas.weather ? ` · ${ideas.weather.description} in ${user?.city}` : ""}
                  </p>
                )}
                <div className="mt-6 flex flex-wrap justify-center gap-2">
                  {chips.map((c) => <button key={c} onClick={() => send(c)} className="chip border border-stone-200 bg-white px-3.5 py-2 text-sm text-stone-700 shadow-sm transition hover:border-brand-300 hover:text-brand-700">{c}</button>)}
                </div>
                <div className="mx-auto mt-10 max-w-2xl text-left">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-bold uppercase tracking-wide text-stone-500">Try these</p>
                    <div className="flex rounded-lg bg-stone-100 p-0.5 text-xs font-semibold" role="tablist">
                      {(["Smarts", "Guardrails"] as const).map((g) => <button key={g} role="tab" aria-selected={tab === g} onClick={() => setTab(g)} className={`rounded-md px-2.5 py-1 ${tab === g ? "bg-white shadow-sm" : "text-stone-500"}`}>{g === "Smarts" ? "What Genie understands" : "Safety checks"}</button>)}
                    </div>
                  </div>
                  <div className="mt-2 grid gap-2 sm:grid-cols-2">
                    {SCENARIOS.filter((x) => x.group === tab || (tab === "Smarts" && x.group === "Ordering")).map((x) => (
                      <button key={x.id} onClick={() => send(x.say)} className="card p-3 text-left transition hover:border-brand-300 hover:shadow-md">
                        <p className="text-sm font-semibold">{x.title}</p>
                        <p className="mt-0.5 font-mono text-xs text-brand-700">“{x.say}”</p>
                        <p className="mt-1 text-xs text-stone-500">{x.expect}</p>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
            {messages.map((m, i) => <Bubble key={i} m={m} last={i === messages.length - 1} busy={busy} onSend={send} />)}
            <div ref={endRef} />
          </div>
        </div>

        <form className="border-t border-stone-200 bg-white px-4 py-3 sm:px-6" onSubmit={(e) => { e.preventDefault(); send(input); }}>
          <div className="mx-auto flex max-w-3xl items-end gap-2">
            <button type="button" onClick={toggleMic} className={`btn-outline p-3 ${listening ? "border-red-300 text-red-600" : ""}`} aria-label={listening ? "Stop voice input" : "Speak your order"}>{listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}</button>
            <textarea
              aria-label="Message Genie" rows={1} value={input} disabled={busy}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(input); } }}
              placeholder={listening ? "Listening…" : "e.g. veg biryani under ₹300, not too spicy"}
              className="input max-h-40 min-h-[46px] resize-none py-3"
            />
            <button className="btn-primary p-3" disabled={busy || !input.trim()} aria-label="Send"><Send className="h-4 w-4" /></button>
          </div>
        </form>
      </section>

      <aside className="hidden w-[360px] shrink-0 border-l border-stone-200 bg-white lg:block"><CartPanel /></aside>
      <AnimatePresence>
        {showCart && (
          <motion.div className="fixed inset-0 z-40 bg-black/30 lg:hidden" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setShowCart(false)}>
            <motion.div className="absolute right-0 top-0 h-full w-[88%] max-w-sm bg-white" initial={{ x: 400 }} animate={{ x: 0 }} exit={{ x: 400 }} onClick={(e) => e.stopPropagation()}><CartPanel /></motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function Bubble({ m, last, busy, onSend }: { m: UiMessage; last: boolean; busy: boolean; onSend: (t: string) => void }) {
  if (m.role === "user") {
    return <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className="ml-auto max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-brand-600 px-4 py-2.5 text-sm text-white shadow-sm">{m.text}</motion.div>;
  }
  const thinking = last && busy && !m.text && !m.trace.length;
  return (
    <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className="flex gap-3">
      <div className="mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-brand-100 text-brand-700"><Bot className="h-4 w-4" /></div>
      <div className="min-w-0 flex-1">
        <ToolTrace items={m.trace} />
        {thinking && <div className="flex gap-1 py-3" aria-label="Genie is typing">{[0, 1, 2].map((i) => <span key={i} className="h-2 w-2 animate-bounce rounded-full bg-stone-300" style={{ animationDelay: `${i * 120}ms` }} />)}</div>}
        {m.text && <div className="mt-2 rounded-2xl rounded-tl-md bg-white px-4 py-3 text-sm shadow-sm ring-1 ring-stone-200/70"><Markdown text={m.text} /></div>}
        {m.options && (
          <div className="mt-2 grid gap-2 sm:grid-cols-3">
            {m.options.map((o, i) => (
              <button key={o.dish_id} disabled={busy} onClick={() => onSend(`Add option ${i + 1}`)} className="card flex flex-col gap-2 p-3 text-left transition hover:border-brand-300 hover:shadow-md">
                <DishArt name={o.name} size="lg" src={o.image_url} diet={o.diet_type} />
                <div className="flex items-center gap-1.5"><DietMark type={o.diet_type} /><span className="truncate text-sm font-semibold">{o.name}</span></div>
                <div className="flex items-center justify-between text-xs text-stone-500"><span>{o.restaurant_name}</span><span>{o.eta_minutes} min</span></div>
                <div className="flex items-center justify-between"><span className="font-bold">{rupees(o.price)}</span><Spice level={o.spice_level} /></div>
              </button>
            ))}
          </div>
        )}
        {m.preview && !m.order && last && (
          <div className="card mt-2 border-brand-200 bg-brand-50/50 p-4 text-sm">
            <p className="font-semibold">Ready to order from {m.preview.restaurant?.name}: {rupees(m.preview.total)} · ~{m.preview.eta_minutes} min</p>
            <div className="mt-3 flex gap-2">
              <button className="btn-primary" disabled={busy} onClick={() => onSend("Yes, place the order")}>Yes, place it</button>
              <button className="btn-outline" disabled={busy} onClick={() => onSend("No, not yet")}>Not yet</button>
            </div>
          </div>
        )}
        {m.order && (
          <Link to={`/app/orders/${m.order.order_id}`} className="card mt-2 flex items-center justify-between p-4 text-sm transition hover:shadow-md">
            <span><span className="font-semibold">Order {m.order.order_id}</span> · {m.order.status.replace(/_/g, " ")}</span>
            <span className="font-semibold text-brand-600">Track →</span>
          </Link>
        )}
        {m.error && <div className="mt-2"><ErrorNote>{m.error}</ErrorNote></div>}
        {m.metrics && <p className="mt-1.5 text-[11px] text-stone-400">{m.metrics.tool_calls} tool call{m.metrics.tool_calls === 1 ? "" : "s"}{m.metrics.blocked_calls ? ` · ${m.metrics.blocked_calls} blocked` : ""} · {(m.metrics.latency_ms / 1000).toFixed(1)}s{m.metrics.cost_usd ? ` · $${m.metrics.cost_usd.toFixed(4)}` : ""}</p>}
      </div>
    </motion.div>
  );
}
