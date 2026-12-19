"use client";

import { useState, useCallback, useMemo } from "react";
import {
  Download,
  Printer,
  Truck,
  Package,
  Boxes,
  Wallet,
  ChartColumn,
  Calculator,
  Building2,
  PieChart,
  ClipboardList,
  ArrowUpRight,
  CalendarDays,
} from "lucide-react";
import { PortalBrand } from "@/components/portal-brand";
import { SignOut } from "@/components/app-shell";
import { useResource, Feedback, Modal, Reload, SearchBox, Tag, Table } from "@/components/operations";
import { dateID, numberID, rupiah, today } from "@/lib/operations";
import { TripPhotos } from "@/features/trips/trip-photos";
import { DocumentLinks } from "@/features/trips/document-links";
import { PricingSummary, storedPricing } from "@/features/trips/pricing-summary";
import { readExecutive } from "@/lib/report-client";
import {
  breakEven,
  dateWindows,
  executiveReport,
  filterAudit,
  type Period,
  type AuditRow,
  type ExecutiveReport,
} from "./metrics";

const pct = (n: number | null) => (n == null ? "—" : numberID(n, 1) + "%");
const signed = (n: number) => (n < 0 ? "text-rose-700" : "text-emerald-700");
async function exportAudit(report: ExecutiveReport, filters: object) {
  const res = await fetch("/api/reports/audit", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(filters),
  });
  if (!res.ok || res.redirected) throw new Error("Laporan belum dapat diunduh.");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(await res.blob());
  a.download = "Audit-Asta-" + report.range.from + "_" + report.range.until + ".csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1500);
}
function Results({ r }: { r: ExecutiveReport }) {
  const figures = [
    {
      label: "Total trip",
      icon: Truck,
      value: numberID(r.rows.length),
      note: r.rows.filter((t) => !t.invoice).length + " belum ditagih",
      style: "bg-blue-50 text-blue-700",
    },
    {
      label: "Total volume",
      icon: Boxes,
      value: numberID(r.volume, 6) + " m³",
      note: "Volume muatan",
      style: "bg-blue-50 text-blue-700",
    },
    {
      label: "Jumlah barang",
      icon: Package,
      value: numberID(r.units),
      note: "Unit terverifikasi",
      style: "bg-blue-50 text-blue-700",
    },
    {
      label: "Biaya konsumtif",
      icon: Wallet,
      value: rupiah(r.cost),
      note: "Operasional driver",
      style: "bg-amber-100 text-amber-800",
    },
  ];
  return (
    <section>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xs font-extrabold uppercase tracking-widest text-slate-500">
          5 hasil utama · Ringkasan performa
        </h2>
        <b className="text-xs text-slate-600">
          {dateID(r.range.from)} – {dateID(r.range.until)}
        </b>
      </div>
      <div className="exec-results grid grid-cols-2 gap-3 lg:grid-cols-5">
        {figures.map(({ label, icon: Icon, value, note, style }) => (
          <article key={label} className="panel p-4">
            <div className="flex items-center justify-between gap-1">
              <span className="text-xs font-semibold text-slate-600">{label}</span>
              <span className={"rounded-xl p-2 " + style}>
                <Icon size={17} />
              </span>
            </div>
            <div className="my-2 break-words text-xl font-extrabold tracking-tight">{value}</div>
            <p className="muted text-xs">{note}</p>
          </article>
        ))}
        <article
          className={
            "panel col-span-2 p-4 text-white lg:col-span-1 " +
            (r.profit < 0 ? "!border-rose-900 !bg-rose-900" : "!border-slate-900 !bg-slate-900")
          }
        >
          <div className="flex items-center justify-between gap-1">
            <b className="text-xs">Net profit</b>
            <span
              className={
                "rounded-full px-2 py-1.5 text-[11px] font-semibold " +
                (r.profit > 0 ? "bg-emerald-400/15 text-emerald-200" : "bg-white/15")
              }
            >
              {r.profit > 0 ? "Profitable" : r.profit < 0 ? "Loss" : "Impas"}
            </span>
          </div>
          <p className="my-2 break-words text-xl font-extrabold tracking-tight">{rupiah(r.profit)}</p>
          <p className="text-xs">Margin bersih {pct(r.margin)}</p>
        </article>
      </div>
      <p className="mt-3 text-xs leading-5 text-slate-600">
        Omzet {rupiah(r.revenue)} dari invoice aktif untuk tanggal trip yang dipilih, dikurangi biaya
        operasional driver. Trip batal dikecualikan.
        {r.unallocated > 0 && <b> Termasuk biaya {rupiah(r.unallocated)} pada hari tanpa trip.</b>}
      </p>
    </section>
  );
}
function ProfitChart({ r }: { r: ExecutiveReport }) {
  const [focus, setFocus] = useState(0);
  const max = Math.max(1, ...r.chart.flatMap((p) => [Math.abs(p.profit), p.cost]));
  const active = r.chart[focus] ?? r.chart[0];
  return (
    <section className="panel exec-card">
      <h2>
        <ChartColumn />
        Analisis Profitable vs Loss
      </h2>
      <p className="mt-2 text-xs text-slate-500">
        Biaya terhadap omzet <b className="text-amber-700">{pct(r.efficiency)}</b> · Margin bersih{" "}
        <b className={signed(r.profit)}>{pct(r.margin)}</b>
      </p>
      {active ? (
        <>
          <div className="mt-4 flex flex-wrap gap-x-4 gap-y-1 rounded-xl bg-slate-50 p-3 text-xs">
            <b>{active.label}</b>
            <span className={signed(active.profit)}>
              Net profit <b>{rupiah(active.profit)}</b>
            </span>
            <span className="text-amber-800">
              Biaya <b>{rupiah(active.cost)}</b>
            </span>
          </div>
          <div className="exec-graph">
            {r.chart.map((point, i) => (
              <button
                type="button"
                key={point.label + i}
                onFocus={() => setFocus(i)}
                onClick={() => setFocus(i)}
                onMouseEnter={() => setFocus(i)}
                aria-pressed={point === active}
                title={point.label + " · Profit " + rupiah(point.profit) + " · Biaya " + rupiah(point.cost)}
              >
                <span className="exec-bars">
                  <span
                    className={point.profit < 0 ? "bg-rose-600" : "bg-emerald-600"}
                    style={{ height: (Math.abs(point.profit) / max) * 100 + "%" }}
                  />
                  <span className="bg-amber-400" style={{ height: (point.cost / max) * 100 + "%" }} />
                </span>
                <span className="mt-2 block break-words text-[11px] font-semibold">{point.label}</span>
                <span className="hidden print:block">
                  {rupiah(point.profit)} / {rupiah(point.cost)}
                </span>
              </button>
            ))}
          </div>
          <p className="mt-3 flex flex-wrap gap-x-4 text-xs font-semibold">
            <span className="text-emerald-700">● Profit</span>
            <span className="text-rose-700">● Kerugian</span>
            <span className="text-amber-700">● Biaya</span>
            <span className="muted font-normal">
              Per {r.period === "Harian" ? "driver" : r.period === "Mingguan" ? "tanggal" : "minggu"} dengan
              aktivitas
            </span>
          </p>
        </>
      ) : (
        <p className="exec-empty">Belum ada transaksi dalam periode ini.</p>
      )}
    </section>
  );
}
function Fleet({ r }: { r: ExecutiveReport }) {
  const [vehicle, setVehicle] = useState("");
  const [investment, setInvestment] = useState("");
  const [earned, setEarned] = useState("");
  const units = Array.from(r.fleet.entries());
  const id = r.fleet.has(Number(vehicle)) ? Number(vehicle) : units[0]?.[0];
  const monthly = r.fleet.get(id)?.monthlyProfit ?? 0;
  const result = breakEven(Math.max(0, Number(investment)), Number(earned), monthly);
  return (
    <section className="panel exec-card">
      <h2>
        <Calculator />
        Kalkulator & progres BEP armada
      </h2>
      <div className="my-4 space-y-3 rounded-xl bg-slate-50 p-3 text-xs font-semibold">
        <label className="block">
          Armada
          <select
            aria-label="Armada"
            className="field mt-1 !bg-white"
            disabled={!units.length}
            value={id ?? ""}
            onChange={(e) => {
              setVehicle(e.target.value);
              setEarned("");
              setInvestment("");
            }}
          >
            {!units.length && <option value="">Tidak ada trip bulan ini</option>}
            {units.map(([k, v]) => (
              <option value={k} key={k}>
                {v.name}
              </option>
            ))}
          </select>
        </label>
        <div className="grid grid-cols-2 gap-2">
          <label>
            Investasi unit (Rp)
            <input
              className="field mt-1 !bg-white"
              type="number"
              min={0}
              value={investment}
              placeholder="Isi investasi"
              onChange={(e) => setInvestment(e.target.value)}
            />
          </label>
          <label>
            Akumulasi profit (Rp)
            <input
              className="field mt-1 !bg-white"
              type="number"
              value={earned}
              placeholder="Isi profit"
              onChange={(e) => setEarned(e.target.value)}
            />
          </label>
        </div>
      </div>
      <div className="flex flex-wrap justify-between gap-1 text-xs font-bold">
        <b className="text-emerald-700">{pct(result.percent)} tercapai</b>
        <span>Sisa {Number(investment) > 0 ? rupiah(result.remaining) : "—"}</span>
      </div>
      <div className="my-3 h-2.5 overflow-hidden rounded-full bg-slate-100">
        <div className="h-full rounded-full bg-emerald-600" style={{ width: result.percent + "%" }} />
      </div>
      <p className="text-sm font-bold">
        {result.months === 0
          ? "Sudah BEP"
          : result.months == null
            ? Number(investment) > 0
              ? "Belum ada profit positif untuk estimasi"
              : "Isi nilai investasi untuk simulasi"
            : "Estimasi " + numberID(result.months, 2) + " bulan lagi"}
      </p>
      <p className="muted mt-1 text-xs leading-5">
        Berdasarkan profit unit {rupiah(monthly)} pada bulan terpilih. Simulasi tidak disimpan.
      </p>
    </section>
  );
}
function Insights({ r }: { r: ExecutiveReport }) {
  return (
    <div className="exec-grid">
      <section className="panel exec-card">
        <h2>
          <Building2 />
          Top 5 rumah sakit / customer
        </h2>
        {!r.customers.length && <p className="exec-empty">Belum ada order.</p>}
        <div className="mt-3 divide-y">
          {r.customers.map((c, i) => (
            <div key={i} className="flex items-center gap-3 py-2.5 text-xs">
              <b className="grid size-7 shrink-0 place-items-center rounded-lg bg-slate-100">{i + 1}</b>
              <div className="min-w-0 flex-1">
                <p className="break-words font-bold">{c.name}</p>
                <p className="mt-1 text-slate-500">
                  {c.count} trip · {numberID(c.volume, 6)} m³
                </p>
              </div>
              <b className={signed(c.profit)}>{rupiah(c.profit)}</b>
            </div>
          ))}
        </div>
      </section>
      <section className="panel exec-card">
        <h2>
          <PieChart />
          Komposisi biaya konsumtif
        </h2>
        {r.groups
          .filter((g) => g.label !== "Lainnya" || g.value > 0)
          .map((g, i) => {
            const share = r.cost ? (g.value / r.cost) * 100 : 0;
            return (
              <div key={g.label} className="mt-5 text-xs">
                <div className="flex flex-wrap justify-between gap-2">
                  <b>{g.label}</b>
                  <span>
                    {rupiah(g.value)} · {pct(share)}
                  </span>
                </div>
                <div className="mt-2 h-2.5 overflow-hidden rounded-full bg-slate-100">
                  <div
                    style={{
                      width: share + "%",
                      background: ["#2563eb", "#f59e0b", "#0d9488", "#64748b"][i],
                    }}
                    className="h-full rounded-full"
                  />
                </div>
              </div>
            );
          })}
      </section>
    </div>
  );
}
function TripDetail({ row: r, close }: { row: AuditRow; close: () => void }) {
  const t = r.trip,
    d = r.day;
  return (
    <Modal title={"Audit trip · " + t.trip_number} wide onClose={close}>
      <div className="space-y-1 text-sm">
        <b>{r.customer}</b>
        <p>
          {d.driver} · {r.vehicle} · {dateID(t.trip_date)}
        </p>
        <p>
          SJ {t.delivery_orders?.sj_number || "—"} · Invoice {r.invoice?.invoice_number || "—"}
        </p>
        <TripPhotos id={t.id} order={t.delivery_orders} />
        <DocumentLinks
          id={t.id}

          invoiceStatus={r.invoice?.payment_status}
          preview
        />
      </div>
      <Table
        head={["Kode / barang", "Qty", "Kg", "Volume m³", "Ongkir"]}
        empty={!t.trip_items.length ? "Belum ada muatan terverifikasi." : undefined}
      >
        {t.trip_items.map((l, i) => (
          <tr key={i}>
            <td className="max-w-64 whitespace-normal">
              {l.item_name_snapshot}
              <small>{l.item_code_snapshot}</small>
            </td>
            <td>{l.quantity}</td>
            <td>{numberID(l.total_weight_kg)}</td>
            <td>{numberID(l.total_volume_m3, 9)}</td>
            <td>{rupiah(l.shipping_cost)}</td>
          </tr>
        ))}
      </Table>
      <PricingSummary price={storedPricing(t)} />
      <div className="rounded-xl bg-slate-50 p-4 text-sm leading-6">
        <b>
          Prorata {d.driver} · {dateID(d.day)}
        </b>
        <p>
          BBM {rupiah(d.totals.fuel)} + tol/parkir {rupiah(d.totals.toll + d.totals.parking)} + manpower/makan{" "}
          {rupiah(d.totals.manpower + d.totals.meal)} + lainnya {rupiah(d.totals.other)}
        </p>
        <p>
          {rupiah(d.total)} ÷ {d.count} trip = <b>{rupiah(r.share)}</b> untuk trip ini.
        </p>
        <p className="text-xs text-slate-500">
          Sisa sen dibagikan menurut urutan ID trip. Pencarian tidak mengubah pembagi.
        </p>
        <p className="mt-2 font-bold">
          Omzet {rupiah(r.revenue)} − biaya {rupiah(r.share)} ={" "}
          <span className={signed(r.profit)}>{rupiah(r.profit)}</span>
        </p>
      </div>
    </Modal>
  );
}

const names = Array.from({ length: 12 }, (_, i) =>
  new Date(2026, i, 1).toLocaleString("id-ID", { month: "long" }),
);
export function ExecutiveDashboard({ email }: { email: string }) {
  const [exportError, setExportError] = useState("");
  const [month, setMonth] = useState(() => today().slice(0, 7));
  const [period, setPeriod] = useState<Period>("Bulanan");
  const [slot, setSlot] = useState(0);
  const [driver, setDriver] = useState("");
  const [query, setQuery] = useState("");
  const [detail, setDetail] = useState<number>();
  const { data, loading, error, refresh } = useResource(useCallback(() => readExecutive(month), [month]));
  const report = useMemo(
    () => (data?.month === month ? executiveReport(data.trips, data.days, month, period, slot) : null),
    [data, month, period, slot],
  );
  const filtered = filterAudit(report?.rows ?? [], driver, query);
  const drivers = new Map(report?.rows.map((r) => [r.trip.driver_id, r.day.driver]));
  const selected = filtered.find((r) => r.trip.id === detail);
  const year = Number(month.slice(0, 4));
  function reset() {
    setSlot(0);
    setDriver("");
    setQuery("");
    setDetail(undefined);
  }
  return (
    <div className="portal executive min-h-screen">
      <header className="bg-slate-900 text-white">
        <div className="mx-auto max-w-7xl px-4 py-5 lg:px-8">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <PortalBrand title="PT Asta Sinergy Indonesia" subtitle="Executive Suite" heading />
            <div className="flex flex-wrap items-center gap-4 text-xs">
              <span className="rounded-full border border-slate-600 bg-slate-800 px-3 py-2 font-semibold">
                {email}
              </span>
              <div className="no-print">
                <SignOut />
              </div>
            </div>
          </div>
          <div className="no-print mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-slate-700 pt-4">
            <div className="flex flex-wrap items-center gap-2">
              <CalendarDays size={17} className="hidden text-blue-200 sm:block" />
              <select
                aria-label="Periode"
                value={period}
                onChange={(e) => {
                  setPeriod(e.target.value as Period);
                  reset();
                }}
              >
                {["Bulanan", "Mingguan", "Harian"].map((p) => (
                  <option key={p}>{p}</option>
                ))}
              </select>
              <select
                aria-label="Bulan"
                value={month.slice(5)}
                onChange={(e) => {
                  setMonth(year + "-" + e.target.value);
                  reset();
                }}
              >
                {names.map((name, i) => (
                  <option key={name} value={String(i + 1).padStart(2, "0")}>
                    {name}
                  </option>
                ))}
              </select>
              <select
                aria-label="Tahun"
                value={year}
                onChange={(e) => {
                  setMonth(e.target.value + month.slice(4));
                  reset();
                }}
              >
                {Array.from({ length: 21 }, (_, i) => Number(today().slice(0, 4)) + 1 - i).map((y) => (
                  <option key={y}>{y}</option>
                ))}
              </select>
              {period !== "Bulanan" && (
                <select
                  aria-label="Rentang tanggal"
                  value={slot}
                  onChange={(e) => {
                    reset();
                    setSlot(Number(e.target.value));
                  }}
                >
                  {dateWindows(month, period).map((w, i) => (
                    <option value={i} key={i}>
                      {w.label}
                    </option>
                  ))}
                </select>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                className="btn btn-primary"
                disabled={!report || !filtered.length}
                onClick={async () => {
                  if (!report) return;
                  setExportError("");
                  try {
                    await exportAudit(report, { month, period, slot, driver, query });
                  } catch {
                    setExportError("Unduhan gagal. Silakan coba kembali.");
                  }
                }}
              >
                <Download size={15} />
                Export Excel (CSV)
              </button>
              <button
                className="btn bg-white text-slate-800"
                disabled={!report}
                onClick={() => window.print()}
              >
                <Printer size={15} />
                Cetak Laporan / PDF
              </button>
            </div>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-7xl space-y-5 px-4 py-6 lg:px-8">
        <Feedback error={error || exportError} />
        {loading && !report && <p role="status">Memuat laporan manajemen…</p>}
        {!report && error && <Reload busy={loading} onClick={() => refresh()} />}
        {report && (
          <>
            <Results r={report} />
            <div className="exec-grid">
              <ProfitChart key={report.range.from + period} r={report} />
              <Fleet key={month} r={report} />
            </div>
            <Insights r={report} />
            <section className="panel overflow-hidden">
              <div className="toolbar">
                <div>
                  <h2 className="flex items-center gap-2 text-base font-bold">
                    <ClipboardList size={19} className="text-blue-600" />
                    Audit trip & distribusi biaya prorata
                  </h2>
                  <p className="muted mt-1 text-xs">
                    {filtered.length} dari {report.rows.length} trip · {drivers.get(driver) || "Semua driver"}{" "}
                    {query && "· " + query}
                  </p>
                </div>
                <div className="no-print flex flex-wrap items-center gap-2">
                  <select
                    className="field !w-auto"
                    aria-label="Filter driver"
                    value={driver}
                    onChange={(e) => setDriver(e.target.value)}
                  >
                    <option value="">Semua driver</option>
                    {Array.from(drivers).map(([id, name]) => (
                      <option key={id} value={id}>
                        {name}
                      </option>
                    ))}
                  </select>
                  <div>
                    <SearchBox placeholder="Cari SJ, invoice, atau RS…" value={query} onChange={setQuery} />
                  </div>
                  <Reload busy={loading} onClick={() => refresh()} />
                </div>
              </div>
              <Table
                head={[
                  "SJ / tanggal DN",
                  "Invoice / tanggal",
                  "Customer",
                  "Driver",
                  "Muatan",
                  "Omzet",
                  "Prorata",
                  "Net profit",
                  "Aksi",
                ]}
                empty={!filtered.length ? "Tidak ada trip untuk pilihan ini." : undefined}
              >
                {filtered.map((r) => (
                  <tr key={r.trip.id}>
                    <td>
                      <b>{r.trip.delivery_orders?.sj_number || r.trip.trip_number}</b>
                      <small>{dateID(r.trip.delivery_orders?.sj_date || r.trip.trip_date)}</small>
                    </td>
                    <td>
                      {r.invoice ? (
                        <>
                          {r.invoice.invoice_number}
                          <small>{dateID(r.invoice.invoice_date)}</small>
                        </>
                      ) : (
                        <Tag tone="amber">Belum ditagih</Tag>
                      )}
                    </td>
                    <td className="max-w-48 whitespace-normal break-words">{r.customer}</td>
                    <td>
                      {r.day.driver}
                      <small>{r.vehicle}</small>
                    </td>
                    <td>
                      {numberID(r.trip.total_volume_m3, 6)} m³<small>{r.units} unit</small>
                    </td>
                    <td>{rupiah(r.revenue)}</td>
                    <td>{rupiah(r.share)}</td>
                    <td className={"font-bold " + signed(r.profit)}>{rupiah(r.profit)}</td>
                    <td>
                      <button className="btn btn-soft" onClick={() => setDetail(r.trip.id)}>
                        Detail
                        <ArrowUpRight size={14} />
                      </button>
                    </td>
                  </tr>
                ))}
              </Table>
            </section>
            {selected && <TripDetail row={selected} close={() => setDetail(undefined)} />}
          </>
        )}
      </main>
    </div>
  );
}
