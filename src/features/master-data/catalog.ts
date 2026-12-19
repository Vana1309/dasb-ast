import { rows, numeric, textValue } from "@/lib/operations";
import { volumeM3 } from "@/features/trips/shipping-calculation";
export type Base = { id: number; is_active: boolean };
export type Item = Base & {
  item_code: string;
  item_name: string;
  weight_kg: number;
  net_weight_kg: number | null;
  volumetric_weight_kg: number;
  length_cm: number;
  width_cm: number;
  height_cm: number;
  volume_m3: number;
  unit: string;
};
export type City = Base & { city_name: string; province: string; postal_code: string | null };
export type Vehicle = Base & {
  plate_number: string;
  vehicle_name: string | null;
  vehicle_type: string | null;
  capacity_weight_kg: number | null;
};
export type Customer = Base & {
  customer_code: string | null;
  cost_allocation_number: string | null;
  customer_name: string;
  city_id: number | null;
  address: string | null;
  phone: string | null;
};
export type Rate = Base & {
  origin_city_id: number;
  destination_city_id: number;
  rate_per_kg: number;
  min_charge: number;
  effective_date: string;
  expired_date: string | null;
};
export type RecordRow = Item | City | Customer | Rate | Vehicle;
export type Catalog = { cities: City[]; customers: Customer[]; shipping_rates: Rate[]; vehicles: Vehicle[] };
export type Tab = "items" | keyof Catalog;

export async function loadDestinations() {
  const [cities, customers] = await Promise.all([
    rows<City>("cities", "id,city_name,province,postal_code,is_active"),
    rows<Customer>(
      "customers",
      "id,customer_name,customer_code,city_id,address,phone,cost_allocation_number,is_active",
    ),
  ]);
  cities.sort((a, b) => cityLabel(a).localeCompare(cityLabel(b), "id"));
  return { cities, customers };
}
export async function loadCatalog() {
  const [{ cities, customers }, shipping_rates] = await Promise.all([
    loadDestinations(),
    rows<Rate>(
      "shipping_rates",
      "id,origin_city_id,destination_city_id,rate_per_kg,min_charge,effective_date,expired_date,is_active",
    ),
  ]);
  shipping_rates.sort((a, b) => b.effective_date.localeCompare(a.effective_date));
  return { cities, customers, shipping_rates };
}
export async function loadMasterData(): Promise<Catalog> {
  const [catalog, vehicles] = await Promise.all([
    loadCatalog(),
    rows<Vehicle>("vehicles", "id,plate_number,vehicle_name,vehicle_type,capacity_weight_kg,is_active"),
  ]);
  return { ...catalog, vehicles };
}
export function cityLabel(city: City) {
  return city.city_name + ", " + city.province;
}
export function itemReady(i: Item) {
  return i.weight_kg > 0 && i.length_cm > 0 && i.width_cm > 0 && i.height_cm > 0;
}
export function applicable(rate: Rate, day: string) {
  return rate.is_active && rate.effective_date <= day && (!rate.expired_date || day <= rate.expired_date);
}
export function itemFields(form: FormData, allowIncomplete = false) {
  const measure = (key: string) =>
    allowIncomplete && !textValue(form, key, false) ? 0 : numeric(form, key, allowIncomplete ? 0 : 0.001);
  const fields = {
    item_code: textValue(form, "item_code").toUpperCase(),
    item_name: textValue(form, "item_name"),
    unit: textValue(form, "unit"),
    weight_kg: measure("weight_kg"),
    net_weight_kg: textValue(form, "net_weight_kg", false) ? numeric(form, "net_weight_kg") : null,
    length_cm: measure("length_cm"),
    width_cm: measure("width_cm"),
    height_cm: measure("height_cm"),
  };
  const volume = volumeM3(fields.length_cm, fields.width_cm, fields.height_cm);
  if (volume >= 1e6) throw new Error("Ukuran di luar batas volume. Periksa dimensi dalam cm.");
  return fields;
}
export function masterPayload(tab: Tab, form: FormData, db: Catalog, id?: number) {
  const is_active = form.has("is_active");
  const optional = (key: string) => textValue(form, key, false) || null;
  if (tab === "items") return { ...itemFields(form, true), is_active };
  if (tab === "vehicles") {
    const plate_number = textValue(form, "plate_number").toUpperCase().replace(/\s+/g, " ");
    const key = (value: string) => value.toUpperCase().replace(/\s+/g, "");
    if (db.vehicles.some((v) => v.id !== id && key(v.plate_number) === key(plate_number)))
      throw new Error("Pelat nomor sudah terdaftar. Periksa juga kendaraan nonaktif.");
    return {
      plate_number,
      vehicle_name: optional("vehicle_name"),
      vehicle_type: optional("vehicle_type"),
      capacity_weight_kg: optional("capacity_weight_kg") ? numeric(form, "capacity_weight_kg") : null,
      is_active,
    };
  }
  if (tab === "cities")
    return {
      city_name: textValue(form, "city_name"),
      province: textValue(form, "province"),
      postal_code: optional("postal_code"),
      is_active,
    };
  if (tab === "customers")
    return {
      customer_code: optional("customer_code")?.toUpperCase() || null,
      customer_name: textValue(form, "customer_name"),
      cost_allocation_number: optional("cost_allocation_number"),
      address: optional("address"),
      phone: optional("phone"),
      city_id: optional("city_id") ? numeric(form, "city_id", 1) : null,
      is_active,
    };
  const from = numeric(form, "origin_city_id", 1),
    to = numeric(form, "destination_city_id", 1);
  const start = textValue(form, "effective_date"),
    end = optional("expired_date");
  if (from === to) throw new Error("Kota asal dan tujuan harus berbeda.");
  if (end && end < start) throw new Error("Tanggal akhir tidak boleh sebelum tanggal mulai.");
  if (is_active) {
    if (![from, to].every((cid) => db.cities.some((c) => c.id === cid && c.is_active)))
      throw new Error("Pilih dua kota yang aktif.");
    if (
      db.shipping_rates.some(
        (r) =>
          r.id !== id &&
          r.is_active &&
          r.origin_city_id === from &&
          r.destination_city_id === to &&
          (!end || r.effective_date <= end) &&
          (!r.expired_date || start <= r.expired_date),
      )
    )
      throw new Error("Sudah ada tarif aktif pada periode ini. Tanggal akhir termasuk masa berlaku.");
  }
  return {
    origin_city_id: from,
    destination_city_id: to,
    rate_per_kg: numeric(form, "rate_per_kg"),
    min_charge: numeric(form, "min_charge"),
    effective_date: start,
    expired_date: end,
    is_active,
  };
}
