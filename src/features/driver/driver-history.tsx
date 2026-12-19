"use client";
import { requestArea, requestLabel, type RequestKind } from "@/features/approvals/master-requests";
import { cityPair, customerPair, tripRoute } from "@/features/trips/route-model";
import { PhotoInput, TripPhotos } from "@/features/trips/trip-photos";
import { NumberSummary } from "@/features/trips/shipment-numbers";

import { useState } from "react";
import { ChevronRight, ClipboardList, MapPin } from "lucide-react";
import { Feedback, Field, Input, Modal, Tag } from "@/components/operations";
import { dateID, numberID } from "@/lib/operations";
import { retryItem, finishTrip } from "@/app/driver/actions";
import type { DriverData, DriverTrip, DriverRequest } from "./data";

const tripStatus: Record<string, string> = {
  draft: "Draf",
  submitted: "Diajukan",
  approved: "Disetujui",
  on_delivery: "Dalam pengiriman",
  completed: "Selesai",
  cancelled: "Dibatalkan",
};
function RequestTag({ status }: { status: DriverRequest["status"] }) {
  if (status === "approved") return <Tag>Disetujui</Tag>;
  return (
    <Tag tone={status === "pending" ? "amber" : "neutral"}>
      {status === "pending" ? "Menunggu Approval Admin" : "Ditolak"}
    </Tag>
  );
}
function Shipment({
  trip,
  requests,
  close,
}: {
  trip: DriverTrip;
  requests: DriverRequest[];
  close: () => void;
}) {
  const sj = trip.delivery_orders;
  const waiting = requests.filter((r) => r.trip_id === trip.id && r.status === "pending");
  return (
    <Modal title="Detail trip" onClose={close}>
      <div className="rounded-xl bg-slate-50 p-4">
        <b>{customerPair(trip)}</b>
        <p className="mt-1">{cityPair(trip)}</p>
        <div className="mt-3 space-y-1 text-xs leading-5 text-slate-600">
          {sj?.sj_number && <p>Nomor SJ · {sj.sj_number}</p>}
          <p>Tanggal DN · {sj ? dateID(sj.sj_date) : "—"}</p>
          <NumberSummary order={sj} />
          <p>Trip · {trip.trip_number}</p>
          <p>
            Kendaraan · {trip.route_snapshot?.vehicle ?? trip.vehicles?.plate_number ?? "Kendaraan nonaktif"}
          </p>
        </div>
      </div>
      {[tripRoute(trip).origin, tripRoute(trip).destination].map((s, i) => (
        <p className="text-xs" key={i}>
          <b>{i ? "Penerima" : "Pengirim"}</b> ·{" "}
          {[s.name, s.address, s.phone].filter(Boolean).join(" · ") || "Tidak tercatat"}
        </p>
      ))}
      <TripPhotos id={trip.id} order={sj} />
      <h3 className="font-bold">Barang terverifikasi</h3>
      {trip.trip_items.map((item, i) => (
        <div key={i} className="flex justify-between gap-3 border-b pb-3">
          <div className="min-w-0 break-words">
            <b>{item.item_name_snapshot}</b>
            <p className="muted mt-1 text-xs">
              {item.item_code_snapshot} · {numberID(item.total_weight_kg)} kg ·{" "}
              {numberID(item.total_volume_m3, 9)} m³
            </p>
          </div>
          <strong className="shrink-0">Qty {item.quantity}</strong>
        </div>
      ))}
      {!trip.trip_items.length && <p className="muted">Belum ada barang terverifikasi.</p>}
      {waiting.length > 0 && (
        <div className="rounded-xl bg-amber-50 p-3 text-amber-900">
          <b>Menunggu Approval Admin</b>
          {waiting.map((r) => (
            <div className="mt-2 flex justify-between gap-2" key={r.id}>
              <span className="min-w-0 break-words">{r.raw_item_name}</span>
              <span className="shrink-0">Qty {r.quantity}</span>
            </div>
          ))}
        </div>
      )}
    </Modal>
  );
}
export function DriverHistory({
  request,
  data,
  manual,
  refresh,
}: {
  request: (kind: RequestKind) => void;
  data: DriverData;
  manual: boolean;
  refresh: () => Promise<void>;
}) {
  const [finishing, setFinishing] = useState<DriverTrip>();
  const [chosen, setChosen] = useState<number>();
  const [retry, setRetry] = useState<DriverRequest>();
  const [success, setSuccess] = useState("");
  const selected = data.trips.find((t) => t.id === chosen);
  const replaced = new Set(data.requests.map((r) => r.replaces_id));
  const trips = new Map(data.trips.map((t) => [t.id, t]));
  if (manual)
    return (
      <section className="space-y-3">
        <h2 className="driver-heading">
          <MapPin />
          Pengajuan kota & customer
        </h2>
        <div className="grid grid-cols-2 gap-2">
          <button className="btn btn-soft" onClick={() => request("city")}>
            Ajukan kota
          </button>
          <button className="btn btn-soft" onClick={() => request("customer")}>
            Ajukan customer
          </button>
        </div>
        {!data.masterRequests.length && (
          <p className="panel p-4 text-sm">Belum ada pengajuan kota atau customer.</p>
        )}
        {data.masterRequests.map((r) => (
          <article key={r.id} className="panel space-y-2 break-words p-4 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="muted text-xs">
                {requestLabel[r.kind]} ·{" "}
                {new Date(r.submitted_at).toLocaleDateString("id-ID", {
                  dateStyle: "medium",
                  timeZone: "Asia/Jakarta",
                })}
              </span>
              <RequestTag status={r.status} />
            </div>
            <h3 className="font-bold">{r.name}</h3>
            <p className="text-xs text-slate-600">
              {[requestArea(r), r.address, r.phone].filter(Boolean).join(" · ")}
            </p>
            {r.driver_notes && <p>Catatan Anda · {r.driver_notes}</p>}
            {r.master_request_reviews && (
              <p className="rounded-lg bg-slate-50 p-3 text-xs">
                Admin ·{" "}
                {new Date(r.master_request_reviews.reviewed_at).toLocaleDateString("id-ID", {
                  timeZone: "Asia/Jakarta",
                })}
                {r.master_request_reviews.notes && " · " + r.master_request_reviews.notes}
              </p>
            )}
          </article>
        ))}
        <h2 className="driver-heading pt-3">
          <ClipboardList />
          Pengajuan barang manual
        </h2>
        <Feedback success={success} />
        {!data.requests.length && <p className="panel p-5 text-sm">Belum ada pengajuan barang manual.</p>}
        {data.requests.map((r) => {
          const trip = r.trip_id ? trips.get(r.trip_id) : undefined;
          return (
            <article key={r.id} className="panel space-y-2 break-words p-4 text-sm">
              <RequestTag status={r.status} />
              <div className="flex justify-between gap-3">
                <h3 className="font-bold">{r.raw_item_name}</h3>
                <b className="shrink-0">Qty {r.quantity}</b>
              </div>
              <p className="muted text-xs">
                {new Date(r.submitted_at).toLocaleDateString("id-ID", {
                  dateStyle: "medium",
                  timeZone: "Asia/Jakarta",
                })}{" "}
                · {trip?.delivery_orders?.sj_number || trip?.trip_number || "Pengajuan mandiri"}
              </p>
              {r.driver_notes && <p>Catatan Anda · {r.driver_notes}</p>}
              {r.pending_item_reviews.map((n, i) =>
                n.notes ? (
                  <p className="rounded-lg bg-slate-50 p-3" key={i}>
                    Admin · {n.notes}
                  </p>
                ) : null,
              )}
              {r.status === "rejected" &&
                !replaced.has(r.id) &&
                trip &&
                ["draft", "submitted"].includes(trip.status) && (
                  <button type="button" className="btn btn-soft w-full" onClick={() => setRetry(r)}>
                    Perbaiki dan ajukan ulang
                  </button>
                )}
            </article>
          );
        })}
        {retry && (
          <Modal
            title="Perbaiki pengajuan"
            submit="Ajukan ulang"
            onClose={() => setRetry(undefined)}
            onSave={async (form) => {
              const result = await retryItem(
                retry.id,
                String(form.get("name")),
                Number(form.get("qty")),
                String(form.get("notes") || ""),
              );
              if (result.error) throw new Error(result.error);
              await refresh();
              setSuccess("Pengajuan dikirim ulang untuk SJ yang sama.");
            }}
          >
            <Input label="Nama Barang (Manual)" name="name" defaultValue={retry.raw_item_name} required />
            <Input
              label="Jumlah (Qty)"
              name="qty"
              type="number"
              inputMode="numeric"
              min={1}
              step={1}
              required
              defaultValue={retry.quantity}
            />
            <Field label="Catatan (opsional)">
              <textarea className="field" name="notes" defaultValue={retry.driver_notes ?? ""} />
            </Field>
          </Modal>
        )}
      </section>
    );
  return (
    <section className="space-y-3">
      <h2 className="driver-heading">
        <ClipboardList />
        Riwayat trip saya
      </h2>
      <Feedback success={success} />
      {finishing && (
        <Modal
          title="Selesaikan trip"
          submit="Tandai selesai"
          onClose={() => setFinishing(undefined)}
          onSave={async (form) => {
            const result = await finishTrip(finishing.id, form);
            if (result.error) throw new Error(result.error);
            await refresh();
            setSuccess("Serah terima tercatat. Trip selesai.");
          }}
        >
          <p className="text-sm">
            {finishing.delivery_orders?.sj_number || finishing.trip_number} · {customerPair(finishing)}
          </p>
          <Input name="receiver" label="Nama penerima" required maxLength={120} />
          <PhotoInput proof />
        </Modal>
      )}
      {!data.trips.length && <p className="panel p-5 text-sm">Trip pertama Anda akan muncul di sini.</p>}
      {data.trips.map((t) => (
        <article key={t.id} className="panel space-y-3 p-4 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="muted text-xs">{dateID(t.trip_date)}</span>
            <Tag tone={t.status === "completed" ? "green" : "blue"}>{tripStatus[t.status]}</Tag>
          </div>
          <div className="break-words">
            <h3 className="font-bold">{customerPair(t)}</h3>
            <p className="mt-1 flex items-center gap-1 text-xs text-slate-600">
              <MapPin size={14} />
              {cityPair(t)}
            </p>
          </div>
          <div className="flex items-center justify-between gap-3 border-t pt-2">
            <span className="min-w-0 break-words font-semibold text-slate-600">
              {t.delivery_orders?.sj_number ?? t.trip_number}
            </span>
            <button className="btn btn-soft" onClick={() => setChosen(t.id)}>
              Detail
              <ChevronRight size={16} />
            </button>
          </div>
          {t.delivery_orders &&
            ["draft", "submitted", "approved", "on_delivery"].includes(t.status) &&
            (!t.trip_items.length ||
            data.requests.some(
              (r) =>
                r.trip_id === t.id &&
                (r.status === "pending" ||
                  (t.delivery_orders?.status === "draft" && r.status === "rejected" && !replaced.has(r.id))),
            ) ? (
              <p className="text-xs text-amber-800">
                Periksa status pengajuan barang sebelum menyelesaikan trip.
              </p>
            ) : (
              <button className="btn btn-primary w-full" onClick={() => setFinishing(t)}>
                Tandai selesai
              </button>
            ))}
        </article>
      ))}
      {selected && <Shipment trip={selected} requests={data.requests} close={() => setChosen(undefined)} />}
    </section>
  );
}
