import { Bike, Check, ChefHat, ClipboardCheck, PackageCheck, XCircle } from "lucide-react";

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
    <ol className="relative space-y-4" aria-label="Order progress">
      {STEPS.map((step, i) => {
        const done = i <= idx;
        const Icon = step.icon;
        return (
          <li key={step.s} className="flex items-center gap-3">
            <span className={`flex h-9 w-9 items-center justify-center rounded-full transition ${done ? "bg-brand-600 text-white" : "bg-stone-100 text-stone-400"} ${i === idx && idx < 4 ? "ring-4 ring-brand-100" : ""}`}><Icon className="h-4 w-4" /></span>
            <div>
              <p className={`text-sm font-semibold ${done ? "" : "text-stone-400"}`}>{step.label}</p>
              {at(step.s) && <p className="text-xs text-stone-500">{new Date(at(step.s)).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</p>}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
