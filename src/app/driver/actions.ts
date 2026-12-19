"use server";

import type { ShipmentNumbers } from "@/features/trips/shipment-numbers";
import { createClient } from "@/lib/supabase/server";
import { account } from "@/lib/supabase/admin-access";
import { validRoute, type ShipmentRoute } from "@/features/trips/route-model";
import { allowedRequest } from "@/lib/request-limit";
import { normalizePhoto } from "@/lib/shipment-photo";
import { messageOf } from "@/lib/operations";

async function runDriverRpc(
  name: string,
  params: Record<string, unknown>,
  photo?: FormDataEntryValue | null,
  kind?: "sj" | "handover",
) {
  try {
    const db = await createClient();
    const {
      data: { user },
    } = await db.auth.getUser();
    if (!user) return { error: "Sesi berakhir. Silakan masuk kembali." };
    const access = await account(db, user);
    if (!("role" in access) || access.role !== "driver") return { error: "Akses khusus driver aktif." };
    if (!allowedRequest("driver:" + user.id, 30)) return { error: "Tunggu sebentar, lalu coba lagi." };
    if (kind) {
      let path: string | null = null;
      if (photo instanceof File && photo.size) {
        const jpeg = await normalizePhoto(photo);
        if (!jpeg) return { error: "Foto tidak valid. Gunakan JPG, PNG atau WebP maksimal 3 MB." };
        path = user.id + "/" + kind + "/" + crypto.randomUUID() + ".jpg";
        const result = await db.storage
          .from("shipment-proofs")
          .upload(path, jpeg, { contentType: "image/jpeg", upsert: false, cacheControl: "0" });
        if (result.error) return { error: "Foto gagal diunggah. Periksa koneksi dan coba lagi." };
      } else if (kind === "handover" || (photo && (!(photo instanceof File) || photo.name))) {
        return { error: "Pilih foto yang valid." };
      }
      params[kind === "sj" ? "p_sj_photo" : "p_proof"] = path;
    }
    const { error } = await db.rpc(name, params);
    if (error?.code === "P0001") {
      if (error.message.includes("Nomor surat jalan sudah dipakai"))
        return { error: "Nomor SJ sudah digunakan. Periksa riwayat trip." };
      if (error.message.includes("Tarif aktif"))
        return { error: "Rute belum tersedia untuk tanggal tersebut. Hubungi admin." };
      return { error: "Periksa status trip, tanggal, barang dan data pengiriman. Muat ulang bila perlu." };
    }
    return { error: error ? messageOf(error) : null };
  } catch {
    return { error: "Permintaan gagal diproses. Periksa koneksi dan coba lagi." };
  }
}
const validId = (n: number) => Number.isSafeInteger(n) && n > 0;
const validQty = (n: number) => validId(n) && n <= 2147483647;
const validDate = (s: string) =>
  typeof s === "string" &&
  /^\d{4}-\d{2}-\d{2}$/.test(s) &&
  Number.isFinite(Date.parse(s)) &&
  new Date(s).toISOString().slice(0, 10) === s;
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
  photo: FormDataEntryValue | null;
}) {
  if (
    typeof input?.number !== "string" ||
    !input.number.trim() ||
    input.number.length > 100 ||
    !validDate(input.day) ||
    !validId(input.vehicle) ||
    !validRoute(input.route)
  )
    return { error: "Lengkapi SJ, kendaraan, customer, serta kota asal dan tujuan." };
  if (
    !Array.isArray(input.lines) ||
    !input.lines.length ||
    input.lines.length > 250 ||
    input.lines.some(
      (line) =>
        !line ||
        typeof line !== "object" ||
        !validQty(line.quantity) ||
        ("item_id" in line
          ? !validId(line.item_id)
          : typeof line.manual_name !== "string" ||
            !line.manual_name.trim() ||
            line.manual_name.length > 180 ||
            typeof line.notes !== "string" ||
            line.notes.length > 500),
    )
  )
    return { error: "Periksa nama dan jumlah barang." };
  if (
    !input.numbers ||
    [input.numbers.delivery_number, input.numbers.cost_allocation_number].some(
      (v) => typeof v !== "string" || !v.trim() || v.trim().length > 100 || /[\r\n]/.test(v),
    )
  )
    return { error: "Periksa Delivery Number dan Cost Allocation Number." };
  return runDriverRpc(
    "register_driver_trip",
    {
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
    },
    input.photo,
    "sj",
  );
}
export async function finishTrip(id: number, form: FormData) {
  const name = form instanceof FormData ? form.get("receiver") : null;
  if (!validId(id) || typeof name !== "string" || !name.trim() || name.length > 120 || /[\r\n]/.test(name))
    return { error: "Isi nama penerima yang valid." };
  return runDriverRpc(
    "complete_driver_trip",
    { p_trip_id: id, p_receiver: name.trim() },
    form.get("photo"),
    "handover",
  );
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
