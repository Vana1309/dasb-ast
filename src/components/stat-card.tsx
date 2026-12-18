import { FileText, Truck, Wallet, Landmark, type LucideIcon } from "lucide-react";

const icons = { trip: Truck, cost: Wallet, invoice: FileText, paid: Landmark };
const colors = {
  blue: "bg-blue-50 text-blue-700",
  amber: "bg-amber-100 text-amber-800",
  green: "bg-emerald-50 text-emerald-700",
  slate: "bg-slate-100 text-slate-700",
};

export function StatCard({
  label,
  value,
  hint,
  accent = "blue",
  icon = "invoice",
}: {
  label: string;
  value: string;
  hint: string;
  accent?: keyof typeof colors;
  icon?: keyof typeof icons;
}) {
  const Icon: LucideIcon = icons[icon];
  return (
    <div className="panel min-w-0 p-4">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-slate-600">{label}</span>
        <span className={"rounded-xl p-2 " + colors[accent]}>
          <Icon size={17} />
        </span>
      </div>
      <div className="my-2 break-words text-[22px] font-bold tracking-tight">{value}</div>
      <div className="muted text-xs">{hint}</div>
    </div>
  );
}
