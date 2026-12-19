"use client";
import { CustomerSearch } from "./customer-search";
import { Field, Input } from "@/components/operations";
import { CityOptions } from "@/features/master-data/master-fields";
import type { City, Customer } from "@/features/master-data/catalog";
import { customerStop, type ShipmentRoute, type Stop } from "./route-model";

export function RouteFields({
  customers,
  cities,
  value,
  onChange,
  requestCustomer,
  invoice = false,
  legacy = false,
}: {
  customers: Customer[];
  cities: City[];
  value: ShipmentRoute;
  onChange: (v: ShipmentRoute) => void;
  requestCustomer?: () => void;
  invoice?: boolean;
  legacy?: boolean;
}) {
  const sameCity = !!value.origin.cityId && value.origin.cityId === value.destination.cityId;
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        {(["origin", "destination"] as const).map((side) => {
          const from = side === "origin";
          const stop = value[side];
          const locked = invoice && !(from && legacy);
          const update = (next: Partial<Stop>) => onChange({ ...value, [side]: { ...stop, ...next } });
          const selected = customers.find((c) => c.id === stop.customerId);
          const cityLabel = from ? "Kota asal" : "Kota tujuan";
          return (
            <div key={side} className="min-w-0 space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
              {requestCustomer ? (
                <CustomerSearch
                  selected={selected}
                  request={requestCustomer}
                  label={from ? "Customer asal (Pengirim)" : "Customer tujuan (Penerima)"}
                  customers={customers}
                  cities={cities}
                  choose={(c) => {
                    const city = cities.find((v) => v.is_active && v.id === c?.city_id);
                    update(customerStop(c, city?.id ?? 0, city?.city_name));
                  }}
                />
              ) : (
                <Field required label={from ? "Customer asal (Pengirim)" : "Customer tujuan (Penerima)"}>
                  <select
                    name={side + "Customer"}
                    className="field"
                    required
                    disabled={locked}
                    value={stop.customerId || ""}
                    onChange={(e) => {
                      const customer = customers.find((c) => c.id === Number(e.target.value));
                      const city = cities.find((c) => c.is_active && c.id === customer?.city_id);
                      update(
                        customerStop(
                          customer,
                          invoice ? stop.cityId : (city?.id ?? 0),
                          invoice ? stop.cityName : city?.city_name,
                        ),
                      );
                    }}
                  >
                    <option value="">Pilih customer {from ? "asal" : "tujuan"}</option>
                    {customers
                      .filter((c) => c.is_active || c.id === stop.customerId)
                      .map((c) => (
                        <option key={c.id} value={c.id}>
                          {[c.customer_code, c.customer_name].filter(Boolean).join(" · ")}
                          {c.is_active ? "" : " (nonaktif)"}
                        </option>
                      ))}
                  </select>
                </Field>
              )}
              <Field required label={cityLabel}>
                <select
                  name={side + "City"}
                  className="field"
                  required
                  disabled={invoice}
                  value={stop.cityId || ""}
                  onChange={(e) =>
                    update({
                      cityId: Number(e.target.value),
                      cityName: cities.find((c) => c.id === Number(e.target.value))?.city_name ?? "",
                    })
                  }
                >
                  <option value="">Pilih {cityLabel.toLowerCase()}</option>
                  <CityOptions cities={cities} keep={stop.cityId} />
                </select>
              </Field>
              {!!selected?.city_id && stop.cityId !== selected.city_id && !invoice && (
                <p className="text-xs text-blue-700">Kota pengiriman berbeda dari kota master.</p>
              )}
              {!!stop.customerId && (
                <>
                  <Input
                    label={from ? "Nama pengirim" : "Nama penerima"}
                    required
                    value={stop.name}
                    readOnly={locked}
                    onChange={(e) => update({ name: e.target.value })}
                  />
                  <Field label={from ? "Alamat pengirim" : "Alamat penerima"}>
                    <textarea
                      rows={2}
                      className="field"
                      readOnly={locked}
                      value={stop.address}
                      onChange={(e) => update({ address: e.target.value })}
                    />
                  </Field>
                  <Input
                    label={from ? "Kontak pengirim" : "Kontak penerima"}
                    value={stop.phone}
                    readOnly={locked}
                    onChange={(e) => update({ phone: e.target.value })}
                  />
                </>
              )}
            </div>
          );
        })}
      </div>
      {sameCity ? (
        <p role="alert" className="text-xs text-red-700">
          Pilih kota asal dan tujuan yang berbeda.
        </p>
      ) : (
        <p className="text-xs leading-5 text-slate-500">
          {invoice
            ? legacy
              ? "Trip lama belum memiliki pengirim. Lengkapi pengirim sesuai SJ asli. Kota dan penerima tetap."
              : "Rute mengikuti SJ yang sudah terbit. Periksa penerima sebelum menagih."
            : "Kota awal mengikuti master customer. Sesuaikan kota untuk cabang atau gudang. Perubahan ini hanya berlaku untuk trip ini."}
        </p>
      )}
    </>
  );
}
