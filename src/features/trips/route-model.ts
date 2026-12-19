import type { Customer } from "@/features/master-data/catalog";

export type Stop = {
  customerId: number;
  cityId: number;
  name: string;
  address: string;
  phone: string;
  cityName: string;
};
export type ShipmentRoute = { origin: Stop; destination: Stop };
export type RoutedTrip = {
  origin_customer_id: number | null;
  customer_id: number;
  origin_city_id: number;
  destination_city_id: number;
  route_snapshot: (ShipmentRoute & { driver?: string; vehicle?: string }) | null;
  sender: Customer | null;
  customers: Customer;
  origin_city: { city_name: string };
  destination_city: { city_name: string };
};

// Explicit FK hints are required because both ends now reference customers.
const customerFields =
  "(id,customer_code,customer_name,address,phone,city_id,cost_allocation_number,is_active)";
export const routeFields = [
  "origin_customer_id,customer_id,origin_city_id,destination_city_id,route_snapshot",
  "sender:customers!trips_origin_customer_id_fkey" + customerFields,
  "customers:customers!trips_customer_id_fkey" + customerFields,
  "origin_city:cities!trips_origin_city_id_fkey(city_name)",
  "destination_city:cities!trips_destination_city_id_fkey(city_name)",
].join(",");

export function customerStop(customer?: Customer | null, cityId?: number, cityName = ""): Stop {
  return {
    customerId: customer?.id ?? 0,
    cityId: cityId ?? customer?.city_id ?? 0,
    name: customer?.customer_name ?? "",
    address: customer?.address ?? "",
    phone: customer?.phone ?? "",
    cityName,
  };
}
export function tripRoute(t: RoutedTrip): ShipmentRoute {
  return (
    t.route_snapshot ?? {
      origin: customerStop(t.sender, t.origin_city_id, t.origin_city.city_name),
      destination: customerStop(t.customers, t.destination_city_id, t.destination_city.city_name),
    }
  );
}
export const customerPair = (t: RoutedTrip) => {
  const r = tripRoute(t);
  return (r.origin.name || "Pengirim belum tercatat") + " → " + r.destination.name;
};
export const cityPair = (t: RoutedTrip) => {
  const r = tripRoute(t);
  return r.origin.cityName + " → " + r.destination.cityName;
};
export function validRoute(r: ShipmentRoute) {
  return (
    [r?.origin, r?.destination].every(
      (s) =>
        s &&
        Number.isSafeInteger(s.customerId) &&
        s.customerId > 0 &&
        Number.isSafeInteger(s.cityId) &&
        s.cityId > 0 &&
        typeof s.name === "string" &&
        s.name.trim() &&
        s.name.length <= 180 &&
        typeof s.address === "string" &&
        s.address.length <= 500 &&
        typeof s.phone === "string" &&
        s.phone.length <= 50,
    ) && r.origin.cityId !== r.destination.cityId
  );
}
