"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Check, ClipboardList, FileText, MapPin, Plus, Search, Trash2 } from "lucide-react";
import { Feedback, Field, Input, Modal, Reload, Tag, useResource } from "@/components/operations";
import { submitTrip, type DriverLine } from "@/app/driver/actions";
import { loadActiveVehicles } from "@/features/driver/data";
import { applicable, loadCatalog, type Item } from "@/features/master-data/catalog";
import { useItemPage } from "@/features/master-data/use-item-page";
import { NumberFields, readNumbers } from "./shipment-numbers";
import type { RequestKind } from "@/features/approvals/master-requests";
import { RouteFields } from "./route-fields";
import { customerStop, validRoute } from "./route-model";
import { messageOf, numberID, today } from "@/lib/operations";
import { PricingSummary } from "./pricing-summary";
import { calculateShippingLine, calculateTripPricing } from "./shipping-calculation";

type SelectedLine = { item: Item; quantity: number } | Extract<DriverLine, { manual_name: string }>;

function AddItem({ close, add }: { close: () => void; add: (line: SelectedLine) => void }) {
  const [manual, setManual] = useState(false);
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<Item>();
  const { data, loading, error } = useItemPage(search, 0, true);
  const visible = data?.rows ?? [];
  return (
    <Modal
      title="Tambah barang"
      onClose={close}
      submit="Tambahkan ke trip"
      onSave={async (form) => {
        const quantity = Number(form.get("qty"));
        if (!Number.isInteger(quantity) || quantity <= 0)
          throw new Error("Isi jumlah barang dengan bilangan bulat positif.");
        if (manual) {
          const name = String(form.get("manual") ?? "").trim();
          if (!name) throw new Error("Isi nama barang manual.");
          add({ manual_name: name, quantity, notes: String(form.get("notes") ?? "").trim() });
        } else {
          if (!selected) throw new Error("Pilih barang dari hasil pencarian.");
          add({ item: selected, quantity });
        }
      }}
    >
      <label
        className={
          "flex min-h-12 items-center gap-3 rounded-xl border p-3 text-sm font-semibold " +
          (manual ? "border-amber-300 bg-amber-50" : "border-slate-200 bg-slate-50")
        }
      >
        <input
          type="checkbox"
          className="size-5 accent-blue-600"
          checked={manual}
          onChange={(e) => setManual(e.target.checked)}
        />
        Barang tidak ada di database
      </label>
      {manual ? (
        <>
          <Input
            label="Nama Barang (Manual)"
            name="manual"
            required
            defaultValue={search}
            placeholder="Masukkan nama barang"
          />
          <Field label="Catatan (opsional)">
            <textarea rows={2} name="notes" className="field" placeholder="Contoh: kemasan dalam dus" />
          </Field>
          <p className="text-xs leading-5 text-amber-800">
            Saat trip disimpan, admin akan menerima pengajuan ini untuk memeriksa berat dan dimensi.
          </p>
        </>
      ) : (
        <>
          <div className="relative">
            <Search className="absolute left-3 top-3.5 text-slate-400" size={17} />
            <input
              type="search"
              aria-label="Cari kode atau nama barang"
              className="field !pl-10"
              placeholder="Cari kode atau nama barang"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setSelected(undefined);
              }}
            />
          </div>
          <fieldset className="min-w-0">
            <legend className="mb-2 text-xs font-semibold">
              Pilih barang <span className="text-red-600">*</span>
            </legend>
            <div className="max-h-52 space-y-1 overflow-y-auto">
              {loading && <p className="muted text-xs">Mencari barang…</p>}
              <Feedback error={error} />
              {visible.slice(0, 50).map((i) => (
                <label
                  key={i.id}
                  className={
                    "flex min-h-12 cursor-pointer items-center gap-3 rounded-lg border p-2.5 " +
                    (selected?.id === i.id ? "border-blue-500 bg-blue-50" : "border-slate-200")
                  }
                >
                  <input
                    type="radio"
                    name="chosen"
                    required
                    value={i.id}
                    checked={selected?.id === i.id}
                    onChange={() => setSelected(i)}
                    className="size-4 accent-blue-600"
                  />
                  <span className="min-w-0 break-words text-sm font-semibold">
                    {i.item_name}
                    <span className="block text-xs font-normal text-slate-500">
                      {i.item_code} · {numberID(i.weight_kg)} kg / {i.unit}
                    </span>
                  </span>
                </label>
              ))}
              {visible.length > 50 && (
                <p className="muted text-xs">Ketik kode atau nama untuk mempersempit hasil.</p>
              )}
              {!loading && !error && !visible.length && (
                <button type="button" className="btn btn-soft w-full" onClick={() => setManual(true)}>
                  Tidak ditemukan. Input manual
                </button>
              )}
            </div>
          </fieldset>
        </>
      )}
      <Input
        label="Jumlah (Qty)"
        type="number"
        name="qty"
        inputMode="numeric"
        defaultValue={1}
        min={1}
        max={2147483647}
        step={1}
        required
      />
    </Modal>
  );
}

export function TripEntry({
  done,
  request,
}: {
  done: (hasManual: boolean) => void;
  request: (kind: RequestKind) => void;
}) {
  const { data, error, loading, refresh } = useResource(loadCatalog, 30000);
  useEffect(() => {
    const reload = () => void refresh(true);
    window.addEventListener("focus", reload);
    window.addEventListener("trip-catalog-refresh", reload);
    return () => {
      window.removeEventListener("focus", reload);
      window.removeEventListener("trip-catalog-refresh", reload);
    };
  }, [refresh]);
  const {
    data: vehicles,
    error: vehicleError,
    refresh: refreshVehicles,
  } = useResource(loadActiveVehicles, 30000);
  const [vehicleId, setVehicleId] = useState<number | null>(null);
  useEffect(() => {
    const reload = () => void refreshVehicles(true);
    window.addEventListener("focus", reload);
    return () => window.removeEventListener("focus", reload);
  }, [refreshVehicles]);
  useEffect(() => {
    if (!vehicles) return;
    setVehicleId((id) => {
      if (id === null && vehicles.length === 1) return vehicles[0].id;
      // Never silently replace a driver's selection when the fleet changes.
      if (id && !vehicles.some((v) => v.id === id)) return 0;
      return id;
    });
  }, [vehicles]);
  const [day, setDay] = useState(today);
  const [route, setRoute] = useState(() => ({ origin: customerStop(), destination: customerStop() }));
  const from = route.origin.cityId,
    to = route.destination.cityId;
  const [lines, setLines] = useState<SelectedLine[]>([]);
  const [adding, setAdding] = useState(false);
  const [failure, setFailure] = useState("");
  const [saving, setSaving] = useState(false);
  if (!data)
    return (
      <div className="panel p-5">
        <Feedback error={error} />
        {loading ? "Memuat pilihan pengiriman…" : <Reload busy={loading} onClick={() => refresh()} />}
      </div>
    );
  const rate = data.shipping_rates.find(
    (r) => r.origin_city_id === from && r.destination_city_id === to && applicable(r, day),
  );
  const measured = lines.map((line) =>
    "item" in line && rate
      ? calculateShippingLine(
          {
            quantity: line.quantity,
            weightKg: line.item.weight_kg,
            lengthCm: line.item.length_cm,
            widthCm: line.item.width_cm,
            heightCm: line.item.height_cm,
          },
          rate.rate_per_kg,
        )
      : null,
  );
  const known = measured.filter((v) => v !== null);
  const estimate =
    rate && known.length ? calculateTripPricing(known, rate.rate_per_kg, rate.min_charge) : null;
  const manualCount = lines.filter((l) => "manual_name" in l).length;
  function add(line: SelectedLine) {
    const index = "item" in line ? lines.findIndex((l) => "item" in l && l.item.id === line.item.id) : -1;
    if (index === -1) setLines([...lines, line]);
    else setLines(lines.map((l, i) => (i === index ? { ...l, quantity: l.quantity + line.quantity } : l)));
    setFailure("");
  }
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (saving) return;
    const form = new FormData(e.currentTarget);
    if (vehicleError || !vehicles?.some((v) => v.id === vehicleId)) {
      setFailure("Pilih kendaraan aktif terlebih dahulu.");
      return;
    }
    if (!validRoute(route)) {
      setFailure("Lengkapi pengirim, penerima, dan kedua kota yang berbeda.");
      return;
    }
    if (!lines.length || !rate) {
      setFailure("Periksa muatan dan tarif rute sebelum menyimpan.");
      return;
    }
    setSaving(true);
    setFailure("");
    try {
      const result = await submitTrip({
        number: String(form.get("sj") ?? ""),
        numbers: readNumbers(form),
        day,
        vehicle: Number(form.get("vehicle")),
        route,
        lines: lines.map((l) => ("item" in l ? { item_id: l.item.id, quantity: l.quantity } : l)),
      });
      if (result.error) setFailure(result.error);
      else done(manualCount > 0);
    } catch (e) {
      setFailure(messageOf(e));
    } finally {
      setSaving(false);
    }
  }
  return (
    <>
      <form onSubmit={save}>
        <fieldset className="min-w-0 space-y-4" disabled={saving}>
          <div className="panel space-y-4 p-4 sm:p-6">
            <div className="flex items-center justify-between gap-2">
              <h2 className="driver-heading">
                <FileText />
                Surat jalan baru
              </h2>
              <button
                type="button"
                className="text-xs font-bold text-blue-700"
                disabled={loading}
                onClick={() => {
                  void refresh();
                  void refreshVehicles();
                }}
              >
                {loading ? "Memuat…" : "Muat ulang"}
              </button>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Input
                label="Nomor surat jalan (SJ)"
                name="sj"
                placeholder="Contoh: SJ-001"
                required
                autoComplete="off"
              />
              <Input
                label="Tanggal surat jalan (DN)"
                name="dn"
                type="date"
                value={day}
                required
                onChange={(e) => setDay(e.target.value)}
              />
            </div>
            <Field label="Kendaraan" required>
              <select
                className="field"
                name="vehicle"
                required
                disabled={!vehicles?.length || !!vehicleError}
                value={vehicleId || ""}
                onChange={(e) => setVehicleId(Number(e.target.value))}
              >
                <option value="">
                  {!vehicles && !vehicleError ? "Memuat kendaraan…" : "Pilih kendaraan"}
                </option>
                {vehicles?.map((v) => (
                  <option value={v.id} key={v.id}>
                    {[v.plate_number, v.vehicle_name, v.vehicle_type].filter(Boolean).join(" · ")}
                  </option>
                ))}
              </select>
            </Field>
            <Feedback error={vehicleError} />
            {!vehicleError && vehicles?.length === 0 && (
              <p className="text-xs text-amber-800">Minta admin menambahkan kendaraan aktif.</p>
            )}
            {!vehicleError && vehicleId === 0 && !!vehicles?.length && (
              <p className="text-xs text-amber-800">Pilih kembali kendaraan aktif untuk trip ini.</p>
            )}
          </div>
          <div className="panel space-y-4 p-4 sm:p-6">
            <h2 className="driver-heading">
              <MapPin />
              Rute pengiriman
            </h2>
            <RouteFields customers={data.customers} cities={data.cities} value={route} onChange={setRoute} />
            <div className="rounded-xl border border-dashed border-blue-200 p-3">
              <p className="text-xs text-slate-600">
                Pilihan belum tersedia? Ajukan ke admin tanpa menghapus isian trip.
              </p>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <button className="btn btn-soft" type="button" onClick={() => request("city")}>
                  Ajukan kota
                </button>
                <button className="btn btn-soft" type="button" onClick={() => request("customer")}>
                  Ajukan customer
                </button>
              </div>
            </div>
            <NumberFields customer={data.customers.find((c) => c.id === route.destination.customerId)} />
            {!!from && !!to && from !== to && day && !rate && (
              <p role="alert" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
                Tarif belum tersedia untuk rute dan tanggal ini. Hubungi admin.
              </p>
            )}
          </div>
          <div className="panel space-y-4 p-4 sm:p-6">
            <div className="flex items-center justify-between">
              <h2 className="driver-heading">
                <ClipboardList />
                Daftar barang <span className="text-red-600">*</span>
              </h2>
              <Tag tone="blue">{lines.reduce((s, l) => s + l.quantity, 0)} unit</Tag>
            </div>
            {!lines.length && (
              <p className="muted text-sm">
                Cari barang dari master atau tambahkan barang manual untuk diperiksa admin.
              </p>
            )}
            {lines.map((line, index) => {
              const item = "item" in line ? line.item : undefined;
              const price = measured[index];
              return (
                <div className="flex items-center gap-3 border-t pt-3" key={index}>
                  <div className="min-w-0 grow break-words text-sm">
                    <b>
                      {"manual_name" in line ? line.manual_name : (item?.item_name ?? "Barang tidak aktif")}
                    </b>
                    <div className="mt-1 text-xs text-slate-500">
                      {item ? item.item_code : "Manual · Perlu persetujuan"} · Qty {line.quantity}
                    </div>
                    {price && (
                      <p className="mt-1 text-xs text-slate-500">
                        Kotor {numberID(price.totalWeightKg)} kg · Berat volume{" "}
                        {numberID(price.volumetricWeightKg, 6)} kg · {numberID(price.totalVolumeM3, 9)} m³
                      </p>
                    )}
                  </div>
                  <button
                    aria-label={"Hapus barang " + (index + 1)}
                    type="button"
                    className="icon-button text-red-600"
                    onClick={() => setLines(lines.filter((_, i) => index !== i))}
                  >
                    <Trash2 size={18} />
                  </button>
                </div>
              );
            })}
            <button
              className="btn w-full border border-dashed border-blue-400 bg-blue-50 text-blue-800"
              type="button"
              onClick={() => setAdding(true)}
            >
              <Plus size={18} />
              Tambah barang
            </button>
            {estimate && <PricingSummary price={estimate} estimate />}
            {manualCount > 0 && (
              <p className="text-xs leading-5 text-amber-800">
                {manualCount} pengajuan manual belum masuk estimasi. Admin akan memverifikasi barang sebelum
                menerbitkan SJ.
              </p>
            )}
          </div>
          <Feedback error={failure || error} />
          <button
            className="btn btn-primary w-full"
            type="submit"
            disabled={saving || !lines.length || !vehicles?.length || !!vehicleError}
          >
            <Check size={18} />
            {saving ? "Menyimpan…" : "Simpan trip & surat jalan"}
          </button>
        </fieldset>
      </form>
      {adding && <AddItem close={() => setAdding(false)} add={add} />}
    </>
  );
}
