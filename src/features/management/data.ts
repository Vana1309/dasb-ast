import type { SupabaseClient } from "@supabase/supabase-js";
import { rows } from "@/lib/operations";
import { dailySummary, type Cost } from "@/features/costs/prorata";
import { priceFields } from "@/features/trips/pricing-summary";
import type { ManagementTrip } from "./metrics";
export async function loadExecutiveMonth(month: string, db: SupabaseClient) {
  const [trips, costs] = await Promise.all([
    rows<ManagementTrip>(
      "trips",
      "id,driver_id,trip_date,trip_number,status,customer_id,vehicle_id,total_weight_kg,total_volume_m3,route_snapshot," +
        priceFields +
        ",profiles(full_name),vehicles(plate_number),customers:customers!trips_customer_id_fkey(customer_name),delivery_orders(sj_date,sj_number,status,received_by,received_at,sj_photo_path,handover_photo_path),invoices(invoice_date,invoice_number,total_amount,payment_status),trip_items(item_code_snapshot,item_name_snapshot,quantity,total_volume_m3,total_weight_kg,shipping_cost)",
      { column: "trip_date", month },
      undefined,
      db,
    ),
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
  ]);
  return { month, trips, days: dailySummary(costs, trips) };
}
