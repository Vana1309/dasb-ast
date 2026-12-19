import type { SupabaseClient } from "@supabase/supabase-js";
import { rows } from "@/lib/operations";
import { categories, keys, cents, dailySummary, type Cost, type DatedTrip } from "./prorata";
export { categories, keys } from "./prorata";
export async function loadDays(month: string, db: SupabaseClient) {
  const [costs, trips] = await Promise.all([
    rows<Cost>(
      "operational_costs",
      "id,cost_date,driver_id,cost_type,amount,profiles(full_name)",
      {
        column: "cost_date",
        month,
      },
      undefined,
      db,
    ),
    rows<DatedTrip>(
      "trips",
      "id,driver_id,trip_date,trip_number,shipping_cost,status,profiles(full_name)",
      {
        column: "trip_date",
        month,
      },
      undefined,
      db,
    ),
  ]);
  return dailySummary(costs, trips);
}
export type Day = Awaited<ReturnType<typeof loadDays>>[number];
type Invoice = {
  invoice_number: string;
  invoice_date: string;
  total_amount: number;
  payment_status: string;
  trips: { trip_number: string; delivery_orders: { sj_number: string | null; sj_date: string } | null };
};
type Payment = { amount_paid: number; payment_date: string; invoices: { invoice_number: string } };
export async function loadReport(month: string, db: SupabaseClient) {
  const [days, invoices, payments, orders] = await Promise.all([
    loadDays(month, db),
    rows<Invoice>(
      "invoices",
      "id,invoice_number,invoice_date,total_amount,payment_status,trips(trip_number,delivery_orders(sj_number,sj_date))",
      { column: "invoice_date", month },
      undefined,
      db,
    ),
    rows<Payment>(
      "payments",
      "id,payment_date,amount_paid,invoices(invoice_number)",
      {
        column: "payment_date",
        month,
      },
      undefined,
      db,
    ),
    rows<{
      id: number;
      sj_number: string | null;
      sj_date: string;
      status: string;
      trips: { trip_number: string; invoices: { invoice_number: string; invoice_date: string } | null };
    }>(
      "delivery_orders",
      "id,sj_number,sj_date,status,trips(trip_number,invoices(invoice_number,invoice_date))",
      { column: "sj_date", month },
      undefined,
      db,
    ),
  ]);
  const valid = invoices.filter((i) => i.payment_status !== "cancelled");
  return {
    days,
    invoices: valid,
    payments,
    deliveries: orders.filter((o) => o.status === "issued" || o.status === "delivered"),
    month,
    cost: days.reduce((t, d) => t + cents(d.total), 0) / 100,
    count: days.reduce((t, d) => t + d.count, 0),
    billed: valid.reduce((t, i) => t + cents(i.total_amount), 0) / 100,
    paid: payments.reduce((t, p) => t + cents(p.amount_paid), 0) / 100,
  };
}
export type Report = Awaited<ReturnType<typeof loadReport>>;
export function reportCsv(report: Report) {
  function cell(value: string | number) {
    if (typeof value === "number") return String(value).replace(".", ",");
    const safe = /^[\s]*[=+@-]/.test(value) ? "'" + value : value;
    return '"' + safe.replaceAll('"', '""') + '"';
  }
  const lines = [
    ["Tanggal", "Driver", ...Object.values(categories), "Total", "Trip", "Prorata rata-rata"],
    ...report.days.map((d) => [
      d.day,
      d.driver,
      ...keys.map((k) => d.totals[k]),
      d.total,
      d.count,
      d.count ? Math.round(d.perTrip * 100) / 100 : "",
    ]),
    [],
    ["Tanggal", "Driver", "No. trip", "Ongkir", "Biaya dialokasikan"],
    ...report.days.flatMap((d) =>
      d.allocations.map((a) => [d.day, d.driver, a.trip_number, a.shipping_cost, a.share]),
    ),
    [],
    ["Pengiriman", "No. SJ", "Tanggal DN", "No. invoice", "Tanggal invoice"],
    ...report.deliveries.map((o) => [
      o.trips.trip_number,
      o.sj_number ?? "",
      o.sj_date,
      o.trips.invoices?.invoice_number ?? "",
      o.trips.invoices?.invoice_date ?? "",
    ]),
    [],
    ["No. trip", "No. SJ", "Tanggal DN", "No. invoice", "Tanggal invoice", "Tagihan"],
    ...report.invoices.map((i) => [
      i.trips.trip_number,
      i.trips.delivery_orders?.sj_number ?? "",
      i.trips.delivery_orders?.sj_date ?? "",
      i.invoice_number,
      i.invoice_date,
      i.total_amount,
    ]),
    [],
    ["Tanggal pembayaran", "No. invoice", "Nominal"],
    ...report.payments.map((p) => [p.payment_date, p.invoices.invoice_number, p.amount_paid]),
  ];
  return "\uFEFF" + lines.map((line) => line.map(cell).join(";")).join("\r\n");
}
