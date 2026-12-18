"use client";
import { useState, useCallback } from "react";
import { Download } from "lucide-react";
import { Feedback, Modal, Table, useResource, Reload } from "@/components/operations";
import { SectionHeading } from "@/components/section-heading";
import { StatCard } from "@/components/stat-card";
import { dateID, rupiah, today } from "@/lib/operations";
import { loadReport, reportCsv, type Day, type Report } from "./summary";

function exportReport(data: Report) {
  const url = URL.createObjectURL(new Blob([reportCsv(data)], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "Rekap-Asta-" + data.month + ".csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function CostsPage() {
  const [month, setMonth] = useState(() => today().slice(0, 7));
  const { data, error, loading, refresh } = useResource(useCallback(() => loadReport(month), [month]));
  const [detail, setDetail] = useState<Day>();
  return (
    <>
      <SectionHeading
        title="Rekap Biaya & Laporan"
        description="Biaya per driver dan hari, penagihan, serta pembayaran masuk."
        action={<Reload busy={loading} onClick={() => refresh()} />}
      />
      <div className="panel toolbar mb-4">
        <label className="flex items-center gap-3 text-xs font-semibold">
          Periode
          <input
            type="month"
            className="field"
            value={month}
            onChange={(e) => {
              if (e.target.value) setMonth(e.target.value);
            }}
          />
        </label>
        <button
          disabled={!data || data.month !== month || loading}
          onClick={() => data && exportReport(data)}
          className="btn btn-primary"
        >
          <Download size={16} />
          Ekspor CSV
        </button>
      </div>
      <Feedback error={error} />
      {data && data.month === month ? (
        <div className="space-y-5">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard
              label="Biaya operasional"
              value={rupiah(data.cost)}
              hint="Tanggal biaya"
              icon="cost"
              accent="amber"
            />
            <StatCard icon="trip" label="Jumlah trip" value={String(data.count)} hint="Tanpa trip batal" />
            <StatCard label="Nilai invoice" value={rupiah(data.billed)} hint="Tanggal invoice" />
            <StatCard
              label="Pembayaran masuk"
              value={rupiah(data.paid)}
              hint="Tanggal pembayaran"
              icon="paid"
              accent="green"
            />
          </div>
          <div className="panel overflow-hidden">
            <div className="toolbar">
              <b className="text-sm">Biaya harian dan prorata</b>
              <span className="muted text-xs">Total harian ÷ jumlah trip driver pada tanggal yang sama</span>
            </div>
            <Table
              head={[
                "Tanggal",
                "Driver",
                "BBM",
                "Tol & parkir",
                "Tenaga & makan",
                "Lainnya",
                "Total",
                "Trip",
                "Prorata / trip",
              ]}
              empty={data.days.length ? undefined : "Belum ada biaya atau trip pada bulan ini."}
            >
              {data.days.map((d) => (
                <tr key={d.day + d.driverId}>
                  <td>{dateID(d.day)}</td>
                  <td>{d.driver}</td>
                  <td>{rupiah(d.totals.fuel)}</td>
                  <td>{rupiah(d.totals.toll + d.totals.parking)}</td>
                  <td>{rupiah(d.totals.manpower + d.totals.meal)}</td>
                  <td>{rupiah(d.totals.other)}</td>
                  <td className="font-bold">{rupiah(d.total)}</td>
                  <td>{d.count}</td>
                  <td className="bg-amber-50">
                    {d.count ? (
                      <button className="font-bold text-amber-900 underline" onClick={() => setDetail(d)}>
                        {rupiah(d.perTrip)}
                      </button>
                    ) : (
                      "Belum ada trip"
                    )}
                  </td>
                </tr>
              ))}
            </Table>
          </div>
          <div className="panel overflow-hidden">
            <div className="toolbar">
              <b className="text-sm">Pengiriman berdasarkan tanggal DN</b>
            </div>
            <Table
              head={["No. trip", "No. SJ", "Tanggal DN", "No. invoice", "Tanggal invoice"]}
              empty={data.deliveries.length ? undefined : "Tidak ada pengiriman pada bulan ini."}
            >
              {data.deliveries.map((o) => (
                <tr key={o.sj_number}>
                  <td>{o.trips.trip_number}</td>
                  <td>{o.sj_number}</td>
                  <td>{dateID(o.sj_date)}</td>
                  <td>{o.trips.invoices?.invoice_number ?? "Belum terbit"}</td>
                  <td>{o.trips.invoices ? dateID(o.trips.invoices.invoice_date) : "—"}</td>
                </tr>
              ))}
            </Table>
          </div>
          <div className="panel overflow-hidden">
            <div className="toolbar">
              <b className="text-sm">Invoice yang diterbitkan</b>
            </div>
            <Table
              head={["Trip", "No. SJ", "Tanggal DN", "No. invoice", "Tanggal invoice", "Tagihan"]}
              empty={!data.invoices.length ? "Belum ada invoice pada bulan ini." : undefined}
            >
              {data.invoices.map((i) => (
                <tr key={i.invoice_number}>
                  <td>{i.trips.trip_number}</td>
                  <td>{i.trips.delivery_orders?.sj_number ?? "—"}</td>
                  <td>{i.trips.delivery_orders ? dateID(i.trips.delivery_orders.sj_date) : "—"}</td>
                  <td>{i.invoice_number}</td>
                  <td>{dateID(i.invoice_date)}</td>
                  <td>{rupiah(i.total_amount)}</td>
                </tr>
              ))}
            </Table>
          </div>
        </div>
      ) : (
        loading && <p className="muted text-sm">Memuat rekap…</p>
      )}
      {detail && (
        <Modal title={detail.driver + " · " + dateID(detail.day)} onClose={() => setDetail(undefined)}>
          <Table head={["Trip", "Ongkir", "Alokasi biaya"]}>
            {detail.allocations.map((t) => (
              <tr key={t.id}>
                <td>{t.trip_number}</td>
                <td>{rupiah(t.shipping_cost)}</td>
                <td>{rupiah(t.share)}</td>
              </tr>
            ))}
          </Table>
          <p className="text-xs">
            Total biaya {rupiah(detail.total)}. Selisih pembulatan dibagikan berurutan mulai dari trip
            pertama.
          </p>
        </Modal>
      )}
    </>
  );
}
