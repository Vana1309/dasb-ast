"use client";
import { useState } from "react";
import { loadMasterRequests } from "./master-requests";
import { MasterReview } from "./master-review";
import { BellRing, CheckCircle2 } from "lucide-react";
import { Feedback, Field, Modal, Reload, Table, useResource } from "@/components/operations";
import { SectionHeading } from "@/components/section-heading";
import { ItemFields } from "@/features/master-data/master-fields";
import { itemFields } from "@/features/master-data/catalog";
import { rows, rpc, textValue } from "@/lib/operations";

type Pending = {
  id: number;
  raw_item_name: string;
  quantity: number;
  suggested_item_code: string | null;
  submitted_at: string;
  driver_notes: string | null;
  trips: { trip_number: string; delivery_orders: { sj_number: string | null } | null } | null;
  customers: { customer_name: string } | null;
  profiles: { full_name: string } | null;
};
async function load() {
  const [items, masters] = await Promise.all([
    rows<Pending & { status: string }>(
      "pending_items",
      "id,raw_item_name,quantity,suggested_item_code,submitted_at,status,driver_notes,trips(trip_number,delivery_orders(sj_number)),customers(customer_name),profiles!submitted_by(full_name)",
      undefined,
      { key: "status", value: "pending" },
    ),
    loadMasterRequests(),
  ]);
  return {
    items: items.reverse(),
    city: masters.filter((r) => r.kind === "city").reverse(),
    customer: masters.filter((r) => r.kind === "customer").reverse(),
  };
}
const tabs = { items: "Barang", city: "Kota / daerah", customer: "Customer" } as const;
export function ApprovalList({
  embedded = false,
  onReviewed,
}: { embedded?: boolean; onReviewed?: () => void } = {}) {
  const { data: queue, error, loading, refresh } = useResource(load, 30000);
  const [tab, setTab] = useState<keyof typeof tabs>("items");
  const data = queue?.items;
  const total = queue ? queue.items.length + queue.city.length + queue.customer.length : 0;
  async function completed(message: string) {
    setSuccess(message);
    window.dispatchEvent(new Event("approval-change"));
    onReviewed?.();
    await refresh();
  }
  const [review, setReview] = useState<{ item: Pending; reject: boolean }>();
  const [success, setSuccess] = useState("");
  async function decide(form: FormData) {
    if (!review) return;
    const p_notes = textValue(form, "notes", review.reject) || null;
    const p_pending_item_id = review.item.id;
    if (review.reject)
      await rpc("review_pending_item", { p_pending_item_id, p_decision: "rejected", p_notes });
    else await rpc("approve_measured_item", { p_pending_item_id, p_item: itemFields(form), p_notes });
    await completed(review.reject ? "Pengajuan ditolak." : "Barang terverifikasi dan tersimpan di master.");
  }
  return (
    <>
      {embedded ? (
        <div className="mb-3 flex items-center justify-between gap-2">
          <b>Antrean Approval</b>
          <Reload busy={loading} onClick={() => refresh()} />
        </div>
      ) : (
        <SectionHeading
          title="Antrean Approval"
          description="Tinjau pengajuan driver dan lengkapi data sebelum masuk ke master."
          action={<Reload busy={loading} onClick={() => refresh()} />}
        />
      )}
      <div
        className="mb-4 flex flex-wrap gap-1 rounded-xl bg-slate-100 p-1"
        role="group"
        aria-label="Jenis pengajuan"
      >
        {(Object.keys(tabs) as (keyof typeof tabs)[]).map((key) => (
          <button
            key={key}
            type="button"
            aria-pressed={tab === key}
            className={
              "flex grow items-center justify-center gap-2 rounded-lg px-3 py-2.5 text-xs font-semibold " +
              (tab === key ? "bg-slate-900 text-white shadow-sm" : "text-slate-600 hover:bg-white")
            }
            onClick={() => {
              setTab(key);
              setSuccess("");
            }}
          >
            {tabs[key]}{" "}
            <span className="rounded-full bg-blue-100 px-2 py-0.5 text-blue-900">
              {queue?.[key].length ?? "…"}
            </span>
          </button>
        ))}
      </div>
      <Feedback error={error} success={success} />
      {data && !error && (
        <div
          className={"notice " + (total ? "bg-amber-100 text-amber-950" : "bg-emerald-50 text-emerald-800")}
        >
          {total ? (
            <>
              <BellRing size={18} />
              {total} pengajuan menunggu verifikasi.
            </>
          ) : (
            <>
              <CheckCircle2 size={18} />
              Semua pengajuan sudah ditinjau.
            </>
          )}
        </div>
      )}
      {tab !== "items" ? (
        <MasterReview key={tab} list={queue?.[tab] ?? []} done={completed} />
      ) : (
        <div className="panel overflow-hidden">
          <div className="toolbar">
            <b className="text-sm">Barang manual dari lapangan</b>
            <span className="muted text-xs">Diperbarui otomatis setiap 30 detik</span>
          </div>
          <Table
            head={["Waktu input / SJ", "Driver", "Nama barang", "Jumlah", "Customer", "Aksi"]}
            empty={!data?.length ? (loading ? "Memuat…" : "Tidak ada pengajuan.") : undefined}
          >
            {data?.map((i) => (
              <tr key={i.id}>
                <td>
                  {new Date(i.submitted_at).toLocaleString("id-ID", {
                    dateStyle: "medium",
                    timeStyle: "short",
                    timeZone: "Asia/Jakarta",
                  })}
                  <small>{i.trips?.delivery_orders?.sj_number ?? i.trips?.trip_number}</small>
                </td>
                <td>{i.profiles?.full_name || "—"}</td>
                <td className="font-semibold">
                  {i.raw_item_name}
                  <small>{i.suggested_item_code || "Tanpa kode"}</small>
                  {i.driver_notes && (
                    <small className="max-w-64 whitespace-normal break-words">{i.driver_notes}</small>
                  )}
                </td>
                <td>{i.quantity}</td>
                <td>{i.customers?.customer_name || "—"}</td>
                <td>
                  <div className="flex gap-2">
                    <button className="btn btn-primary" onClick={() => setReview({ item: i, reject: false })}>
                      Verifikasi
                    </button>
                    <button className="btn btn-soft" onClick={() => setReview({ item: i, reject: true })}>
                      Tolak
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </Table>
        </div>
      )}
      {review && (
        <Modal
          title={review.reject ? "Tolak pengajuan" : "Verifikasi dan lengkapi master barang"}
          onClose={() => setReview(undefined)}
          onSave={decide}
          danger={review.reject}
          submit={review.reject ? "Tolak pengajuan" : "Setujui dan simpan"}
        >
          <div className="rounded-xl bg-amber-50 p-3 text-xs text-amber-950">
            {review.item.raw_item_name} · {review.item.quantity} barang · {review.item.profiles?.full_name}
            {review.item.driver_notes && (
              <p className="mt-2 break-words">Catatan driver · {review.item.driver_notes}</p>
            )}
          </div>
          {!review.reject && (
            <ItemFields
              item={{
                item_name: review.item.raw_item_name,
                item_code: review.item.suggested_item_code || "MAN-" + review.item.id,
              }}
            />
          )}
          <Field label={review.reject ? "Alasan penolakan" : "Catatan (opsional)"}>
            <textarea className="field" required={review.reject} name="notes" />
          </Field>
        </Modal>
      )}
    </>
  );
}
