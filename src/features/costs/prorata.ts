export const categories = {
  fuel: "Bensin / BBM",
  toll: "Tol",
  parking: "Parkir",
  manpower: "Tenaga kerja",
  meal: "Makan",
  other: "Lainnya",
};
export type CostKey = keyof typeof categories;
export const keys = Object.keys(categories) as CostKey[];
type Identity = { driver_id: string; profiles: { full_name: string } | null };
export type Cost = Identity & { cost_date: string; cost_type: CostKey; amount: number };
export type DatedTrip = Identity & {
  trip_date: string;
  status: string;
  id: number;
  trip_number: string;
  shipping_cost: number;
};
export const cents = (amount: number) => Math.round(Number(amount) * 100);
export function dailySummary(costs: Cost[], trips: DatedTrip[]) {
  function make(driver: Identity, day: string) {
    return {
      day,
      driver: driver.profiles?.full_name || "Driver " + driver.driver_id.slice(0, 8),
      driverId: driver.driver_id,
      totals: { fuel: 0, toll: 0, parking: 0, manpower: 0, meal: 0, other: 0 },
      trips: [] as DatedTrip[],
      total: 0,
    };
  }
  const groups = new Map<string, ReturnType<typeof make>>();
  function group(row: Identity, day: string) {
    const key = row.driver_id + ":" + day;
    if (!groups.has(key)) groups.set(key, make(row, day));
    return groups.get(key)!;
  }
  for (const c of costs) {
    const g = group(c, c.cost_date);
    g.totals[c.cost_type] += cents(c.amount);
    g.total += cents(c.amount);
  }
  for (const t of trips) if (t.status !== "cancelled") group(t, t.trip_date).trips.push(t);
  return Array.from(groups.values(), (g) => {
    const n = g.trips.length;
    // Distribute remaining cents deterministically so allocations sum to the daily amount.
    const base = n ? Math.floor(g.total / n) : 0;
    const allocations = g.trips
      .sort((a, b) => a.id - b.id)
      .map((t, i) => ({ ...t, share: (base + (i < g.total % n ? 1 : 0)) / 100 }));
    const amounts = { ...g.totals };
    keys.forEach((k) => (amounts[k] /= 100));
    return {
      ...g,
      totals: amounts,
      total: g.total / 100,
      count: n,
      perTrip: n ? g.total / n / 100 : 0,
      allocations,
    };
  }).sort((a, b) => b.day.localeCompare(a.day) || a.driver.localeCompare(b.driver));
}
