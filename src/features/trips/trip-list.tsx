"use client";
import { useCallback, useState } from "react";
import { loadCatalog, applicable } from "@/features/master-data/catalog";
import { priceFields, PricingSummary, storedPricing, type StoredPrice } from "./pricing-summary";
import { calculateTripPricing } from "./shipping-calculation";
import { RouteFields } from "./route-fields";
import {
  cityPair,
  customerPair,
  routeFields,
  tripRoute,
  validRoute,
  type RoutedTrip,
  type ShipmentRoute,
} from "./route-model";
import { NumberFields, NumberSummary, readNumbers, type ShipmentNumbers } from "./shipment-numbers";
import { DocumentLinks } from "./document-links";
import { notifRequired, readNotifNumber, type IssuedInvoice } from "./invoice-notif";
import billTo from "@/features/documents/invoice-bill-to.json";
import { ListChecks } from "lucide-react";
import { SectionHeading } from "@/components/section-heading";
import { Feedback, Input, Modal, Reload, SearchBox, Table, Tag, useResource } from "@/components/operations";
import { TripPhotos, type ProofInfo } from "./trip-photos";
import { TripExport } from "./trip-export";
import type { Role } from "@/lib/supabase/admin-access";
import { dateID, numberID, numeric, rows, rpc, rupiah, textValue, today } from "@/lib/operations";

type Line = {
  item_name_snapshot: string;
  item_code_snapshot: string;
  quantity: number;
  total_volume_m3: number;
  total_weight_kg: number;
  volumetric_weight_kg: number;
  chargeable_weight_kg: number;
  shipping_cost: number;
};
type Invoice = {
  id: number;
  invoice_number: string;
  reference_number: string | null;
  notif_no: string | null;
  notif_number: string | null;
  etd: string | null;
  eta: string | null;
  prepared_by: string | null;
  invoice_date: string;
  total_amount: number;
  payment_status: string;
  payments: { amount_paid: number; payment_date: string; payment_method: string | null }[];
};
type Trip = RoutedTrip &
  StoredPrice & {
    id: number;
    trip_number: string;
    trip_date: string;
    total_volume_m3: number;
    total_weight_kg: number;
    volumetric_factor_snapshot: number;
    status: string;
    profiles: { full_name: string } | null;
    vehicles: { plate_number: string } | null;
    trip_items: Line[];
    pending_items: {
      id: number;
      replaces_id: number | null;
      status: string;
      raw_item_name: string;
      quantity: number;
    }[];
    delivery_orders:
      | (ProofInfo &
          ShipmentNumbers & {
            sj_number: string | null;
            sj_date: string;
            status: string;
            received_by: string | null;
          })
      | null;
    invoices?: Invoice | null;
  };
const statuses: Record<string, string> = {
  draft: "Draf",
  submitted: "Diajukan",
  approved: "Disetujui",
  on_delivery: "Dalam pengiriman",
  completed: "Selesai",
  cancelled: "Dibatalkan",
};
const payments: Record<string, string> = {
  unpaid: "Belum dibayar",
  partial: "Sebagian",
  paid: "Lunas",
  cancelled: "Dibatalkan",
};
const actions = {
  detail: "Detail trip",
  reprice: "Hitung ulang ongkir",
  numbers: "Edit data pengiriman",
  issue: "Verifikasi surat jalan klien",
  invoice: "Rekonsiliasi dan buat invoice",
  pay: "Catat pembayaran",
};
type Action = keyof typeof actions;
const balance = (invoice: Invoice) =>
  (Math.round(invoice.total_amount * 100) -
    invoice.payments.reduce((sum, p) => sum + Math.round(p.amount_paid * 100), 0)) /
  100;
const pieces = (trip: Trip) => trip.trip_items.reduce((n, l) => n + l.quantity, 0);
const fields =
  "id,trip_number,trip_date,total_volume_m3,total_weight_kg,volumetric_factor_snapshot,status," +
  priceFields +
  "," +
  routeFields +
  ",profiles(full_name),vehicles(plate_number),delivery_orders(sj_number,sj_date,status,received_by,received_at,sj_photo_path,handover_photo_path,delivery_number,cost_allocation_number),trip_items(item_code_snapshot,item_name_snapshot,quantity,total_volume_m3,total_weight_kg,volumetric_weight_kg,chargeable_weight_kg,shipping_cost)";
const invoiceFields =
  ",invoices(id,invoice_number,invoice_date,reference_number,notif_no,notif_number,etd,eta,prepared_by,total_amount,payment_status,payments(amount_paid,payment_date,payment_method))";
function BillTo() {
  return (
    <section className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs leading-relaxed">
      <h3 className="mb-1 text-[11px] font-bold tracking-wider text-slate-600">BILL TO :</h3>
      <b>{billTo.name}</b>
      {billTo.address.map((line) => (
        <p key={line}>{line}</p>
      ))}
    </section>
  );
}

function Details({ trip: t, showRoute = true }: { trip: Trip; showRoute?: boolean }) {
  const order = t.delivery_orders,
    invoice = t.invoices;
  return (
    <>
      <div className="grid gap-3 rounded-xl bg-slate-50 p-4 text-xs sm:grid-cols-2">
        <p>
          Driver · {t.route_snapshot?.driver || t.profiles?.full_name || "—"} ·{" "}
          {t.route_snapshot?.vehicle ?? t.vehicles?.plate_number ?? "Kendaraan nonaktif"}
        </p>
        <p>
          Trip · {dateID(t.trip_date)} · {cityPair(t)}
        </p>
        <p>
          Surat jalan ·{" "}
          {order
            ? [order.sj_number, "DN " + dateID(order.sj_date)].filter(Boolean).join(" · ")
            : "Belum terbit"}
        </p>
        <TripPhotos id={t.id} order={order} />
        <NumberSummary order={order} />
        <p>DO No. · {order?.delivery_number || order?.sj_number || "—"}</p>
        {invoice && (
          <p>
            Invoice · {invoice.invoice_number} · {dateID(invoice.invoice_date)}
          </p>
        )}
      </div>
      {showRoute && (
        <div className="grid gap-3 sm:grid-cols-2">
          {[tripRoute(t).origin, tripRoute(t).destination].map((point, i) => (
            <section className="rounded-xl border p-3 text-xs break-words" key={i}>
              <p className="font-semibold text-blue-700">
                {i ? "Penerima" : "Pengirim"} · {point.cityName}
              </p>
              <p className="mt-1 font-bold">{point.name || "Belum tercatat"}</p>
              <p>{point.address || "—"}</p>
              <p>{point.phone}</p>
            </section>
          ))}
        </div>
      )}
      {invoice && (
        <div className="grid gap-4 sm:grid-cols-2">
          <BillTo />
          <dl className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] content-start gap-x-4 gap-y-2 rounded-xl border p-4 text-xs">
            <dt>REF NUMBER</dt>
            <dd className="break-words">{invoice.reference_number || t.trip_number}</dd>
            <dt>NOTIF NO. :</dt>
            <dd className="break-words">{(invoice.notif_no ?? invoice.notif_number)?.trim()}</dd>
            <dt>ETD</dt>
            <dd>{invoice.etd ? dateID(invoice.etd) : "—"}</dd>
            <dt>ETA</dt>
            <dd>{invoice.eta ? dateID(invoice.eta) : "—"}</dd>
            <dt>Created by</dt>
            <dd className="break-words">{invoice.prepared_by?.trim()}</dd>
          </dl>
        </div>
      )}
      <DocumentLinks id={t.id} invoiceStatus={invoice?.payment_status} preview />
      <Table
        head={[
          "Kode / nama barang",
          "Jumlah",
          "Volume m³",
          "Aktual (kg)",
          "Vol. (kg)",
          "Ditagih (kg)",
          "Ongkir",
        ]}
        empty={!t.trip_items.length ? "Belum ada barang." : undefined}
      >
        {t.trip_items.map((l, i) => (
          <tr key={i}>
            <td>
              <b>{l.item_name_snapshot}</b>
              <small>{l.item_code_snapshot}</small>
            </td>
            <td>{l.quantity}</td>
            <td>{numberID(l.total_volume_m3, 9)}</td>
            <td>{numberID(l.total_weight_kg)}</td>
            <td>{numberID(l.volumetric_weight_kg, 6)}</td>
            <td>{numberID(l.chargeable_weight_kg, 6)}</td>
            <td>{rupiah(l.shipping_cost)}</td>
          </tr>
        ))}
      </Table>
      <p className="text-xs text-slate-500">
        {pieces(t)} barang · Faktor {numberID(t.volumetric_factor_snapshot)} kg/m³ · Dasar muatan memakai
        nilai terbesar antara kg aktual dan volume per baris.
      </p>
      <PricingSummary price={storedPricing(t)} />
      {invoice && <p className="font-bold text-sm">Total invoice · {rupiah(invoice.total_amount)}</p>}
      {invoice && (
        <>
          <h3 className="text-sm font-bold">Pembayaran · Sisa {rupiah(balance(invoice))}</h3>
          {invoice.payments.map((p, i) => (
            <p key={i} className="text-xs">
              {dateID(p.payment_date)} · {p.payment_method || "—"} · {rupiah(p.amount_paid)}
            </p>
          ))}
        </>
      )}
    </>
  );
}

export function TripList({ role }: { role: Role }) {
  const driver = role === "driver";
  const load = useCallback(async () => {
    const list = await rows<Trip>(
      "trips",
      fields + ",pending_items(id,replaces_id,status,raw_item_name,quantity)" + (driver ? "" : invoiceFields),
    );
    return list.sort((a, b) => b.trip_date.localeCompare(a.trip_date));
  }, [driver]);
  const { data, loading, error, refresh } = useResource(load);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [success, setSuccess] = useState("");
  const catalog = useResource(loadCatalog);
  const [draft, setDraft] = useState<ShipmentRoute>();
  const [dialog, setDialog] = useState<{ trip: Trip; action: Action }>();
  const list = data?.filter(
    (t) =>
      (filter === "all" || (filter === "billed" ? !!t.invoices : !t.invoices)) &&
      [
        t.trip_number,
        customerPair(t),
        t.delivery_orders?.sj_number,
        t.delivery_orders?.delivery_number,
        t.delivery_orders?.cost_allocation_number,
        t.invoices?.invoice_number,
        t.invoices?.reference_number,
        t.invoices?.notif_no ?? t.invoices?.notif_number,
        cityPair(t),
        t.profiles?.full_name,
      ]
        .join(" ")
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  );
  function button(t: Trip, action: Action, label: string) {
    return (
      <button
        className={["detail", "reprice", "numbers"].includes(action) ? "btn btn-soft" : "btn btn-primary"}
        onClick={() => {
          setSuccess("");
          if (action === "issue" || action === "invoice" || action === "reprice") {
            setDraft(tripRoute(t));
            void catalog.refresh();
          }
          setDialog({ trip: t, action });
        }}
      >
        {action === "detail" && <ListChecks size={15} />}
        {label}
      </button>
    );
  }
  async function save(form: FormData) {
    if (!dialog) return;
    const { trip: t, action } = dialog;
    if ((action === "issue" || action === "invoice") && (!draft || !validRoute(draft)))
      throw new Error("Pilih customer pengirim, penerima, dan dua kota yang berbeda.");
    if (action === "reprice") {
      if (!newRate) throw new Error("Tarif tidak tersedia pada tanggal trip.");
      await rpc("reprice_trip", {
        p_trip_id: t.id,
        p_expected_rate: newRate.rate_per_kg,
        p_expected_min: newRate.min_charge ?? 0,
      });
    }
    if (action === "issue")
      await rpc("issue_numbered_shipment", {
        p_numbers: readNumbers(form),
        p_route: draft,
        p_trip_id: t.id,
        p_sj_number: textValue(form, "sj", false) || null,
        p_sj_date: textValue(form, "date"),
      });
    if (action === "numbers")
      await rpc("edit_shipment_numbers", { p_trip_id: t.id, p_numbers: readNumbers(form) });
    let issued: IssuedInvoice | undefined;
    if (action === "invoice")
      issued = await rpc("issue_invoice_with_notif", {
        p_created_by: textValue(form, "created_by", false) || null,
        p_notif_no: readNotifNumber(form),
        p_trip_id: t.id,
        p_route: draft,
        p_reference: textValue(form, "reference", false) || null,
        p_etd: textValue(form, "etd"),
        p_eta: textValue(form, "eta", false) || null,
      });
    if (action === "pay" && t.invoices) {
      await rpc("record_payment", {
        invoice_id: t.invoices.id,
        payment_date: textValue(form, "date"),
        amount_paid: numeric(form, "amount", 0.01),
        payment_method: textValue(form, "method"),
        reference_number: textValue(form, "reference", false) || null,
      });
    }
    setSuccess(
      {
        issue: "Data surat jalan klien terverifikasi.",
        numbers: "Nomor pengiriman diperbarui.",
        reprice: "Ongkir diperbarui dengan tarif yang berlaku untuk tanggal trip.",

        invoice: issued
          ? `Invoice diterbitkan dengan Notif Number ${issued.notif_no}.`
          : "Invoice diterbitkan.",
        pay: "Pembayaran tersimpan.",
        detail: "",
      }[action],
    );
    await refresh();
  }
  const t = dialog?.trip;
  const editingRoute = dialog?.action === "issue" || dialog?.action === "invoice";
  const summary = editingRoute && draft && t ? { ...t, route_snapshot: draft } : t;
  const changedCities = !!(
    draft &&
    t &&
    (draft.origin.cityId !== t.origin_city_id || draft.destination.cityId !== t.destination_city_id)
  );
  const requote = dialog?.action === "reprice" || (dialog?.action === "issue" && changedCities);
  const newRate =
    requote && t && draft
      ? catalog.data?.shipping_rates.find(
          (r) =>
            r.origin_city_id === draft.origin.cityId &&
            r.destination_city_id === draft.destination.cityId &&
            applicable(r, t.trip_date),
        )
      : undefined;
  const preview =
    newRate && t
      ? calculateTripPricing(
          t.trip_items.map((l) => ({
            totalWeightKg: l.total_weight_kg,
            volumetricWeightKg: l.volumetric_weight_kg,
          })),
          newRate.rate_per_kg,
          newRate.min_charge,
        )
      : undefined;
  return (
    <>
      <SectionHeading
        title={driver ? "Riwayat Trip" : "Rekonsiliasi Trip, SJ & Invoice"}
        description={
          driver
            ? "Lihat rincian muatan dan status pengiriman."
            : "Bandingkan tanggal pengiriman fisik dan tanggal tagihan sebelum rekonsiliasi."
        }
        action={
          <div className="flex flex-wrap gap-2">
            {!driver && <TripExport customers={catalog.data?.customers ?? []} />}
            <Reload busy={loading} onClick={() => refresh()} />
          </div>
        }
      />
      <Feedback error={error} success={success} />
      <section className="panel trip-overview overflow-hidden">
        <div className="toolbar">
          <SearchBox
            value={query}
            onChange={setQuery}
            placeholder="Cari trip, customer, rute, atau dokumen…"
          />
          {!driver && (
            <select
              className="field sm:max-w-52"
              aria-label="Filter invoice"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            >
              <option value="all">Semua trip</option>
              <option value="unbilled">Belum ada invoice</option>
              <option value="billed">Sudah ada invoice</option>
            </select>
          )}
        </div>
        <Table
          head={[
            "Trip & rute",
            "Muatan",
            "Ongkir",
            "No. SJ & tanggal DN",
            ...(driver ? [] : ["Tanggal & no. invoice"]),
            "Status",
            "Aksi",
          ]}
          empty={!list?.length ? (loading ? "Memuat…" : "Tidak ada trip.") : undefined}
        >
          {list?.map((trip) => {
            const order = trip.delivery_orders,
              invoice = trip.invoices;
            const waiting = trip.pending_items.filter(
              (p) =>
                p.status === "pending" ||
                (p.status === "rejected" && !trip.pending_items.some((next) => next.replaces_id === p.id)),
            );
            return (
              <tr key={trip.id}>
                <td className="trip-route" data-label="Trip & rute">
                  <b>{trip.trip_number}</b> · {dateID(trip.trip_date)}
                  <div className="mt-1 max-w-64 whitespace-normal font-semibold">{customerPair(trip)}</div>
                  <small>{cityPair(trip)}</small>
                  <small>{trip.profiles?.full_name || "—"}</small>
                </td>
                <td data-label="Muatan">
                  {pieces(trip)} barang<small>{numberID(trip.total_volume_m3, 9)} m³</small>
                  <small>{numberID(trip.total_weight_kg)} kg aktual</small>
                </td>
                <td data-label="Ongkir">
                  <PricingSummary compact price={storedPricing(trip)} />
                </td>
                <td data-label="No. SJ & tanggal DN">
                  {order ? (
                    <>
                      {order.sj_number || "Tanpa nomor SJ"}
                      <small>
                        {dateID(order.sj_date)}
                        {order.status === "draft" ? " · Draf" : ""}
                      </small>
                      <NumberSummary order={order} />
                      <small>
                        {order.sj_photo_path ? "Foto SJ tersedia" : "Tanpa foto SJ"}
                        {order.handover_photo_path ? " · Bukti tersedia" : ""}
                      </small>
                    </>
                  ) : (
                    "—"
                  )}
                </td>
                {!driver && (
                  <td data-label="Tanggal & no. invoice">
                    {invoice ? (
                      <>
                        {dateID(invoice.invoice_date)}
                        <small>{invoice.invoice_number}</small>
                        <small>
                          {rupiah(invoice.total_amount)} · {payments[invoice.payment_status]}
                        </small>
                        <DocumentLinks id={trip.id} invoiceStatus={invoice.payment_status} />
                      </>
                    ) : (
                      "Belum terbit"
                    )}
                  </td>
                )}
                <td className="trip-status">
                  <Tag tone={trip.status === "completed" ? "green" : "blue"}>{statuses[trip.status]}</Tag>
                  {waiting.length > 0 && <small>{waiting.length} perlu verifikasi / perbaikan</small>}
                </td>
                <td className="trip-actions sticky right-0 bg-white">
                  <div className="flex flex-wrap gap-2 sm:flex-col sm:gap-1">
                    {button(trip, "detail", "Detail")}
                    {role === "admin" &&
                      !invoice &&
                      trip.status !== "cancelled" &&
                      trip.trip_items.length > 0 &&
                      button(trip, "reprice", "Hitung ulang ongkir")}
                    {role === "admin" &&
                      order &&
                      order.status !== "cancelled" &&
                      trip.status !== "cancelled" &&
                      button(trip, "numbers", "Edit pengiriman")}
                    {role === "admin" &&
                      ["draft", "submitted", "approved"].includes(trip.status) &&
                      !waiting.length &&
                      trip.trip_items.length > 0 &&
                      button(trip, "issue", order ? "Verifikasi SJ" : "Catat SJ klien")}
                    {!driver &&
                      !invoice &&
                      trip.status === "completed" &&
                      button(trip, "invoice", "Buat invoice")}
                    {invoice &&
                      balance(invoice) > 0 &&
                      invoice.payment_status !== "cancelled" &&
                      button(trip, "pay", "Bayar")}
                  </div>
                </td>
              </tr>
            );
          })}
        </Table>
      </section>
      {dialog && t && summary && (
        <Modal
          title={actions[dialog.action]}
          wide={editingRoute || dialog.action === "detail"}
          disabled={
            (editingRoute || requote) &&
            (!catalog.data || catalog.loading || !!catalog.error || (requote && !newRate))
          }
          onClose={() => setDialog(undefined)}
          onSave={dialog.action === "detail" ? undefined : save}
          submit={
            dialog.action === "invoice"
              ? "Terbitkan invoice"
              : dialog.action === "reprice"
                ? "Terapkan tarif"
                : "Simpan"
          }
        >
          <p className="font-semibold">
            {t.trip_number} · {customerPair(summary)} · {cityPair(summary)}
          </p>
          {editingRoute && draft && (
            <>
              <Feedback error={catalog.error} />
              {!catalog.data && catalog.loading && <p>Memuat rute…</p>}
              {catalog.data && (
                <RouteFields
                  value={draft}
                  onChange={setDraft}
                  customers={catalog.data.customers}
                  cities={catalog.data.cities}
                  invoice={dialog.action === "invoice"}
                  legacy={!t.origin_customer_id}
                />
              )}
            </>
          )}
          {dialog.action === "reprice" && (
            <>
              <Feedback error={catalog.error} />
              <p className="text-sm">Ongkir tersimpan</p>
              <PricingSummary price={storedPricing(t)} />
              <p className="text-sm">
                Tarif aktif untuk tanggal trip {dateID(t.trip_date)} akan menggantikan tarif tersimpan.
                Periksa kembali hasilnya sebelum menerbitkan invoice.
              </p>
            </>
          )}
          {requote &&
            !catalog.error &&
            (catalog.loading ? (
              <p>Memuat tarif…</p>
            ) : preview ? (
              <PricingSummary price={preview} estimate />
            ) : (
              <p role="alert" className="notice bg-amber-50 text-amber-900">
                Tarif rute belum tersedia pada tanggal trip.
              </p>
            ))}
          {dialog.action === "issue" && !changedCities && <PricingSummary price={storedPricing(t)} />}
          {dialog.action === "numbers" && (
            <>
              <p className="text-sm">{t.delivery_orders?.sj_number || t.trip_number}</p>
              {t.invoices && (
                <p className="notice bg-amber-50 text-amber-900">
                  Invoice {t.invoices.invoice_number} sudah terbit. Perubahan akan tampil pada unduhan invoice
                  berikutnya.
                </p>
              )}
            </>
          )}
          {(dialog.action === "numbers" || dialog.action === "issue") && (
            <NumberFields
              order={t.delivery_orders}
              originalId={t.customer_id}
              customer={
                dialog.action === "issue"
                  ? catalog.data?.customers.find((c) => c.id === draft?.destination.customerId)
                  : t.customers
              }
            />
          )}
          {["detail", "invoice"].includes(dialog.action) && <Details trip={t} showRoute={!editingRoute} />}
          {dialog.action === "detail" &&
            t.pending_items
              .filter((p) => p.status !== "approved")
              .map((p, i) => (
                <p key={i} className="rounded-xl bg-amber-50 p-3 text-xs text-amber-900">
                  {p.raw_item_name} · Qty {p.quantity} ·{" "}
                  {p.status === "pending" ? "Menunggu persetujuan" : "Ditolak"} · Belum ditagihkan
                </p>
              ))}
          {dialog.action === "invoice" && (
            <>
              <div className="grid gap-4 sm:grid-cols-2">
                <BillTo />
                <div className="grid gap-3">
                  <Input
                    label="Created by"
                    name="created_by"
                    maxLength={100}
                    placeholder="Nama pembuat (opsional)"
                    autoComplete="off"
                  />
                  <Input
                    label="Notif Number"
                    name="notif_no"
                    required
                    pattern={".*\\S.*"}
                    maxLength={100}
                    autoComplete="off"
                    onInvalid={(e) => {
                      if (!e.currentTarget.value.trim()) e.currentTarget.setCustomValidity(notifRequired);
                    }}
                    onInput={(e) => e.currentTarget.setCustomValidity("")}
                    onBlur={(e) => {
                      e.currentTarget.value = e.currentTarget.value.trim();
                    }}
                  />
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                <Input label="REF NUMBER" name="reference" defaultValue={t.trip_number} />
                <Input
                  label="ETD (estimasi berangkat)"
                  name="etd"
                  type="date"
                  required
                  defaultValue={t.delivery_orders?.sj_date || t.trip_date}
                />
                <Input label="ETA (estimasi tiba)" name="eta" type="date" />
              </div>
            </>
          )}
          {dialog.action === "invoice" && (
            <p className="text-sm">
              Terbitkan satu invoice untuk trip ini dengan rincian otomatis sesuai muatan di atas?
            </p>
          )}
          {dialog.action === "issue" && (
            <>
              <Input
                label="Nomor surat jalan klien (opsional)"
                name="sj"
                maxLength={100}
                defaultValue={t.delivery_orders?.sj_number ?? ""}
              />
              <Input
                label="Tanggal pengiriman fisik (DN)"
                type="date"
                name="date"
                defaultValue={t.delivery_orders?.sj_date || t.trip_date}
                required
              />
            </>
          )}

          {dialog.action === "pay" && t.invoices && (
            <>
              <p className="text-sm">Sisa tagihan {rupiah(balance(t.invoices))}</p>
              <Input label="Tanggal pembayaran" type="date" name="date" defaultValue={today()} required />
              <Input
                label="Jumlah pembayaran (Rp)"
                name="amount"
                type="number"
                min="0.01"
                max={balance(t.invoices)}
                step="0.01"
                defaultValue={balance(t.invoices)}
                required
              />
              <Input label="Metode pembayaran" name="method" required defaultValue="Transfer" />
              <Input label="Nomor referensi (opsional)" name="reference" />
            </>
          )}
        </Modal>
      )}
    </>
  );
}
