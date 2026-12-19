"use client";
import Link from "next/link";
import { BellRing, ArrowRight } from "lucide-react";
import { SectionHeading } from "@/components/section-heading";
import { StatCard } from "@/components/stat-card";
import { Feedback, Reload, useResource } from "@/components/operations";
import { today, rupiah } from "@/lib/operations";
import { pendingCount } from "@/features/approvals/master-requests";
import { readCosts } from "@/lib/report-client";
async function home() {
  const [summary, queue] = await Promise.all([readCosts(today().slice(0, 7)), pendingCount()]);
  if (queue.error) throw queue.error;
  return { summary, count: queue.count ?? 0 };
}
export function DashboardHome() {
  const { data, loading, error, refresh } = useResource(home, 30000);
  return (
    <>
      <SectionHeading
        title="Ringkasan Operasional"
        description={new Date().toLocaleDateString("id-ID", {
          month: "long",
          year: "numeric",
          timeZone: "Asia/Jakarta",
        })}
        action={<Reload onClick={() => refresh()} busy={loading} />}
      />
      <Feedback error={error} />
      {data ? (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard
              icon="trip"
              label="Jumlah trip"
              value={String(data.summary.count)}
              hint="Tanpa trip batal"
            />
            <StatCard
              label="Biaya operasional"
              value={rupiah(data.summary.cost)}
              hint="Biaya harian driver"
              icon="cost"
              accent="amber"
            />
            <StatCard
              label="Tagihan diterbitkan"
              value={rupiah(data.summary.billed)}
              hint="Tanggal invoice"
            />
            <StatCard
              label="Pembayaran masuk"
              value={rupiah(data.summary.paid)}
              hint="Tanggal pembayaran"
              icon="paid"
              accent="green"
            />
          </div>
          <div className="panel mt-5 divide-y text-sm font-semibold">
            {data.count > 0 && (
              <div className="flex items-center gap-3 p-5 text-amber-800">
                <BellRing size={17} />
                {data.count} pengajuan master menunggu verifikasi
              </div>
            )}
            <Link href="/trips" className="flex justify-between p-5 hover:text-blue-700">
              Lihat trip dan surat jalan
              <ArrowRight size={16} />
            </Link>
            <Link href="/costs" className="flex justify-between p-5 hover:text-blue-700">
              Buka laporan bulanan dan ekspor CSV
              <ArrowRight size={16} />
            </Link>
          </div>
        </>
      ) : (
        loading && <p className="muted text-sm">Memuat ringkasan…</p>
      )}
    </>
  );
}
