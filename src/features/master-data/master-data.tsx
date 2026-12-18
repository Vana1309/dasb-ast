"use client";

import { ApprovalList } from "@/features/approvals/approval-list";
import { routeMinimumKg } from "@/features/trips/shipping-calculation";
import { useState } from "react";
import { Package, Building2, MapPin, Route, Truck, Plus, Pencil, Trash2, ArrowRight } from "lucide-react";
import { SectionHeading } from "@/components/section-heading";
import { useResource, Table, Modal, Tag, Feedback, SearchBox, Reload } from "@/components/operations";
import { createClient } from "@/lib/supabase/client";
import { dateID, numberID, rupiah, today } from "@/lib/operations";
import {
  cityLabel,
  loadMasterData,
  masterPayload,
  itemReady,
  type RecordRow,
  type Tab,
  type Vehicle,
} from "./catalog";
import { MasterFields } from "./master-fields";
import { PAGE_SIZE, useItemPage } from "./use-item-page";

const tabs = [
  {
    id: "items",
    title: "Barang",
    name: "master barang",
    icon: Package,
    head: ["Kode", "Nama barang", "Kotor / bersih (kg)", "Dimensi (cm)", "Volume m³", "Berat volume (kg)"],
  },
  {
    id: "customers",
    title: "Rumah Sakit / Customer",
    name: "customer",
    icon: Building2,
    head: ["Kode RS", "Nama customer", "Kota", "Alamat", "Telepon", "Cost Allocation Number"],
  },
  {
    id: "cities",
    title: "Kota",
    name: "kota",
    icon: MapPin,
    head: ["Kota / kabupaten", "Provinsi", "Kode pos"],
  },
  {
    id: "shipping_rates",
    title: "Tarif Rute",
    name: "tarif rute",
    icon: Route,
    head: ["Asal → Tujuan", "Tarif/kg", "Minimum", "Mulai berlaku", "Berlaku sampai"],
  },
  {
    id: "vehicles",
    title: "Kendaraan",
    name: "kendaraan",
    icon: Truck,
    head: ["Pelat nomor", "Nama kendaraan", "Jenis", "Kapasitas (kg)"],
  },
] as const;

function status(row: RecordRow) {
  if (!row.is_active) return <Tag tone="neutral">Nonaktif</Tag>;
  if ("item_code" in row && !itemReady(row)) return <Tag tone="amber">Belum lengkap</Tag>;
  if ("effective_date" in row) {
    if (row.effective_date > today()) return <Tag tone="blue">Terjadwal</Tag>;
    if (row.expired_date && row.expired_date < today()) return <Tag tone="neutral">Berakhir</Tag>;
  }
  return <Tag>Aktif</Tag>;
}
export function MasterData() {
  const catalog = useResource(loadMasterData);
  const { data } = catalog;
  const [approvals, setApprovals] = useState(false);
  const [tab, setTab] = useState<Tab>("items");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const isItems = tab === "items";
  const items = useItemPage(isItems ? query : "", isItems ? page : 0);
  const error = (isItems && items.error) || catalog.error;
  const loading = catalog.loading || (isItems && items.loading);
  const refresh = () => (isItems ? items.refresh() : catalog.refresh());
  const [success, setSuccess] = useState("");
  const [editor, setEditor] = useState<{ row?: RecordRow; remove?: boolean }>();
  const [toggle, setToggle] = useState<Vehicle>();
  const current = tabs.find((t) => t.id === tab)!;
  const cities = new Map(data?.cities.map((c) => [c.id, cityLabel(c)]));
  const city = (id: number | null) => (id ? (cities.get(id) ?? "—") : "—");
  function title(r: RecordRow) {
    if ("plate_number" in r) return r.plate_number;
    if ("item_name" in r) return r.item_name;
    if ("customer_name" in r) return r.customer_name;
    if ("city_name" in r) return cityLabel(r);
    return city(r.origin_city_id) + " → " + city(r.destination_city_id);
  }
  function cells(r: RecordRow) {
    if ("plate_number" in r)
      return (
        <>
          <td>
            <span className="code">{r.plate_number}</span>
          </td>
          <td className="font-semibold">{r.vehicle_name || "—"}</td>
          <td>{r.vehicle_type || "—"}</td>
          <td>{r.capacity_weight_kg == null ? "—" : numberID(r.capacity_weight_kg)}</td>
        </>
      );
    if ("item_code" in r)
      return (
        <>
          <td>
            <span className="code">{r.item_code}</span>
          </td>
          <td className="font-semibold">
            {r.item_name}
            <small>{r.unit}</small>
          </td>
          <td>
            {numberID(r.weight_kg)} / {r.net_weight_kg == null ? "—" : numberID(r.net_weight_kg)}
            {r.net_weight_kg != null && r.net_weight_kg > r.weight_kg && (
              <small className="text-amber-700">Periksa berat bersih</small>
            )}
          </td>
          <td>{[r.length_cm, r.width_cm, r.height_cm].map((n) => numberID(n)).join(" × ")}</td>
          <td>{numberID(r.volume_m3, 9)}</td>
          <td>{numberID(r.volumetric_weight_kg, 6)}</td>
        </>
      );
    if ("customer_name" in r)
      return (
        <>
          <td>{r.customer_code || "—"}</td>
          <td className="font-semibold">{r.customer_name}</td>
          <td>{city(r.city_id)}</td>
          <td className="max-w-xs whitespace-normal">{r.address || "—"}</td>
          <td>{r.phone || "—"}</td>
          <td>{r.cost_allocation_number || "—"}</td>
        </>
      );
    if ("city_name" in r)
      return (
        <>
          <td className="font-semibold">{r.city_name}</td>
          <td>{r.province}</td>
          <td>{r.postal_code || "—"}</td>
        </>
      );
    return (
      <>
        <td>
          <div className="font-semibold">{city(r.origin_city_id)}</div>
          <small>
            <ArrowRight size={12} className="inline" /> {city(r.destination_city_id)}
          </small>
        </td>
        <td className="font-bold text-blue-700">{rupiah(r.rate_per_kg)}</td>
        <td>
          {rupiah(r.min_charge ?? 0)}
          <small>
            {r.rate_per_kg <= 0 && r.min_charge > 0
              ? "Tanpa batas kg"
              : numberID(routeMinimumKg(r.rate_per_kg, r.min_charge), 6) + " kg minimum"}
          </small>
        </td>
        <td>{dateID(r.effective_date)}</td>
        <td>{r.expired_date ? dateID(r.expired_date) : "Tanpa batas"}</td>
      </>
    );
  }
  const list: RecordRow[] = tab === "items" ? (items.data?.rows ?? []) : (data?.[tab] ?? []);
  const term = query.toLowerCase().trim();
  const filtered = isItems
    ? list
    : list.filter((r) => {
        if ("plate_number" in r)
          return (
            r.plate_number.toLowerCase().replace(/\s+/g, "").includes(term.replace(/\s+/g, "")) ||
            [r.vehicle_name, r.vehicle_type].join(" ").toLowerCase().includes(term)
          );
        return [title(r), ...Object.values(r), "city_id" in r ? city(r.city_id) : ""]
          .join(" ")
          .toLowerCase()
          .includes(term);
      });
  const total = isItems ? (items.data?.count ?? 0) : filtered.length;
  const last = Math.max(0, Math.ceil(total / PAGE_SIZE) - 1);
  const index = Math.min(page, last);
  const visible = isItems ? filtered : filtered.slice(index * PAGE_SIZE, (index + 1) * PAGE_SIZE);
  const noCities = tab === "shipping_rates" && (data?.cities.filter((c) => c.is_active).length ?? 0) < 2;
  function switchTo(id: Tab) {
    setApprovals(false);
    setTab(id);
    setPage(0);
    setQuery("");
    setSuccess("");
  }
  async function changeStatus() {
    if (!toggle) return;
    const { error } = await createClient()
      .from("vehicles")
      .update({ is_active: !toggle.is_active })
      .eq("id", toggle.id)
      .eq("is_active", toggle.is_active)
      .select("id")
      .single();
    if (error) throw error;
    setSuccess(toggle.plate_number + (toggle.is_active ? " dinonaktifkan." : " diaktifkan."));
    await catalog.refresh();
  }
  async function save(form: FormData) {
    if (!editor || !data) return;
    const table = createClient().from(tab);
    const { row, remove } = editor;
    if (remove && tab === "vehicles") throw new Error("Gunakan tombol Nonaktifkan untuk kendaraan.");
    const payload: Record<string, unknown> | null = remove ? null : masterPayload(tab, form, data, row?.id);
    const action =
      remove && row
        ? table.delete().eq("id", row.id)
        : row
          ? table.update(payload!).eq("id", row.id)
          : table.insert(payload!);
    const { error } = await action.select("id").single();
    if (error?.code === "23505" && tab === "vehicles") throw new Error("Pelat nomor sudah terdaftar.");
    if (error) throw error;
    if (!row) {
      setQuery("");
      setPage(0);
    } else if (isItems && remove && page && visible.length === 1) {
      setPage(page - 1);
    }
    setSuccess(
      "Data " + current.name + " berhasil " + (remove ? "dihapus." : row ? "diperbarui." : "ditambahkan."),
    );
    await refresh();
  }
  return (
    <>
      <SectionHeading
        title="Manajemen Master Data"
        description="Kelola barang, tujuan pengiriman, kota, tarif rute, dan kendaraan."
        action={<Reload busy={loading} onClick={() => refresh()} />}
      />
      <div className="panel mb-5 p-2.5">
        <div
          className="flex flex-wrap gap-1 rounded-xl bg-slate-100 p-1"
          role="group"
          aria-label="Jenis master data"
        >
          {tabs.map(({ id, title, icon: Icon }) => (
            <button
              type="button"
              key={id}
              aria-pressed={!approvals && tab === id}
              onClick={() => switchTo(id)}
              className={
                "flex grow items-center justify-center gap-2 rounded-lg px-3 py-2.5 text-xs font-semibold " +
                (!approvals && tab === id
                  ? "bg-slate-900 text-white shadow-sm"
                  : "text-slate-600 hover:bg-white")
              }
            >
              <Icon size={16} />
              {title}
              <span className="opacity-75">
                {(id === "items" ? items.data?.count : data?.[id].length) ?? "…"}
              </span>
            </button>
          ))}
          <button
            type="button"
            aria-pressed={approvals}
            onClick={() => setApprovals(true)}
            className={
              "grow rounded-lg px-3 py-2.5 text-xs font-semibold " +
              (approvals ? "bg-slate-900 text-white" : "text-blue-700 hover:bg-white")
            }
          >
            Antrean Approval
          </button>
        </div>
      </div>
      {approvals ? (
        <ApprovalList
          embedded
          onReviewed={() => {
            void catalog.refresh(true);
            void items.refresh();
          }}
        />
      ) : (
        <>
          <Feedback error={error} success={success} />
          {noCities && data && (
            <div className="notice bg-amber-50 text-amber-900">
              Tambahkan minimal dua kota aktif untuk membuat rute.{" "}
              <button className="font-bold underline" onClick={() => switchTo("cities")}>
                Kelola kota
              </button>
            </div>
          )}
          <section className="panel overflow-hidden">
            <div className="toolbar">
              <div>
                <h2 className="font-bold text-sm">Daftar {current.name}</h2>
                <p className="muted text-xs">{numberID(total)} data</p>
              </div>
              <SearchBox
                value={query}
                onChange={(s) => {
                  setPage(0);
                  setQuery(s);
                }}
                placeholder={
                  tab === "items"
                    ? "Cari kode atau nama barang…"
                    : tab === "vehicles"
                      ? "Cari pelat, nama, atau jenis…"
                      : tab === "shipping_rates"
                        ? "Cari asal atau tujuan…"
                        : "Cari " + current.name + "…"
                }
              />
              <button
                className="btn btn-primary"
                disabled={!data || noCities}
                onClick={() => {
                  setSuccess("");
                  setEditor({});
                }}
              >
                <Plus size={16} />
                Tambah {current.name}
              </button>
            </div>
            <Table
              head={[...current.head, "Status", "Aksi"]}
              empty={
                !filtered.length
                  ? loading
                    ? "Memuat data…"
                    : query
                      ? "Pencarian tidak menemukan data."
                      : "Belum ada data " + current.name + "."
                  : undefined
              }
            >
              {visible.map((r) => (
                <tr key={r.id}>
                  {cells(r)}
                  <td>{status(r)}</td>
                  <td>
                    <div className="flex gap-1">
                      <button
                        className="icon-button text-blue-700"
                        title="Ubah"
                        aria-label={"Ubah " + title(r)}
                        onClick={() => {
                          setSuccess("");
                          setEditor({ row: r });
                        }}
                      >
                        <Pencil size={15} />
                      </button>
                      {"plate_number" in r ? (
                        <button
                          className="btn btn-soft text-xs"
                          aria-label={(r.is_active ? "Nonaktifkan " : "Aktifkan ") + r.plate_number}
                          onClick={() => {
                            setSuccess("");
                            setToggle(r);
                          }}
                        >
                          {r.is_active ? "Nonaktifkan" : "Aktifkan"}
                        </button>
                      ) : (
                        <button
                          className="icon-button text-red-600"
                          title="Hapus"
                          aria-label={"Hapus " + title(r)}
                          onClick={() => {
                            setSuccess("");
                            setEditor({ row: r, remove: true });
                          }}
                        >
                          <Trash2 size={15} />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </Table>
            {last > 0 && (
              <div className="flex items-center justify-end gap-3 p-3 text-xs">
                <button className="btn btn-soft" disabled={!index} onClick={() => setPage(index - 1)}>
                  Sebelumnya
                </button>
                {index + 1} / {last + 1}
                <button className="btn btn-soft" disabled={index === last} onClick={() => setPage(index + 1)}>
                  Berikutnya
                </button>
              </div>
            )}
          </section>
          {toggle && (
            <Modal
              title={toggle.is_active ? "Nonaktifkan kendaraan" : "Aktifkan kendaraan"}
              onClose={() => setToggle(undefined)}
              onSave={changeStatus}
              submit={toggle.is_active ? "Nonaktifkan" : "Aktifkan"}
            >
              <p>
                <strong>{toggle.plate_number}</strong>{" "}
                {toggle.is_active
                  ? "akan hilang dari pilihan trip baru. Riwayat trip tetap tersimpan."
                  : "akan tersedia untuk dipilih driver pada trip baru."}
              </p>
            </Modal>
          )}
          {editor && data && (
            <Modal
              title={(editor.remove ? "Hapus " : editor.row ? "Ubah " : "Tambah ") + current.name}
              onClose={() => setEditor(undefined)}
              onSave={save}
              submit={editor.remove ? "Hapus" : "Simpan " + current.name}
              danger={editor.remove}
            >
              {editor.remove && editor.row ? (
                <p>
                  Hapus <strong>{title(editor.row)}</strong>? Data yang masih digunakan tidak dapat dihapus.
                </p>
              ) : (
                <MasterFields tab={tab} row={editor.row} cities={data.cities} />
              )}
            </Modal>
          )}
        </>
      )}
    </>
  );
}
