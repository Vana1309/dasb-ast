import { privateHeaders, sessionFor, problem } from "@/lib/supabase/api-access";
import { csvFile, excelFile, reportFilter, monthValid } from "@/features/trips/report-file";
import { reportRows } from "@/features/trips/report-data";
import { loadReport, reportCsv } from "@/features/costs/summary";
import { loadExecutiveMonth } from "@/features/management/data";
import {
  auditCsv,
  filterAudit,
  executiveReport,
  dateWindows,
  type Period,
} from "@/features/management/metrics";

export const runtime = "nodejs";
export const maxDuration = 60;
function download(content: string | Uint8Array, name: string) {
  return new Response(typeof content === "string" ? content : new Uint8Array(content), {
    headers: {
      ...privateHeaders,
      "Content-Type":
        typeof content === "string"
          ? "text/csv; charset=utf-8"
          : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": 'attachment; filename="' + name + '"',
    },
  });
}
type Context = { params: Promise<{ kind: string }> };
export async function GET(req: Request, { params }: Context) {
  try {
    const { kind } = await params;
    if (!["trips", "costs", "audit"].includes(kind)) return problem(404, "Tidak tersedia.");
    const q = new URL(req.url).searchParams;
    const summary = q.get("view") === "summary" && kind !== "trips";
    const access = await sessionFor(
      kind === "audit" ? ["management"] : ["admin", "finance"],
      summary ? "report-screen" : "report",
      summary ? 60 : 12,
    );
    if (access instanceof Response) return access;
    if (kind !== "trips") {
      const month = q.get("month") ?? "";
      if (!monthValid(month)) return problem(400, "Periksa periode.");
      if (kind === "audit") {
        if (!summary) return problem(400, "Periksa tampilan.");
        return Response.json(await loadExecutiveMonth(month, access.db), { headers: privateHeaders });
      }
      const report = await loadReport(month, access.db);
      if (summary) return Response.json(report, { headers: privateHeaders });
      return download(reportCsv(report), "Rekap-Asta-" + month + ".csv");
    }
    const filter = reportFilter(q),
      format = q.get("format") ?? "csv";
    if (!filter || !["csv", "xlsx"].includes(format)) return problem(400, "Periksa filter.");
    const rows = await reportRows(access.db, filter);
    return download(
      format === "csv" ? csvFile(rows) : excelFile(rows),
      "Trip-SJ-Invoice-" + filter.from + "_" + filter.until + "." + format,
    );
  } catch {
    return problem(503, "Laporan belum dapat dimuat.");
  }
}
export async function POST(req: Request, { params }: Context) {
  try {
    if ((await params).kind !== "audit") return problem(404, "Tidak tersedia.");
    if (!req.headers.get("content-type")?.startsWith("application/json"))
      return problem(400, "Format tidak valid.");
    const access = await sessionFor(["management"], "audit", 12);
    if (access instanceof Response) return access;
    const { month, period, slot, driver, query } = await req.json();
    if (
      typeof month !== "string" ||
      !monthValid(month) ||
      !["Bulanan", "Mingguan", "Harian"].includes(period) ||
      !Number.isInteger(slot) ||
      !dateWindows(month, period as Period)[slot] ||
      typeof driver !== "string" ||
      driver.length > 50 ||
      typeof query !== "string" ||
      query.length > 300
    )
      return problem(400, "Periksa filter.");
    const data = await loadExecutiveMonth(month, access.db);
    const report = executiveReport(data.trips, data.days, month, period, slot);
    return download(auditCsv(filterAudit(report.rows, driver, query)), "Audit-Asta-" + month + ".csv");
  } catch {
    return problem(503, "Laporan belum dapat dimuat.");
  }
}
