type Dimension = number | null | undefined;
export type ShippingLineInput = {
  quantity: number;
  weightKg: number;
  lengthCm: Dimension;
  widthCm: Dimension;
  heightCm: Dimension;
};
export type ShippingLineResult = {
  volumePerUnitM3: number;
  totalWeightKg: number;
  totalVolumeM3: number;
  volumetricWeightKg: number;
  chargeableWeightKg: number;
  shippingCost: number;
};

// Match PostgreSQL numeric(12,3) inputs, then round only the final measure.
const scaled = (n: number, digits = 3) => BigInt(Math.round(n * 10 ** digits));
const roundDivision = (n: bigint, d: number) => (n + BigInt(d / 2)) / BigInt(d);
function cubicCmScaled(l: Dimension, w: Dimension, h: Dimension) {
  const cm = (n: Dimension) => (n != null && Number.isFinite(n) && n > 0 && n < 1e9 ? scaled(n) : BigInt(0));
  return cm(l) * cm(w) * cm(h);
}
export function volumeM3(l: Dimension, w: Dimension, h: Dimension) {
  return Number(roundDivision(cubicCmScaled(l, w, h), 1e6)) / 1e9;
}

function volumetricMicros(l: Dimension, w: Dimension, h: Dimension, qty: bigint) {
  // cm³ / 5000 gives kg. Convert 9 decimal places of cm³ to 6 places of kg.
  return roundDivision(qty * cubicCmScaled(l, w, h), 5000 * 1000);
}
export function volumetricWeightKg(l: Dimension, w: Dimension, h: Dimension) {
  return Number(volumetricMicros(l, w, h, BigInt(1))) / 1e6;
}
export type TripPricing = {
  rate: number;
  minimum: number | null;
  minKg: number | null;
  cargoKg: number;
  billedKg: number;
  minimumApplied: boolean;
  total: number;
};

const nonnegativeCents = (n: number | null | undefined) =>
  scaled(n && Number.isFinite(n) && n > 0 ? n : 0, 2);
const micros = BigInt(1e6);
export function routeMinimumKg(ratePerKg: number, minimum?: number | null) {
  const rate = nonnegativeCents(ratePerKg);
  if (!rate) return 0;
  return Number((nonnegativeCents(minimum) * micros + rate / BigInt(2)) / rate) / 1e6;
}

// Preview only. Persisted trips, invoices and documents always use the SQL snapshot.
// Compare exact kg × cents before rounding the minimum ratio for display.
export function calculateTripPricing(
  lines: ReadonlyArray<Pick<ShippingLineResult, "totalWeightKg" | "volumetricWeightKg">>,
  ratePerKg: number,
  minCharge?: number | null,
): TripPricing {
  const rate = nonnegativeCents(ratePerKg),
    minimum = nonnegativeCents(minCharge);
  const minKg = routeMinimumKg(ratePerKg, minCharge);
  const cargo = lines.reduce(
    (sum, line) => sum + scaled(Math.max(line.totalWeightKg, line.volumetricWeightKg), 6),
    BigInt(0),
  );
  const cargoKg = Number(cargo) / 1e6;
  const raw = cargo * rate;
  const minimumApplied = cargo > BigInt(0) && raw < minimum * micros;
  return {
    rate: Number(rate) / 100,
    minimum: Number(minimum) / 100,
    minKg,
    cargoKg,
    billedKg: minimumApplied ? Math.max(minKg, cargoKg) : cargoKg,
    minimumApplied,
    total: Number(minimumApplied ? minimum : roundDivision(raw, 1e6)) / 100,
  };
}

export function calculateShippingLine(
  item: ShippingLineInput,
  ratePerKg: number,
  minCharge?: number | null,
): ShippingLineResult {
  if (
    !Number.isSafeInteger(item.quantity) ||
    item.quantity <= 0 ||
    !Number.isFinite(item.weightKg) ||
    item.weightKg < 0 ||
    !Number.isFinite(ratePerKg) ||
    [item.lengthCm, item.widthCm, item.heightCm].some((n) => n != null && (n < 0 || n >= 1e9))
  )
    throw new Error("Periksa jumlah, berat, ukuran, dan tarif.");
  const volumePerUnitM3 = volumeM3(item.lengthCm, item.widthCm, item.heightCm);
  const qty = BigInt(item.quantity);
  const volume = roundDivision(qty * cubicCmScaled(item.lengthCm, item.widthCm, item.heightCm), 1e6);
  const actual = qty * scaled(item.weightKg) * BigInt(1000);
  const volumetric = volumetricMicros(item.lengthCm, item.widthCm, item.heightCm, qty);
  const measured = { totalWeightKg: Number(actual) / 1e6, volumetricWeightKg: Number(volumetric) / 1e6 };
  const price = calculateTripPricing([measured], ratePerKg, minCharge);
  return {
    volumePerUnitM3,
    ...measured,
    totalVolumeM3: Number(volume) / 1e9,
    chargeableWeightKg: price.billedKg,
    shippingCost: price.total,
  };
}
