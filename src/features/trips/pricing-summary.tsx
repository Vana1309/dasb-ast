import { numberID, rupiah } from "@/lib/operations";
import type { TripPricing } from "./shipping-calculation";

export type StoredPrice = {
  rate_per_kg_snapshot: number;
  min_charge_snapshot: number | null;
  min_chargeable_kg: number | null;
  minimum_applied: boolean | null;
  cargo_chargeable_kg: number | null;
  chargeable_weight_kg: number;
  shipping_cost: number;
};
export const priceFields =
  "rate_per_kg_snapshot,min_charge_snapshot,min_chargeable_kg,minimum_applied,cargo_chargeable_kg,chargeable_weight_kg,shipping_cost";

export function storedPricing(t: StoredPrice): TripPricing {
  return {
    rate: t.rate_per_kg_snapshot,
    minimum: t.min_charge_snapshot,
    minKg: t.min_chargeable_kg,
    minimumApplied: !!t.minimum_applied,
    cargoKg: t.cargo_chargeable_kg ?? t.chargeable_weight_kg,
    billedKg: t.chargeable_weight_kg,
    total: t.shipping_cost,
  };
}

export function PricingSummary({
  price: p,
  compact = false,
  estimate = false,
}: {
  price: TripPricing;
  compact?: boolean;
  estimate?: boolean;
}) {
  const limit =
    p.minimum == null
      ? "Minimum tidak tercatat (trip lama)"
      : "Minimum " +
        rupiah(p.minimum) +
        " · " +
        (p.rate > 0 || !p.minimum ? numberID(p.minKg ?? 0, 6) + " kg" : "tanpa batas kg");
  return (
    <div
      className={compact ? "space-y-1 text-xs" : "rounded-xl bg-blue-50 p-3 text-xs leading-5 text-blue-950"}
    >
      <div className={compact ? "font-bold" : "flex flex-wrap justify-between gap-x-4 font-bold"}>
        {!compact && <span>{estimate ? "Estimasi ongkir" : "Ongkir trip"}</span>}
        <b>{rupiah(p.total)}</b>
      </div>
      <div>
        {rupiah(p.rate)}/kg{!compact && " · " + limit}
      </div>
      {compact && <div>{limit}</div>}
      <div>
        {numberID(p.cargoKg, 6)} kg muatan · <b>{numberID(p.billedKg, 6)} kg ditagih</b>
      </div>
      {p.minimumApplied && (
        <div className="mt-1">
          <span className="inline-block rounded-md bg-amber-100 px-2 py-1 font-semibold text-amber-900">
            Minimum rute diterapkan
          </span>
          {!compact && (
            <p className="mt-1">Berat tagihan dan ongkir dibagi sesuai porsi berat tiap barang.</p>
          )}
        </div>
      )}
    </div>
  );
}
