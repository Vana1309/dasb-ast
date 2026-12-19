"use client";

import { useState } from "react";
import { Download, Printer } from "lucide-react";
import { readInvoiceDownload } from "@/features/documents/invoice-file";

const errors: Record<number, string> = {
  401: "Sesi berakhir. Silakan masuk kembali.",
  403: "Anda tidak memiliki akses ke invoice ini.",
  404: "Invoice belum tersedia. Muat ulang daftar trip.",
  422: "Periksa kelengkapan data invoice.",
  429: "Tunggu sebentar sebelum mengunduh kembali.",
};

export function DocumentLinks({
  id,
  invoiceStatus,
  preview = false,
}: {
  id: number;
  invoiceStatus?: string;
  preview?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (!invoiceStatus || invoiceStatus === "cancelled") return null;
  const href = "/api/documents/invoice/" + id;

  async function download() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(href, {
        cache: "no-store",
        redirect: "error",
        headers: { Accept: "application/pdf" },
      });
      const file = await readInvoiceDownload(response, id);
      if (!file) {
        setError(errors[response.status] ?? "PDF invoice belum dapat dibuat. Silakan coba kembali.");
        return;
      }
      const link = document.createElement("a");
      link.href = URL.createObjectURL(file.blob);
      link.download = file.filename;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    } catch {
      setError("Unduhan gagal. Periksa koneksi dan sesi Anda, lalu coba kembali.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <button
        className="inline-flex items-center gap-1.5 rounded-lg bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-800 hover:bg-blue-100"
        type="button"
        onClick={download}
        disabled={busy}
      >
        <Download size={14} />
        {busy ? "Menyiapkan PDF…" : "Unduh PDF invoice"}
      </button>
      {error && (
        <span role="alert" className="max-w-56 whitespace-normal text-xs text-red-700">
          {error}
        </span>
      )}
      {preview && (
        <a
          className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold"
          href={href + "?preview=1"}
          target="_blank"
          rel="noopener noreferrer"
        >
          <Printer size={14} />
          Pratinjau invoice
        </a>
      )}
    </div>
  );
}
