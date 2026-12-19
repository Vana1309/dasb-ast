"use client";
import { useState, useId } from "react";
import type { City, Customer } from "@/features/master-data/catalog";
export function CustomerSearch({
  customers,
  cities,
  selected,
  choose,
  request,
  label,
}: {
  customers: Customer[];
  cities: City[];
  selected?: Customer;
  choose: (customer?: Customer) => void;
  request: () => void;
  label: string;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [index, setIndex] = useState(0);
  const id = useId();
  const names = new Map(cities.map((c) => [c.id, c.city_name]));
  const terms = query.toLowerCase().trim().split(/\s+/);
  const choices = customers
    .filter(
      (c) =>
        c.is_active &&
        terms.every((t) =>
          [c.customer_name, c.customer_code, names.get(c.city_id ?? 0)].join(" ").toLowerCase().includes(t),
        ),
    )
    .slice(0, 40);
  function pick(c: Customer) {
    choose(c);
    setQuery("");
    setOpen(false);
    setIndex(0);
  }
  return (
    <div
      className="relative"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false);
      }}
    >
      <label className="mb-1.5 block text-xs font-semibold text-slate-700" htmlFor={id}>
        {label} <span className="text-red-600">*</span>
      </label>
      <input
        id={id}
        required
        className="field"
        role="combobox"
        autoComplete="off"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={id + "-options"}
        aria-activedescendant={open && choices[index] ? id + "-" + index : undefined}
        placeholder="Cari nama, kode atau kota"
        value={selected?.customer_name ?? query}
        onFocus={(e) => {
          setOpen(true);
          e.target.select();
        }}
        onClick={() => setOpen(true)}
        onChange={(e) => {
          if (selected) choose();
          setQuery(e.target.value);
          setIndex(0);
          setOpen(true);
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape" && open) {
            setOpen(false);
            e.preventDefault();
          }
          if (e.key === "Enter" && open) {
            e.preventDefault();
            if (choices[index]) pick(choices[index]);
          }
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            setOpen(true);
            const next = Math.max(0, Math.min(choices.length - 1, index + (e.key === "ArrowDown" ? 1 : -1)));
            setIndex(next);
            document.getElementById(id + "-" + next)?.scrollIntoView({ block: "nearest" });
          }
        }}
      />
      {open && (
        <div className="mt-1 rounded-xl border bg-white p-1 shadow-sm">
          <div id={id + "-options"} role="listbox" aria-label={label} className="max-h-52 overflow-auto">
            {choices.map((c, i) => (
              <button
                type="button"
                role="option"
                tabIndex={-1}
                aria-selected={index === i}
                id={id + "-" + i}
                key={c.id}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(c)}
                className={
                  "block min-h-12 w-full rounded-lg p-2 text-left text-sm " +
                  (index === i ? "bg-blue-50 text-blue-900" : "hover:bg-slate-50")
                }
              >
                <b>{c.customer_name}</b>
                <span className="block text-xs">
                  {[c.customer_code, names.get(c.city_id ?? 0)].filter(Boolean).join(" · ")}
                </span>
              </button>
            ))}
          </div>
          {!choices.length && (
            <button type="button" className="btn btn-soft w-full" onClick={request}>
              Tidak ditemukan. Ajukan customer
            </button>
          )}
        </div>
      )}
    </div>
  );
}
