"use client";
import { Field } from "@/components/operations";
import { useRef, useState } from "react";
export type ProofInfo = {
  received_by?: string | null;
  received_at?: string | null;
  sj_photo_path?: string | null;
  handover_photo_path?: string | null;
  has_sj_photo?: boolean;
  has_proof?: boolean;
};
export function PhotoInput({ proof = false }: { proof?: boolean }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [warning, setWarning] = useState("");
  return (
    <div>
      <Field
        label={proof ? "Foto bukti serah terima" : "Foto surat jalan dari klien (opsional)"}
        required={proof}
      >
        <input
          className="field file:mr-3 file:rounded-md file:border-0 file:bg-blue-50 file:px-3 file:py-2 file:text-blue-800"
          ref={fileRef}
          name="photo"
          type="file"
          accept="image/jpeg,image/png,image/webp"
          required={proof}
          onChange={(e) => {
            const file = e.currentTarget.files?.[0];
            const error =
              file &&
              (!["image/jpeg", "image/png", "image/webp"].includes(file.type) ||
                !file.size ||
                file.size > 3145728)
                ? "Pilih foto JPG, PNG atau WebP hingga 3 MB."
                : "";
            e.currentTarget.setCustomValidity(error);
            setWarning(error);
          }}
        />
      </Field>
      <p className="mt-1 text-xs text-slate-500">
        JPG, PNG atau WebP hingga 3 MB. Pilih file dari galeri atau gunakan kamera.
      </p>
      <button
        type="button"
        className="btn btn-soft mt-2 w-full sm:hidden"
        onClick={() => {
          const field = fileRef.current;
          if (!field) return;
          field.setAttribute("capture", "environment");
          field.click();
          field.removeAttribute("capture");
        }}
      >
        Buka kamera
      </button>
      {warning && (
        <p role="alert" className="text-xs text-red-700">
          {warning}
        </p>
      )}
    </div>
  );
}
export function TripPhotos({ id, order }: { id: number; order?: ProofInfo | null }) {
  if (!order) return null;
  const photos = [
    ["sj", "Foto surat jalan", order.has_sj_photo || order.sj_photo_path],
    ["handover", "Bukti serah terima", order.has_proof || order.handover_photo_path],
  ] as const;
  return (
    <section className="space-y-2 text-sm">
      {order.received_by && (
        <p className="break-words">
          Diterima oleh <b>{order.received_by}</b>
          {order.received_at &&
            " · " +
              new Date(order.received_at).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" }) +
              " WIB"}
        </p>
      )}
      <div className="grid grid-cols-2 gap-3 print:hidden">
        {photos.map(([kind, label, exists]) => {
          const src = "/api/photos/" + id + "/" + kind;
          return exists ? (
            <a
              className="rounded-xl border p-2 text-xs font-bold text-blue-800"
              key={kind}
              href={src}
              target="_blank"
              rel="noopener noreferrer"
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- Keep private session-bound photos out of the optimizer cache. */}
              <img
                src={src}
                className="mb-2 h-32 w-full rounded-lg bg-slate-100 object-contain"
                alt={label}
                referrerPolicy="no-referrer"
              />
              {label} ↗
            </a>
          ) : (
            <p key={kind} className="text-xs text-slate-500">
              {label} belum tersedia.
            </p>
          );
        })}
      </div>
    </section>
  );
}
