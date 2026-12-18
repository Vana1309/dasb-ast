import { createClient } from "@/lib/supabase/client";
import { rows } from "@/lib/operations";
import type { City } from "@/features/master-data/catalog";

export type RequestKind = "city" | "customer";
export type MasterRequest = {
  id: number;
  kind: RequestKind;
  status: "pending" | "approved" | "rejected";
  name: string;
  submitted_at: string;
  province: string | null;
  postal_code: string | null;
  city_id: number | null;
  address: string | null;
  phone: string | null;
  driver_notes: string | null;
  profiles?: { full_name: string } | null;
  city: { city_name: string; province: string } | null;
  master_request_reviews: { notes: string | null; reviewed_at: string } | null;
};
export const requestLabel = { city: "Kota / kabupaten", customer: "Customer" };
export const requestArea = (r: MasterRequest) =>
  r.kind === "city"
    ? [r.province, r.postal_code].filter(Boolean).join(" · ")
    : r.city
      ? r.city.city_name + ", " + r.city.province
      : "Kota belum ditentukan";

export const loadCities = () =>
  rows<City>("cities", "id,city_name,province,postal_code,is_active").then((list) =>
    list.sort((a, b) => a.city_name.localeCompare(b.city_name, "id")),
  );

export function loadMasterRequests(driverId?: string) {
  const fields =
    "id,kind,name,submitted_at,status,province,postal_code,city_id,address,phone,driver_notes,city:cities!pending_master_requests_city_id_fkey(city_name,province),master_request_reviews(notes,reviewed_at)";
  return rows<MasterRequest>(
    "pending_master_requests",
    fields + (driverId ? "" : ",profiles!submitted_by(full_name)"),
    undefined,
    driverId ? { key: "submitted_by", value: driverId } : { key: "status", value: "pending" },
  );
}

export async function pendingCount() {
  const db = createClient();
  const queues = await Promise.all(
    ["pending_items", "pending_master_requests"].map((table) =>
      db.from(table).select("id", { count: "exact", head: true }).eq("status", "pending"),
    ),
  );
  const error = queues.find((q) => q.error)?.error;
  return { count: queues.reduce((n, q) => n + (q.count ?? 0), 0), error };
}
