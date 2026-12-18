"use client";
import { useState, useCallback, type FormEvent } from "react";
import { Wallet } from "lucide-react";
import { Feedback, Field, Input, useResource } from "@/components/operations";
import { messageOf, rupiah, today } from "@/lib/operations";
import { expensesFor, summaryLabels, tripCount, type DriverData } from "./data";
import { submitCosts } from "@/app/driver/actions";

export function DailyCosts({
  id,
  data,
  refresh,
}: {
  id: string;
  data: DriverData;
  refresh: () => Promise<void>;
}) {
  const [day, setDay] = useState(today);
  const saved = useResource(useCallback(() => expensesFor(id, day), [id, day]));
  const [busy, setBusy] = useState(false);
  return (
    <section className="panel space-y-4 p-4 sm:p-6">
      <h2 className="driver-heading">
        <Wallet />
        Biaya harian
      </h2>
      <p className="muted text-sm leading-5">
        Isi satu kali untuk seluruh trip hari itu. Simpan ulang untuk memperbarui total, tanpa menambah
        transaksi ganda.
      </p>
      <Input
        type="date"
        label="Tanggal biaya"
        required
        value={day}
        max={today()}
        disabled={busy}
        onChange={(e) => {
          if (e.target.value) setDay(e.target.value);
        }}
      />
      <Feedback error={saved.error} />
      {saved.loading ? (
        <p>Memuat biaya…</p>
      ) : (
        saved.data?.day === day &&
        !saved.error && (
          <CostForm
            key={day}
            record={saved.data}
            count={tripCount(data, day)}
            busy={busy}
            setBusy={setBusy}
            refresh={refresh}
          />
        )
      )}
    </section>
  );
}
function CostForm({
  record,
  count,
  busy,
  setBusy,
  refresh,
}: {
  record: DriverData["costs"];
  count: number;
  busy: boolean;
  setBusy: (busy: boolean) => void;
  refresh: () => Promise<void>;
}) {
  const [values, setValues] = useState(record.amounts.map((n) => String(n)));
  const [success, setSuccess] = useState("");
  const [error, setError] = useState("");
  const total = values.reduce((sum, v) => sum + Number(v), record.other);
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const form = new FormData(e.currentTarget);
    setBusy(true);
    setError("");
    setSuccess("");
    try {
      const result = await submitCosts(record.day, values.map(Number), String(form.get("notes") || ""));
      if (result.error) setError(result.error);
      else {
        await refresh();
        setSuccess("Biaya harian berhasil disimpan.");
      }
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={save}>
      <fieldset disabled={busy} className="min-w-0 space-y-4">
        {summaryLabels.map((label, i) => (
          <Input
            key={label}
            label={label + " (Rp)"}
            type="number"
            inputMode="decimal"
            min="0"
            step="0.01"
            required
            value={values[i]}
            onFocus={(e) => e.target.select()}
            onChange={(e) => {
              setSuccess("");
              setValues(values.map((v, j) => (i === j ? e.target.value : v)));
            }}
          />
        ))}
        <Field label="Catatan (opsional)">
          <textarea
            className="field"
            rows={2}
            name="notes"
            defaultValue={record.notes}
            onChange={() => setSuccess("")}
            placeholder="Keterangan biaya hari ini"
          />
        </Field>
        <div className="space-y-2 rounded-xl bg-blue-50 p-4 text-sm text-blue-950">
          {record.other > 0 && <p>Biaya lainnya yang sudah tercatat · {rupiah(record.other)}</p>}
          <div className="flex flex-wrap justify-between gap-2">
            <span>Total harian</span>
            <b>{rupiah(total)}</b>
          </div>
          <p className="text-xs">
            {count
              ? count + " trip · Prorata " + rupiah(total / count) + " per trip"
              : "Prorata dihitung setelah ada trip pada tanggal ini."}
          </p>
        </div>
        <Feedback error={error} success={success} />
        <button className="btn btn-primary w-full" type="submit">
          {busy ? "Menyimpan…" : "Simpan biaya harian"}
        </button>
      </fieldset>
    </form>
  );
}
