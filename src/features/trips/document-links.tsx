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
  504: "Pembuatan PDF melebihi batas waktu. Silakan coba kembali.",
};

async function failureMessage(response: Response) {
  let message = errors[response.status] ?? "PDF invoice tidak tersedia. Silakan coba kembali.";
  if (response.status === 200) message = "Respons bukan PDF lengkap. Muat ulang halaman dan coba kembali.";
  if (response.status === 503 && response.headers.get("content-type")?.startsWith("application/json")) {
    const body = await response.json().catch(() => null);
    if (body?.error === "DATA_UNAVAILABLE") message = "Data invoice belum dapat dimuat. Coba lagi.";
    if (body?.error === "SESSION_UNAVAILABLE") message = "Sesi belum dapat diperiksa. Coba lagi.";
  }
  const ref = response.headers.get("x-invoice-request-id");
  return response.status >= 500 && ref && /^[a-f0-9-]{36}$/.test(ref)
    ? message + " Kode bantuan " + ref.slice(0, 8)
    : message;
}

export function DocumentLinks({
  id,
  invoiceStatus,
  preview = false,
}: {
  id: number;
  invoiceStatus?: string;
  preview?: boolean;
}) {
  const [busy, setBusy] = useState<"download" | "preview" | null>(null);
  const [error, setError] = useState("");
  if (!invoiceStatus || invoiceStatus === "cancelled") return null;
  const href = "/api/documents/invoice/" + id;

  async function openPdf(mode: "download" | "preview") {
    if (busy) return;
    // Reserve the tab during the click. Only navigate after verifying the PDF.
    const tab = mode === "preview" ? window.open("about:blank", "_blank") : null;
    if (mode === "preview" && !tab) {
      setError("Izinkan tab baru untuk melihat pratinjau atau gunakan Unduh PDF invoice.");
      return;
    }
    if (tab) {
      tab.opener = null;
      tab.document.title = "Pratinjau invoice";
      tab.document.body.textContent = "Menyiapkan PDF invoice…";
    }
    setBusy(mode);
    setError("");
    try {
      const response = await fetch(tab ? href + "?preview=1" : href, {
        credentials: "same-origin",
        cache: "no-store",
        redirect: "error",
        headers: { Accept: "application/pdf" },
      });
      const file = await readInvoiceDownload(response, id);
      if (!file) {
        tab?.close();
        setError(await failureMessage(response));
        return;
      }
      if (tab?.closed) return;
      const url = URL.createObjectURL(file.blob);
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      if (tab) {
        tab.location.replace(url);
        return;
      }
      const link = document.createElement("a");
      link.href = url;
      link.download = file.filename;
      link.click();
    } catch {
      tab?.close();
      setError("PDF tidak dapat dimuat. Periksa koneksi dan sesi Anda, lalu coba kembali.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <button
        className="inline-flex items-center gap-1.5 rounded-lg bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-800 hover:bg-blue-100"
        type="button"
        onClick={() => openPdf("download")}
        disabled={!!busy}
      >
        <Download size={14} />
        {busy === "download" ? "Menyiapkan PDF…" : "Unduh PDF invoice"}
      </button>
      {error && (
        <span role="alert" className="max-w-56 whitespace-normal text-xs text-red-700">
          {error}
        </span>
      )}
      {preview && (
        <button
          className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold"
          type="button"
          disabled={!!busy}
          onClick={() => openPdf("preview")}
        >
          <Printer size={14} />
          {busy === "preview" ? "Menyiapkan pratinjau…" : "Pratinjau invoice"}
        </button>
      )}
    </div>
  );
}
