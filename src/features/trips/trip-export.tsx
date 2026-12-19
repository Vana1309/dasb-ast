"use client";
import { useState } from "react";
import { Download } from "lucide-react";
import { Field, Input, Modal } from "@/components/operations";
import type { Customer } from "@/features/master-data/catalog";
import { today } from "@/lib/operations";
export function TripExport({ customers }: { customers: Customer[] }) {
  const [open, setOpen] = useState(false);
  const [range, setRange] = useState(false);
  const now = today();
  return (
    <>
      <button className="btn btn-primary" onClick={() => setOpen(true)}>
        <Download size={16} />
        Unduh laporan
      </button>
      {open && (
        <Modal
          title="Laporan Trip, SJ & Invoice"
          submit="Unduh laporan"
          onClose={() => setOpen(false)}
          onSave={async (form) => {
            const query = new URLSearchParams();
            form.forEach((v, k) => query.set(k, String(v)));
            const res = await fetch("/api/reports/trips?" + query, { cache: "no-store" });
            if (!res.ok || res.redirected)
              throw new Error(
                res.status === 400
                  ? "Periksa tanggal awal dan akhir."
                  : "Laporan belum tersedia. Coba lagi atau persempit periode.",
              );
            const a = document.createElement("a");
            a.href = URL.createObjectURL(await res.blob());
            a.download =
              "Trip-SJ-Invoice-" +
              (query.get("month") || query.get("from") + "_" + query.get("until")) +
              "." +
              query.get("format");
            a.click();
            setTimeout(() => URL.revokeObjectURL(a.href), 30000);
          }}
        >
          <Field label="Periode tanggal trip">
            <select
              className="field"
              value={range ? "range" : "month"}
              onChange={(e) => setRange(e.target.value === "range")}
            >
              <option value="month">Bulanan</option>
              <option value="range">Harian / rentang tanggal</option>
            </select>
          </Field>
          {range ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <Input required type="date" label="Dari" name="from" defaultValue={now} />
              <Input required type="date" label="Sampai" name="until" defaultValue={now} />
            </div>
          ) : (
            <Input required type="month" label="Bulan" name="month" defaultValue={now.slice(0, 7)} />
          )}
          <Field label="Customer asal atau tujuan">
            <select className="field" name="customer">
              <option value="">Semua customer</option>
              {[...customers]
                .sort((a, b) => a.customer_name.localeCompare(b.customer_name, "id"))
                .map((c) => (
                  <option value={c.id} key={c.id}>
                    {c.customer_name} {c.customer_code}
                  </option>
                ))}
            </select>
          </Field>
          <Field label="Format">
            <select name="format" className="field">
              <option value="xlsx">Excel (.xlsx) dengan total</option>
              <option value="csv">CSV (.csv)</option>
            </select>
          </Field>
          <p className="muted text-xs">
            Laporan mencantumkan ketersediaan foto. Buka Detail trip untuk melihat foto.
          </p>
        </Modal>
      )}
    </>
  );
}
