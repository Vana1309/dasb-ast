import type { Report } from "@/features/costs/summary";
import type { loadExecutiveMonth } from "@/features/management/data";

async function read<T>(kind: "costs" | "audit", month: string): Promise<T> {
  const res = await fetch("/api/reports/" + kind + "?view=summary&month=" + encodeURIComponent(month), {
    cache: "no-store",
  });
  if (!res.ok || res.redirected) throw new Error("Laporan belum bisa dimuat. Periksa sesi dan periode Anda.");
  return res.json();
}
export const readCosts = (month: string) => read<Report>("costs", month);
export const readExecutive = (month: string) =>
  read<Awaited<ReturnType<typeof loadExecutiveMonth>>>("audit", month);
