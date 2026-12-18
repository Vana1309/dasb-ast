import { loadMasterRequests } from "@/features/approvals/master-requests";
import { priceFields, type StoredPrice } from "@/features/trips/pricing-summary";
import type { ShipmentNumbers } from "@/features/trips/shipment-numbers";
import { createClient } from "@/lib/supabase/client";
import { rows, today } from "@/lib/operations";
import type { Vehicle } from "@/features/master-data/catalog";
import { cents } from "@/features/costs/prorata";

import { routeFields, type RoutedTrip } from "@/features/trips/route-model";
export type DriverRequest = {
  id: number;
  trip_id: number | null;
  raw_item_name: string;
  quantity: number;
  driver_notes: string | null;
  replaces_id: number | null;
  status: "approved" | "pending" | "rejected";
  submitted_at: string;
  pending_item_reviews: { notes: string | null }[];
};
export type DriverTrip = RoutedTrip &
  StoredPrice & {
    id: number;
    trip_date: string;
    trip_number: string;
    status: string;
    vehicles: { plate_number: string } | null;
    delivery_orders: (ShipmentNumbers & { sj_number: string; sj_date: string; status: string }) | null;
    trip_items: {
      item_name_snapshot: string;
      item_code_snapshot: string;
      quantity: number;
      total_weight_kg: number;
      total_volume_m3: number;
    }[];
  };
export const summaryLabels = ["Bensin / BBM", "Tol & Parkir", "Manpower / Makan"];

export async function loadActiveVehicles() {
  const vehicles = await rows<Pick<Vehicle, "id" | "plate_number" | "vehicle_name" | "vehicle_type">>(
    "vehicles",
    "id,plate_number,vehicle_name,vehicle_type",
    undefined,
    { key: "is_active", value: true },
  );
  return vehicles.sort((a, b) => a.plate_number.localeCompare(b.plate_number, "id", { numeric: true }));
}
export async function expensesFor(id: string, day: string) {
  const { data, error } = await createClient()
    .from("operational_costs")
    .select("cost_type,amount,day_note")
    .eq("driver_id", id)
    .eq("cost_date", day);
  if (error) throw error;
  const sum = (...kinds: string[]) =>
    data.reduce((t, c) => t + (kinds.includes(c.cost_type) ? cents(c.amount) : 0), 0) / 100;
  const amounts = [sum("fuel"), sum("toll", "parking"), sum("manpower", "meal")];
  return {
    day,
    amounts,
    other: sum("other"),
    total: data.reduce((t, c) => t + cents(c.amount), 0) / 100,
    notes: String(data.find((c) => c.day_note)?.day_note ?? ""),
  };
}
export async function loadDriver(id: string) {
  const day = today();
  const [trips, requests, costs, masterRequests] = await Promise.all([
    rows<DriverTrip>(
      "trips",
      "id,trip_date,trip_number,status," +
        priceFields +
        "," +
        routeFields +
        ",vehicles(plate_number),delivery_orders(sj_number,sj_date,status,delivery_number,cost_allocation_number),trip_items(item_name_snapshot,item_code_snapshot,quantity,total_weight_kg,total_volume_m3)",
      undefined,
      { key: "driver_id", value: id },
    ),
    rows<DriverRequest>(
      "pending_items",
      "id,trip_id,raw_item_name,quantity,driver_notes,replaces_id,status,submitted_at,pending_item_reviews(notes)",
      undefined,
      { key: "submitted_by", value: id },
    ),
    expensesFor(id, day),
    loadMasterRequests(id),
  ]);
  return { day, costs, trips, requests, masterRequests };
}
export type DriverData = Awaited<ReturnType<typeof loadDriver>>;
export const tripCount = (data: DriverData, day: string) =>
  data.trips.filter((t) => t.trip_date === day && t.status !== "cancelled").length;
