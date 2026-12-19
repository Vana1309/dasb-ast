"use client";
import { useState, useCallback } from "react";
import { PortalBrand } from "@/components/portal-brand";
import { ClipboardList, Wallet, Clock3, PackagePlus, History, RotateCw } from "lucide-react";
import { SignOut } from "@/components/app-shell";
import { Feedback, useResource } from "@/components/operations";
import { TripEntry } from "@/features/trips/trip-entry";
import { rupiah, dateID, today } from "@/lib/operations";
import { MasterProposal } from "./master-proposal";
import type { RequestKind } from "@/features/approvals/master-requests";
import { DailyCosts } from "./expenses";
import { DriverHistory } from "./driver-history";
import { loadDriver, tripCount } from "./data";
import "./driver.css";

const tabs = [
  ["trip", "Trip baru", PackagePlus],
  ["cost", "Biaya", Wallet],
  ["history", "Riwayat", History],
  ["requests", "Pengajuan", ClipboardList],
] as const;
type View = (typeof tabs)[number][0];
export function DriverPortal({ driverId, email, name }: { driverId: string; email: string; name: string }) {
  const [tab, setTab] = useState<View>("trip");
  const [proposal, setProposal] = useState<RequestKind>();
  const [draft, setDraft] = useState(0);
  const [notice, setNotice] = useState("");
  const { data, refresh, error, loading } = useResource(
    useCallback(() => loadDriver(driverId), [driverId]),
    30000,
  );
  const waiting = data
    ? [...data.requests, ...data.masterRequests].filter((r) => r.status === "pending").length
    : 0;
  const day = data?.day ?? today();
  function change(view: View) {
    setNotice("");
    setTab(view);
    if (view === "trip") window.dispatchEvent(new Event("trip-catalog-refresh"));
    void refresh(true);
    window.scrollTo({ top: 0, behavior: "instant" });
  }
  return (
    <div className="portal driver min-h-screen pb-10">
      <header className="bg-slate-900 text-white">
        <div className="mx-auto max-w-3xl px-4 pb-12 pt-4 sm:px-6">
          <div className="flex items-center justify-between gap-2">
            <PortalBrand subtitle="Portal Driver" />
            <SignOut />
          </div>
          <div className="mt-4 flex items-center justify-between gap-2 border-t border-slate-700/70 pt-4">
            <div className="min-w-0">
              <h1 className="break-words text-xl font-bold tracking-tight">{name}</h1>
              <p className="truncate text-xs text-slate-300">{email}</p>
            </div>
            <span className="shrink-0 rounded-full border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-100">
              {dateID(day)}
            </span>
          </div>
        </div>
      </header>
      <main className="mx-auto -mt-7 max-w-3xl px-3 sm:px-6">
        <section className="panel p-4 sm:p-5" aria-label="Ringkasan hari ini">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">Hari ini</h2>
            <button
              className="-my-2 inline-flex items-center gap-1.5 px-2 text-xs font-semibold text-blue-700"
              disabled={loading}
              onClick={() => refresh()}
            >
              <RotateCw size={14} className={loading ? "animate-spin" : ""} />
              Perbarui
            </button>
          </div>
          <div className="mt-3 grid grid-cols-[2fr_3fr] divide-x">
            <button className="text-left" onClick={() => change("history")}>
              <span className="block text-xs text-slate-600">Jumlah trip</span>
              <strong className="text-2xl tracking-tight">{data ? tripCount(data, day) : "—"}</strong>
            </button>
            <button className="pl-4 text-left" onClick={() => change("cost")}>
              <span className="block text-xs text-slate-600">Total biaya</span>
              <strong className="block break-words text-xl tracking-tight text-blue-700">
                {data ? rupiah(data.costs.total) : "—"}
              </strong>
            </button>
          </div>
          {!!waiting && (
            <button
              type="button"
              className="mt-3 flex w-full items-center gap-2 rounded-lg bg-amber-50 px-3 py-2 text-left text-xs font-semibold text-amber-900"
              onClick={() => change("requests")}
            >
              <Clock3 size={16} />
              {waiting} pengajuan menunggu persetujuan admin
            </button>
          )}
        </section>
        <nav
          className="panel sticky top-1 z-10 my-4 grid grid-cols-4 gap-1 p-1.5 shadow-sm"
          aria-label="Menu driver"
        >
          {tabs.map(([view, label, Icon]) => (
            <button
              type="button"
              key={view}
              aria-pressed={tab === view}
              className={
                "relative flex flex-col items-center justify-center gap-1.5 rounded-[10px] py-2.5 text-[11px] font-semibold sm:flex-row sm:text-sm " +
                (tab === view ? "bg-blue-600 text-white" : "text-slate-600 hover:bg-slate-100")
              }
              onClick={() => change(view)}
            >
              <Icon size={19} />
              {label}
            </button>
          ))}
        </nav>
        <Feedback error={error} success={notice} />
        <div hidden={tab !== "trip"}>
          <TripEntry
            key={draft}
            request={setProposal}
            done={(manual) => {
              setDraft((d) => d + 1);
              change("history");
              setNotice(
                manual
                  ? "Trip dan data SJ tersimpan. Barang manual menunggu persetujuan admin."
                  : "Trip dan data SJ berhasil disimpan.",
              );
            }}
          />
        </div>
        {tab !== "trip" && !data && loading && <p>Memuat data…</p>}
        {data && tab === "cost" && <DailyCosts id={driverId} data={data} refresh={() => refresh(true)} />}
        {data && (tab === "history" || tab === "requests") && (
          <DriverHistory
            request={setProposal}
            key={tab}
            data={data}
            manual={tab === "requests"}
            refresh={() => refresh(true)}
          />
        )}
      </main>
      {proposal && (
        <MasterProposal
          kind={proposal}
          close={() => setProposal(undefined)}
          sent={() => {
            void refresh(true);
            setNotice("Pengajuan dikirim ke admin. Lihat status di Pengajuan.");
            window.scrollTo({ top: 0, behavior: "instant" });
          }}
        />
      )}
    </div>
  );
}
