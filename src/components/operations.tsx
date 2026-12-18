"use client";
import { useState, useEffect, useRef, useCallback, type ReactNode, type ComponentProps } from "react";
import { AlertCircle, CheckCircle2, RefreshCw, X, Search } from "lucide-react";
import { messageOf } from "@/lib/operations";

export function useResource<T>(load: () => Promise<T>, interval?: number) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const sequence = useRef(0);
  const invalidate = useCallback(() => {
    sequence.current++;
  }, []);
  const refresh = useCallback(
    async (silent = false) => {
      const request = ++sequence.current;
      if (!silent) setLoading(true);
      try {
        const result = await load();
        if (request === sequence.current) {
          setData(result);
          setError("");
        }
      } catch (e) {
        if (request === sequence.current) setError(messageOf(e));
      } finally {
        if (request === sequence.current) setLoading(false);
      }
    },
    [load],
  );
  useEffect(() => {
    setData(undefined);
    void refresh();
    const timer = interval
      ? setInterval(() => {
          if (!document.hidden) void refresh(true);
        }, interval)
      : undefined;
    return () => {
      invalidate();
      clearInterval(timer);
    };
  }, [refresh, interval, invalidate]);
  return { data, error, loading, refresh };
}

export function Feedback({ error, success }: { error?: string; success?: string }) {
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    setHidden(false);
    const id = setTimeout(() => setHidden(true), 4800);
    return () => clearTimeout(id);
  }, [success]);
  if (error)
    return (
      <p role="alert" className="notice bg-red-50 text-red-800">
        <AlertCircle size={16} />
        {error}
      </p>
    );
  if (success && !hidden)
    return (
      <p role="status" className="notice bg-emerald-50 text-emerald-800">
        <CheckCircle2 size={16} />
        {success}
      </p>
    );
  return null;
}

export function Reload({ onClick, busy }: { onClick: () => void; busy: boolean }) {
  return (
    <button type="button" disabled={busy} onClick={onClick} className="btn btn-soft">
      <RefreshCw size={15} className={busy ? "animate-spin" : ""} />
      Muat ulang
    </button>
  );
}
export function SearchBox({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (s: string) => void;
  placeholder: string;
}) {
  return (
    <div className="relative w-full sm:max-w-xs">
      <Search size={16} className="absolute left-3 top-3 text-slate-400" />
      <input
        type="search"
        aria-label={placeholder}
        className="field !pl-9"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
      />
    </div>
  );
}
export function Table({ head, children, empty }: { head: string[]; children?: ReactNode; empty?: string }) {
  return (
    <div className="overflow-x-auto">
      <table>
        <thead>
          <tr>
            {head.map((h) => (
              <th key={h} scope="col">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {empty ? (
            <tr>
              <td colSpan={head.length} className="py-10 text-center text-slate-500 whitespace-normal">
                {empty}
              </td>
            </tr>
          ) : (
            children
          )}
        </tbody>
      </table>
    </div>
  );
}
export function Tag({
  children,
  tone = "green",
}: {
  children: ReactNode;
  tone?: "green" | "neutral" | "amber" | "blue";
}) {
  const color = {
    green: "bg-emerald-50 text-emerald-700",
    neutral: "bg-slate-100 text-slate-600",
    amber: "bg-amber-50 text-amber-800",
    blue: "bg-blue-50 text-blue-700",
  };
  return (
    <span
      className={"inline-flex items-center rounded-md px-2 py-1 text-[11px] font-semibold " + color[tone]}
    >
      {children}
    </span>
  );
}

export function Field({
  label,
  children,
  required,
}: {
  label: string;
  children: ReactNode;
  required?: boolean;
}) {
  return (
    <label className="block min-w-0 text-xs font-semibold text-slate-700">
      <span className="mb-1.5 block">
        {label}
        {required && (
          <span aria-hidden="true" className="text-red-600">
            {" "}
            *
          </span>
        )}
      </span>
      {children}
    </label>
  );
}
export function Input({ label, ...props }: ComponentProps<"input"> & { label: string }) {
  return (
    <Field label={label} required={props.required}>
      <input className="field" {...props} />
    </Field>
  );
}
export function Modal({
  title,
  onClose,
  children,
  onSave,
  submit = "Simpan",
  danger = false,
  wide = false,
  disabled = false,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  onSave?: (form: FormData) => Promise<void>;
  submit?: string;
  danger?: boolean;
  wide?: boolean;
  disabled?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onClose();
      }}
      className={
        "m-auto rounded-2xl shadow-2xl backdrop:bg-slate-950/60 " + (wide ? "max-w-4xl" : "max-w-lg")
      }
    >
      <form
        className="flex max-h-[90dvh] flex-col"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!onSave || busy || disabled) return;
          setBusy(true);
          setError("");
          try {
            await onSave(new FormData(e.currentTarget));
            onClose();
          } catch (err) {
            setError(messageOf(err));
          } finally {
            setBusy(false);
          }
        }}
      >
        <header className="flex items-center justify-between bg-slate-900 px-5 py-4 text-white">
          <h2 className="text-base font-semibold tracking-tight">{title}</h2>
          <button type="button" aria-label="Tutup" disabled={busy} onClick={onClose}>
            <X size={19} />
          </button>
        </header>
        <div className="overflow-y-auto p-4 sm:p-6">
          <fieldset disabled={busy} className="min-w-0 space-y-4 text-sm">
            {children}
          </fieldset>
        </div>
        {error && (
          <p role="alert" className="mx-5 mb-3 rounded-xl bg-red-50 p-3 text-xs text-red-800">
            {error}
          </p>
        )}
        <footer className="flex flex-wrap justify-end gap-2 border-t p-4">
          <button className="btn btn-soft" type="button" disabled={busy} onClick={onClose}>
            {onSave ? "Batal" : "Tutup"}
          </button>
          {onSave && (
            <button
              type="submit"
              className={"btn " + (danger ? "bg-red-600 text-white" : "btn-primary")}
              disabled={busy || disabled}
            >
              {busy ? "Memproses…" : submit}
            </button>
          )}
        </footer>
      </form>
    </dialog>
  );
}
