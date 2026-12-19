import { createClient } from "@/lib/supabase/client";
import { notifInvalid, notifRequired } from "@/features/trips/invoice-notif";

export const numberID = (value: number, digits = 3) =>
  Number(value).toLocaleString("id-ID", { maximumFractionDigits: digits });
export const rupiah = (value: number) => "Rp " + numberID(value, 2);
export const dateID = (iso: string) =>
  new Date(iso.slice(0, 10) + "T00:00:00").toLocaleDateString("id-ID", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
export const today = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Jakarta" }).format(new Date());

export function messageOf(error: unknown) {
  const { code, message } = (error ?? {}) as { code?: string; message?: string };
  switch (code) {
    case "AN001":
      return notifRequired;
    case "AN002":
      return notifInvalid;
    case "23505":
      return "Data sudah ada. Periksa kembali kode, nama, atau nomor yang digunakan.";
    case "23503":
      return "Data masih terhubung ke transaksi atau master lain. Nonaktifkan data bila tidak digunakan lagi.";
    case "23P01":
      return "Periode tarif aktif bertumpang tindih untuk rute ini. Ubah masa berlaku tarif.";
    case "23514":
      return "Periksa nilai angka, kota asal dan tujuan, serta tanggal berlaku.";
    case "22003":
      return "Nilai terlalu besar. Periksa satuan dan jumlah digit.";
    case "42501":
      return "Akses ditolak. Periksa peran dan status akun.";
    case "PGRST116":
      return "Data tidak ditemukan atau sudah berubah. Muat ulang daftar.";
    case "PGRST202":

    case "PGRST204":
    case "42703":
      return "Layanan belum tersedia. Hubungi pengelola aplikasi.";
  }
  return message?.includes("fetch")
    ? "Koneksi terputus. Periksa jaringan dan muat ulang."
    : error instanceof Error && !code && !(error instanceof TypeError)
      ? error.message
      : "Data tidak dapat diproses. Periksa isian atau muat ulang.";
}

// Read every page in a stable order, including projects with a low PostgREST row limit.
export async function rows<T>(
  table: string,
  fields: string,
  period?: { column: string; month: string },
  filter?:
    { key: "driver_id" | "submitted_by" | "status"; value: string } | { key: "is_active"; value: boolean },
  db = createClient(),
): Promise<T[]> {
  const result: T[] = [];
  for (;;) {
    let query = db.from(table).select(fields, { count: "exact" }).order("id", { ascending: false });
    if (filter) query = query.eq(filter.key, filter.value);
    if (period) {
      const { month, column } = period;
      const [y, m] = month.split("-").map(Number);
      const next = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10);
      query = query.gte(column, month + "-01").lt(column, next);
    }
    const { data, error, count } = await query.range(result.length, result.length + 499);
    if (error) throw error;
    result.push(...(data as unknown as T[]));
    if (!data.length || (count != null ? result.length >= count : data.length < 500)) return result;
  }
}
export async function rpc(name: string, args: Record<string, unknown>) {
  const { data, error } = await createClient().rpc(name, args);
  if (error) throw error;
  return data;
}
export function textValue(form: FormData, key: string, required = true) {
  const value = String(form.get(key) ?? "").trim();
  if (required && !value) throw new Error("Lengkapi semua kolom wajib.");
  return value;
}
export function numeric(form: FormData, key: string, min = 0) {
  const value = Number(textValue(form, key));
  if (!Number.isFinite(value) || value < min) throw new Error("Nilai angka tidak valid.");
  return value;
}
