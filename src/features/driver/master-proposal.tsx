"use client";
import { Field, Input, Modal, Feedback, useResource } from "@/components/operations";
import { CityOptions } from "@/features/master-data/master-fields";
import { loadCities, requestLabel, type RequestKind } from "@/features/approvals/master-requests";
import { submitMasterRequest } from "@/app/driver/actions";

function CustomerProposal() {
  const { data, error } = useResource(loadCities);
  return (
    <>
      <Feedback error={error} />
      <Field label="Kota / wilayah">
        <select className="field" name="city_id" defaultValue="">
          <option value="">Belum ditentukan</option>
          <CityOptions cities={data ?? []} />
        </select>
      </Field>
      <p className="text-xs text-slate-500">
        Jika kota belum ada, tulis di alamat dan ajukan kota secara terpisah.
      </p>
      <Field label="Alamat">
        <textarea name="address" maxLength={500} className="field" rows={2} />
      </Field>
      <Input label="Nomor telepon" type="tel" name="phone" maxLength={50} />
    </>
  );
}

export function MasterProposal({
  kind,
  close,
  sent,
}: {
  kind: RequestKind;
  close: () => void;
  sent: () => void;
}) {
  const city = kind === "city";
  return (
    <Modal
      title={"Ajukan " + requestLabel[kind].toLowerCase()}
      submit="Kirim pengajuan"
      onClose={close}
      onSave={async (form) => {
        const result = await submitMasterRequest(kind, form);
        if (result.error) throw new Error(result.error);
        sent();
      }}
    >
      <p className="text-xs text-slate-600">
        Admin akan memeriksa pengajuan sebelum data tersedia di pilihan rute.
      </p>
      <Input
        name="name"
        label={city ? "Nama kota / kabupaten" : "Nama rumah sakit / customer"}
        maxLength={180}
        required
      />
      {city ? (
        <>
          <Input label="Provinsi" name="province" maxLength={100} required />
          <Input label="Kode pos" name="postal_code" inputMode="numeric" maxLength={12} />
        </>
      ) : (
        <CustomerProposal />
      )}
      <Field label="Catatan untuk admin (opsional)">
        <textarea className="field" rows={2} name="driver_notes" maxLength={500} />
      </Field>
    </Modal>
  );
}
