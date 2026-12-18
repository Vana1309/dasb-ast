"use client";
import { useState } from "react";
import { Feedback, Field, Modal, Table, useResource } from "@/components/operations";
import { MasterFields } from "@/features/master-data/master-fields";
import { rpc, textValue } from "@/lib/operations";
import { loadCities, requestArea, requestLabel, type MasterRequest } from "./master-requests";

function ProposalFields({ row }: { row: MasterRequest }) {
  const { data, error } = useResource(loadCities);
  const base = { id: row.id, is_active: true };
  if (row.kind === "city")
    return (
      <MasterFields
        approving
        tab="cities"
        cities={[]}
        row={{ ...base, city_name: row.name, province: row.province ?? "", postal_code: row.postal_code }}
      />
    );
  return (
    <>
      <Feedback error={error} />
      {data ? (
        <MasterFields
          approving
          tab="customers"
          cities={data}
          row={{
            ...base,
            customer_name: row.name,
            city_id: row.city_id,
            customer_code: null,
            address: row.address,
            phone: row.phone,
            cost_allocation_number: null,
          }}
        />
      ) : (
        <p className="text-xs">Memuat kota…</p>
      )}
    </>
  );
}

export function MasterReview({
  list,
  done,
}: {
  list: MasterRequest[];
  done: (message: string) => Promise<void>;
}) {
  const [review, setReview] = useState<{ row: MasterRequest; reject: boolean }>();
  async function decide(form: FormData) {
    if (!review) return;
    const { row, reject } = review;
    const details: Record<string, string | null> = {};
    if (!reject) {
      const keys =
        row.kind === "city"
          ? ["city_name", "province", "postal_code"]
          : ["customer_name", "customer_code", "city_id", "address", "phone", "cost_allocation_number"];
      for (const key of keys)
        details[key] = textValue(form, key, ["customer_name", "city_name", "province"].includes(key)) || null;
    }
    await rpc("review_master_request", {
      p_request_id: row.id,
      p_decision: reject ? "rejected" : "approved",
      p_notes: textValue(form, "notes", reject) || null,
      p_details: details,
    });
    await done(
      reject
        ? "Pengajuan ditolak dan alasan dikirim ke driver."
        : requestLabel[row.kind] + " disetujui dan tersedia di master aktif.",
    );
  }
  return (
    <>
      <section className="panel overflow-hidden">
        <Table
          head={["Waktu input", "Driver", "Nama", "Wilayah / kontak", "Aksi"]}
          empty={!list.length ? "Tidak ada pengajuan yang menunggu." : undefined}
        >
          {list.map((row) => (
            <tr key={row.id}>
              <td>
                {new Date(row.submitted_at).toLocaleString("id-ID", {
                  dateStyle: "medium",
                  timeStyle: "short",
                  timeZone: "Asia/Jakarta",
                })}
              </td>
              <td>{row.profiles?.full_name || "—"}</td>
              <td className="max-w-64 whitespace-normal break-words">
                <b>{row.name}</b>
                <small>{row.driver_notes}</small>
              </td>
              <td className="max-w-64 whitespace-normal break-words">
                {requestArea(row)}
                <small>{[row.address, row.phone].filter(Boolean).join(" · ")}</small>
              </td>
              <td>
                <div className="flex gap-2">
                  <button className="btn btn-primary" onClick={() => setReview({ row, reject: false })}>
                    Verifikasi
                  </button>
                  <button className="btn btn-soft" onClick={() => setReview({ row, reject: true })}>
                    Tolak
                  </button>
                </div>
              </td>
            </tr>
          ))}
        </Table>
      </section>
      {review && (
        <Modal
          title={
            (review.reject ? "Tolak pengajuan " : "Verifikasi ") + requestLabel[review.row.kind].toLowerCase()
          }
          submit={review.reject ? "Tolak pengajuan" : "Setujui dan simpan"}
          danger={review.reject}
          onClose={() => setReview(undefined)}
          onSave={decide}
        >
          <div className="break-words rounded-xl bg-blue-50 p-3 text-xs text-blue-900">
            <b>{review.row.name}</b> · {requestArea(review.row)} · {review.row.profiles?.full_name}
            {review.row.driver_notes && <p className="mt-1">Catatan driver · {review.row.driver_notes}</p>}
          </div>
          {!review.reject && <ProposalFields row={review.row} />}
          <Field
            label={review.reject ? "Alasan penolakan" : "Catatan untuk driver (opsional)"}
            required={review.reject}
          >
            <textarea name="notes" required={review.reject} maxLength={500} className="field" rows={2} />
          </Field>
        </Modal>
      )}
    </>
  );
}
