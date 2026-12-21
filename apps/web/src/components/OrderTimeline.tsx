import { Bike, Check, ChefHat, ClipboardCheck, PackageCheck, XCircle } from "lucide-react";
import { motion } from "motion/react";

const STEPS = [
  { s: "PLACED", label: "Order placed", icon: ClipboardCheck },
  { s: "ACCEPTED", label: "Restaurant accepted", icon: Check },
  { s: "PREPARING", label: "Preparing", icon: ChefHat },
  { s: "OUT_FOR_DELIVERY", label: "Out for delivery", icon: Bike },
  { s: "DELIVERED", label: "Delivered", icon: PackageCheck },
];

export function OrderTimeline({ order }: { order: any }) {
  if (order.status === "CANCELLED") {
    return <div className="flex items-center gap-2 rounded-xl bg-red-50 p-3 text-sm text-red-700"><XCircle className="h-4 w-4" />Cancelled{order.cancel_reason ? `: ${order.cancel_reason}` : ""}</div>;
  }
  const idx = STEPS.findIndex((x) => x.s === order.status);
  const at = (s: string) => order.timeline?.find((e: any) => e.status === s)?.at;
  return (
    <div>
      <div className="mb-5 h-2 overflow-hidden rounded-full bg-stone-100" aria-hidden>
        <motion.div className="h-full rounded-full bg-gradient-to-r from-saffron via-brand-500 to-chilli" initial={false} animate={{ width: `${(Math.max(idx, 0) / (STEPS.length - 1)) * 100}%` }} transition={{ type: "spring", stiffness: 80, damping: 18 }} />
      </div>
      <ol className="relative space-y-1" aria-label="Order progress">
        {STEPS.map((step, i) => {
          const done = i <= idx;
          const current = i === idx && idx < STEPS.length - 1;
          const Icon = step.icon;
          return (
            <li key={step.s} className="relative flex items-center gap-3 pb-3">
              {i < STEPS.length - 1 && <span aria-hidden className={`absolute left-[17px] top-9 h-[calc(100%-1.75rem)] w-0.5 rounded-full ${i < idx ? "bg-brand-500" : "bg-stone-200"}`} />}
              <span className={`relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition ${done ? "bg-gradient-to-br from-brand-500 to-chilli text-white shadow-glow" : "bg-stone-100 text-stone-400"}`}>
                {current && <span className="absolute inset-0 animate-ping rounded-full bg-brand-500/40" />}
                <Icon className="relative h-4 w-4" />
              </span>
              <div>
                <p className={`text-sm font-semibold ${done ? "" : "text-stone-400"}`}>{step.label}{current && <span className="ml-2 chip bg-brand-50 py-0.5 text-[10px] font-bold uppercase tracking-wide text-brand-700">Now</span>}</p>
                {at(step.s) && <p className="text-xs text-stone-500">{new Date(at(step.s)).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</p>}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
