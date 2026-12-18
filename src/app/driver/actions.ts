"use server";

import type { ShipmentNumbers } from "@/features/trips/shipment-numbers";
import { createClient } from "@/lib/supabase/server";
import { account } from "@/lib/supabase/admin-access";
import { validRoute, type ShipmentRoute } from "@/features/trips/route-model";
import { messageOf } from "@/lib/operations";

async function runDriverRpc(name: string, params: Record<string, unknown>) {
  const db = await createClient();
  const {
    data: { user },
  } = await db.auth.getUser();
  if (!user) return { error: "Sesi berakhir. Silakan masuk kembali." };
  const access = await account(db, user);
  if (!("role" in access) || access.role !== "driver") return { error: "Akses khusus driver aktif." };
  const { error } = await db.rpc(name, params);
  return { error: error ? messageOf(error) : null };
}
const validId = (n: number) => Number.isSafeInteger(n) && n > 0;
const validQty = (n: number) => validId(n) && n <= 2147483647;
const validDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);
export type DriverLine = { quantity: number } & (
  { item_id: number } | { manual_name: string; notes: string }
);
export async function submitTrip(input: {
  number: string;
  day: string;
  vehicle: number;
  route: ShipmentRoute;
  numbers: ShipmentNumbers;
  lines: DriverLine[];
}) {
  if (
    typeof input?.number !== "string" ||
    !input.number.trim() ||
    !validDate(input.day) ||
    !validId(input.vehicle) ||
    !validRoute(input.route)
  )
    return { error: "Lengkapi SJ, kendaraan, customer, serta kota asal dan tujuan." };
  if (
    !Array.isArray(input.lines) ||
    !input.lines.length ||
    input.lines.some(
      (line) =>
        !line ||
        !validQty(line.quantity) ||
        ("item_id" in line
          ? !validId(line.item_id)
          : typeof line.manual_name !== "string" ||
            !line.manual_name.trim() ||
            typeof line.notes !== "string"),
    )
  )
    return { error: "Periksa nama dan jumlah barang." };
  if (
    !input.numbers ||
    [input.numbers.delivery_number, input.numbers.cost_allocation_number].some(
      (v) => v !== null && (typeof v !== "string" || v.trim().length > 100 || /[\r\n]/.test(v.trim())),
    )
  )
    return { error: "Periksa Delivery Number dan Cost Allocation Number." };
  return runDriverRpc("submit_numbered_trip", {
    p_numbers: {
      delivery_number: input.numbers.delivery_number?.trim() || null,
      cost_allocation_number: input.numbers.cost_allocation_number?.trim() || null,
    },
    p_sj_number: input.number.trim(),
    p_sj_date: input.day,
    p_vehicle_id: input.vehicle,
    p_route: input.route,
    p_items: input.lines.map((line) =>
      "item_id" in line
        ? { item_id: line.item_id, quantity: line.quantity }
        : { manual_name: line.manual_name.trim(), notes: line.notes.trim(), quantity: line.quantity },
    ),
  });
}
export async function submitMasterRequest(kind: "city" | "customer", form: FormData) {
  if ((kind !== "city" && kind !== "customer") || !(form instanceof FormData))
    return { error: "Pengajuan tidak valid." };
  const value = (key: string) => String(form.get(key) ?? "").trim() || null;
  const name = value("name"),
    province = value("province"),
    city = value("city_id");
  if (!name || name.length > 180 || (kind === "city" && (!province || province.length > 100)))
    return { error: "Periksa nama dan provinsi pada pengajuan." };
  if (city && !validId(Number(city))) return { error: "Periksa kota customer." };
  return runDriverRpc("submit_master_request", {
    p_kind: kind,
    p_details: {
      name,
      driver_notes: value("driver_notes"),
      ...(kind === "city"
        ? { province, postal_code: value("postal_code") }
        : { city_id: city ? Number(city) : null, address: value("address"), phone: value("phone") }),
    },
  });
}
export async function submitCosts(day: string, amounts: number[], notes: string) {
  if (
    !validDate(day) ||
    !Array.isArray(amounts) ||
    amounts.length !== 3 ||
    !amounts.every((n) => Number.isFinite(n) && n >= 0) ||
    typeof notes !== "string"
  )
    return { error: "Tanggal atau biaya tidak valid." };
  return runDriverRpc("save_driver_expenses", {
    p_day: day,
    p_fuel: amounts[0],
    p_toll_parking: amounts[1],
    p_manpower_meal: amounts[2],
    p_notes: notes.trim(),
  });
}
export async function retryItem(id: number, name: string, qty: number, notes: string) {
  if (!validId(id) || !validQty(qty) || typeof name !== "string" || !name.trim() || typeof notes !== "string")
    return { error: "Nama dan jumlah barang wajib diisi." };
  return runDriverRpc("retry_driver_item", {
    p_id: id,
    p_name: name.trim(),
    p_qty: qty,
    p_notes: notes.trim(),
  });
}
