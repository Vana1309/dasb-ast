import type { dailySummary, DatedTrip } from "../costs/prorata";
import type { StoredPrice } from "../trips/pricing-summary";

export type ManagementTrip = DatedTrip &
  StoredPrice & {
    customer_id: number;
    vehicle_id: number;
    total_volume_m3: number;
    total_weight_kg: number;
    route_snapshot: { destination: { name: string }; vehicle?: string } | null;
    customers: { customer_name: string } | null;
    vehicles: { plate_number: string } | null;
    delivery_orders:
      | ({ sj_number: string | null; sj_date: string; status: string } & import("../trips/trip-photos").ProofInfo)
      | null;
    invoices: {
      invoice_number: string;
      invoice_date: string;
      total_amount: number;
      payment_status: string;
    } | null;
    trip_items: {
      item_name_snapshot: string;
      item_code_snapshot: string | null;
      quantity: number;
      total_weight_kg: number;
      total_volume_m3: number;
      shipping_cost: number;
    }[];
  };
type Days = ReturnType<typeof dailySummary>;
export type Period = "Bulanan" | "Mingguan" | "Harian";
export function dateWindows(month: string, period: Period) {
  const [y, m] = month.split("-").map(Number);
  const end = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const iso = (d: number) => month + "-" + String(d).padStart(2, "0");
  const windows = [];
  for (let i = 1; i <= end;) {
    const weekday = (new Date(Date.UTC(y, m - 1, i)).getUTCDay() + 6) % 7;
    const last = period === "Bulanan" ? end : period === "Harian" ? i : Math.min(end, i + 6 - weekday);
    windows.push({ from: iso(i), until: iso(last), label: i === last ? "Tanggal " + i : i + "–" + last });
    i = last + 1;
  }
  return windows;
}
const money = (n: number) => Math.round(n * 100) / 100;
export function auditRows(trips: ManagementTrip[], days: Days) {
  const index = new Map(trips.map((t) => [t.id, t]));
  return days.flatMap((day) =>
    day.allocations.map((allocation) => {
      const trip = index.get(allocation.id)!;
      const invoice = trip.invoices?.payment_status === "cancelled" ? null : trip.invoices;
      const revenue = invoice?.total_amount ?? 0;
      return {
        trip,
        day,
        invoice,
        revenue,
        share: allocation.share,
        profit: money(revenue - allocation.share),
        customer: trip.route_snapshot?.destination.name || trip.customers?.customer_name || "Tanpa nama",
        vehicle: trip.vehicles?.plate_number || trip.route_snapshot?.vehicle || "Unit " + trip.vehicle_id,
        units: trip.trip_items.reduce((n, i) => n + i.quantity, 0),
      };
    }),
  );
}
export type AuditRow = ReturnType<typeof auditRows>[number];
export function executiveReport(
  trips: ManagementTrip[],
  days: Days,
  month: string,
  period: Period,
  slot: number,
) {
  const windows = dateWindows(month, period);
  const range = windows[slot] ?? windows[0];
  const selected = days.filter((d) => d.day >= range.from && d.day <= range.until);
  const rows = auditRows(trips, selected);
  const customers = new Map<number, { name: string; count: number; volume: number; profit: number }>();
  let revenue = 0,
    cost = 0,
    volume = 0,
    units = 0,
    unallocated = 0;
  const groups = { BBM: 0, "Tol / parkir": 0, "Manpower / makan": 0, Lainnya: 0 };
  const chart = new Map<string, { label: string; cost: number; profit: number }>();
  const weeks = dateWindows(month, "Mingguan");
  for (const d of selected) {
    cost += d.total;
    if (!d.count) unallocated += d.total;
    groups.BBM += d.totals.fuel;
    groups["Tol / parkir"] += d.totals.toll + d.totals.parking;
    groups["Manpower / makan"] += d.totals.manpower + d.totals.meal;
    groups.Lainnya += d.totals.other;
  }
  const key = (d: Days[number]) =>
    period === "Bulanan"
      ? weeks.find((w) => d.day >= w.from && d.day <= w.until)!.label
      : period === "Mingguan"
        ? d.day.slice(-2)
        : d.driverId;
  for (const d of [...selected].reverse()) {
    const id = key(d);
    const group = chart.get(id) ?? { label: period === "Harian" ? d.driver : id, cost: 0, profit: 0 };
    group.cost = money(group.cost + d.total);
    group.profit = money(group.profit - d.total);
    chart.set(id, group);
  }
  for (const r of rows) {
    const t = r.trip;
    const c = customers.get(t.customer_id) ?? { name: r.customer, count: 0, volume: 0, profit: 0 };
    c.count++;
    c.volume += t.total_volume_m3;
    c.profit = money(c.profit + r.profit);
    customers.set(t.customer_id, c);
    const point = chart.get(key(r.day))!;
    point.profit = money(point.profit + r.revenue);
    revenue += r.revenue;
    volume += t.total_volume_m3;
    units += r.units;
  }
  cost = money(cost);
  revenue = money(revenue);
  const profit = money(revenue - cost);
  const fleet = new Map<number, { name: string; monthlyProfit: number }>();
  for (const r of auditRows(trips, days)) {
    const id = r.trip.vehicle_id;
    fleet.set(id, { name: r.vehicle, monthlyProfit: money((fleet.get(id)?.monthlyProfit ?? 0) + r.profit) });
  }
  return {
    period,
    range,
    rows,
    fleet,
    profit,
    revenue,
    cost,
    volume,
    units,
    unallocated: money(unallocated),
    margin: revenue ? (profit * 100) / revenue : null,
    efficiency: revenue ? (cost * 100) / revenue : null,
    customers: [...customers.values()].sort((a, b) => b.count - a.count || b.profit - a.profit).slice(0, 5),
    groups: Object.entries(groups).map(([label, value]) => ({ label, value: money(value) })),
    chart: [...chart.values()],
  };
}
export type ExecutiveReport = ReturnType<typeof executiveReport>;
export function breakEven(investment: number, accumulated: number, monthlyProfit: number) {
  const remaining = Math.max(0, investment - accumulated);
  return {
    remaining,
    percent: investment > 0 ? Math.min(100, Math.max(0, (100 * accumulated) / investment)) : 0,
    months:
      investment <= 0 ? null : remaining === 0 ? 0 : monthlyProfit > 0 ? remaining / monthlyProfit : null,
  };
}
export function filterAudit(rows: AuditRow[], driver: string, query: string) {
  const term = query.trim().toLowerCase();
  return rows.filter(
    (r) =>
      (!driver || r.trip.driver_id === driver) &&
      [r.trip.delivery_orders?.sj_number, r.invoice?.invoice_number, r.customer, r.trip.trip_number]
        .join(" ")
        .toLowerCase()
        .includes(term),
  );
}
export function auditCsv(rows: AuditRow[]) {
  const cell = (v: number | string) =>
    typeof v === "number"
      ? String(v).replace(".", ",")
      : '"' + (/^[\s]*[=+@-]/.test(v) ? "'" : "") + v.replaceAll('"', '""') + '"';
  return (
    "\uFEFF" +
    [
      [
        "Tanggal trip",
        "No. trip",
        "Tanggal SJ",
        "No. SJ",
        "Tanggal invoice",
        "No. invoice",
        "Customer",
        "Driver",
        "Armada",
        "Volume m³",
        "Unit",
        "Berat ditagih kg",
        "Ongkir",
        "Omzet invoice",
        "Biaya harian",
        "Trip driver per hari",
        "Biaya prorata",
        "Net profit",
      ],
      ...rows.map((r) => [
        r.trip.trip_date,
        r.trip.trip_number,
        r.trip.delivery_orders?.sj_date ?? "",
        r.trip.delivery_orders?.sj_number ?? "",
        r.invoice?.invoice_date ?? "",
        r.invoice?.invoice_number ?? "",
        r.customer,
        r.day.driver,
        r.vehicle,
        r.trip.total_volume_m3,
        r.units,
        r.trip.chargeable_weight_kg,
        r.trip.shipping_cost,
        r.revenue,
        r.day.total,
        r.day.count,
        r.share,
        r.profit,
      ]),
    ]
      .map((line) => line.map(cell).join(";"))
      .join("\r\n")
  );
}
