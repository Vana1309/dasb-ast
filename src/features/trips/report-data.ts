import type { SupabaseClient } from "@supabase/supabase-js";
import { tripRoute, routeFields, type RoutedTrip } from "./route-model";
import type { ReportFilter, Cell } from "./report-file";
type Row = RoutedTrip & {
  id: number;
  trip_number: string;
  trip_date: string;
  status: string;
  shipping_cost: number;
  profiles: { full_name: string } | null;
  delivery_orders: {
    sj_number: string | null;
    sj_date: string;
    status: string;
    delivery_number: string | null;
    cost_allocation_number: string | null;
    received_by: string | null;
    sj_photo_path: string | null;
    handover_photo_path: string | null;
  } | null;
  invoices: {
    invoice_number: string;
    invoice_date: string;
    payment_status: string;
    total_amount: number;
  } | null;
};
const statuses: Record<string, string> = {
  draft: "Draf",
  submitted: "Diajukan",
  approved: "Disetujui",
  on_delivery: "Dalam pengiriman",
  completed: "Selesai",
  cancelled: "Dibatalkan",
  issued: "Diverifikasi",
  delivered: "Diterima",
  unpaid: "Belum dibayar",
  paid: "Lunas",
  partial: "Sebagian",
};
export async function reportRows(db: SupabaseClient, { from, until, customer }: ReportFilter) {
  const result: Cell[][] = [];
  let cursor = 0;
  for (;;) {
    let query = db
      .from("trips")
      .select(
        "id,trip_number,trip_date,status,shipping_cost,profiles(full_name),delivery_orders(sj_number,sj_date,status,delivery_number,cost_allocation_number,received_by,sj_photo_path,handover_photo_path),invoices(invoice_number,invoice_date,payment_status,total_amount)," +
          routeFields,
      )
      .gte("trip_date", from)
      .lte("trip_date", until)
      .gt("id", cursor)
      .order("id")
      .limit(500);
    if (customer) query = query.or("origin_customer_id.eq." + customer + ",customer_id.eq." + customer);
    const { error, data } = await query;
    if (error) throw error;
    if (!data.length) break;
    for (const t of data as unknown as Row[]) {
      const route = tripRoute(t),
        d = t.delivery_orders,
        i = t.invoices;
      result.push([
        t.trip_number,
        t.trip_date,
        d?.sj_number ?? "",
        d?.sj_date ?? "",
        d?.delivery_number ?? "",
        d?.cost_allocation_number ?? "",
        route.origin.name,
        route.origin.cityName,
        route.destination.name,
        route.destination.cityName,
        t.route_snapshot?.driver || t.profiles?.full_name || "",
        d?.received_by ?? "",
        statuses[t.status] ?? t.status,
        d ? (statuses[d.status] ?? d.status) : "",
        d?.sj_photo_path ? "Tersedia" : "Belum ada",
        d?.handover_photo_path ? "Tersedia" : "Belum ada",
        i?.invoice_number ?? "",
        i?.invoice_date ?? "",
        i ? (statuses[i.payment_status] ?? i.payment_status) : "",
        t.status === "cancelled" ? 0 : t.shipping_cost,
        i && i.payment_status !== "cancelled" ? i.total_amount : 0,
      ]);
      cursor = t.id;
    }
  }
  return result;
}
