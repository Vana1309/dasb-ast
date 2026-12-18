import { useState } from "react";
import { Input, Field } from "@/components/operations";
import { numberID, today } from "@/lib/operations";
import { cityLabel, type Item, type City, type RecordRow, type Tab } from "./catalog";
import { volumeM3, volumetricWeightKg, routeMinimumKg } from "@/features/trips/shipping-calculation";

export function ItemFields({
  item,
  allowIncomplete = false,
}: {
  item?: Partial<Item>;
  allowIncomplete?: boolean;
}) {
  const [size, setSize] = useState([item?.length_cm || 0, item?.width_cm || 0, item?.height_cm || 0]);
  const volume = volumeM3(size[0], size[1], size[2]);
  const volumetric = volumetricWeightKg(size[0], size[1], size[2]);
  return (
    <>
      <div className="grid grid-cols-2 gap-3">
        <Input
          label="Kode barang"
          name="item_code"
          required
          defaultValue={item?.item_code}
          placeholder="TS-001"
          style={{ textTransform: "uppercase" }}
        />
        <Input label="Satuan" name="unit" required defaultValue={item?.unit || "unit"} />
      </div>
      <Input
        label="Nama barang"
        name="item_name"
        required
        defaultValue={item?.item_name}
        placeholder="Nama barang atau alat kesehatan"
      />
      <div className="grid grid-cols-2 gap-3">
        <Input
          label="Berat kotor (kg)"
          name="weight_kg"
          type="number"
          min={allowIncomplete ? 0 : 0.001}
          max="999999999.999"
          step="0.001"
          required={!allowIncomplete}
          defaultValue={item?.weight_kg ?? ""}
        />
        <Input
          label="Berat bersih (kg)"
          name="net_weight_kg"
          type="number"
          min="0"
          max="999999999.999"
          step="0.001"
          defaultValue={item?.net_weight_kg ?? ""}
        />
        {(["length_cm", "width_cm", "height_cm"] as const).map((k, i) => (
          <Input
            key={k}
            label={["Panjang (cm)", "Lebar (cm)", "Tinggi (cm)"][i]}
            name={k}
            type="number"
            min={allowIncomplete ? 0 : 0.001}
            max="999999999.999"
            step="0.001"
            required={!allowIncomplete}
            defaultValue={item?.[k] ?? ""}
            onChange={(e) => setSize(size.map((v, j) => (i === j ? Number(e.target.value) : v)))}
          />
        ))}
      </div>
      <div className="rounded-xl bg-blue-50 px-4 py-3 text-xs text-blue-900">
        <div className="flex justify-between gap-2">
          Volume per satuan <output className="font-bold">{numberID(volume, 9)} m³</output>
        </div>
        <div className="mt-1 flex justify-between gap-2">
          Berat volume per satuan <output className="font-bold">{numberID(volumetric, 6)} kg</output>
        </div>
        <p className="mt-1 text-blue-700">Panjang × lebar × tinggi (cm) ÷ 5.000</p>
        {allowIncomplete && (
          <p className="mt-2">Lengkapi berat kotor dan ketiga dimensi agar barang bisa dipilih untuk trip.</p>
        )}
      </div>
    </>
  );
}
export function CityOptions({
  cities,
  keep,
  exclude,
}: {
  cities: City[];
  keep?: number | null;
  exclude?: number;
}) {
  return (
    <>
      {cities
        .filter((c) => c.id !== exclude && (c.is_active || c.id === keep))
        .map((c) => (
          <option value={c.id} key={c.id}>
            {cityLabel(c)}
            {!c.is_active ? " (nonaktif)" : ""}
          </option>
        ))}
    </>
  );
}
export function MasterFields({
  tab,
  row,
  cities,
  approving = false,
}: {
  tab: Tab;
  row?: RecordRow;
  cities: City[];
  approving?: boolean;
}) {
  const city = row && "city_name" in row ? row : undefined;
  const customer = row && "customer_name" in row ? row : undefined;
  const vehicle = row && "plate_number" in row ? row : undefined;
  const rate = row && "origin_city_id" in row ? row : undefined;
  const [price, setPrice] = useState(rate?.rate_per_kg ?? 0);
  const [floor, setFloor] = useState(rate?.min_charge ?? 0);
  const [origin, setOrigin] = useState(rate?.origin_city_id);
  const [start, setStart] = useState(rate?.effective_date ?? today());
  return (
    <>
      {tab === "items" && <ItemFields allowIncomplete item={row && "item_code" in row ? row : undefined} />}
      {tab === "vehicles" && (
        <>
          <Input
            label="Pelat nomor"
            name="plate_number"
            required
            placeholder="B 1234 ABC"
            autoCapitalize="characters"
            className="field uppercase"
            defaultValue={vehicle?.plate_number}
          />
          <Input
            label="Nama kendaraan"
            name="vehicle_name"
            placeholder="Contoh: Armada 01"
            defaultValue={vehicle?.vehicle_name ?? ""}
          />
          <div className="grid gap-3 sm:grid-cols-2">
            <Input
              label="Jenis kendaraan"
              name="vehicle_type"
              placeholder="Contoh: Mobil boks"
              defaultValue={vehicle?.vehicle_type ?? ""}
            />
            <Input
              label="Kapasitas muatan (kg)"
              name="capacity_weight_kg"
              type="number"
              min="0"
              max="999999999.999"
              step="0.001"
              inputMode="decimal"
              defaultValue={vehicle?.capacity_weight_kg ?? ""}
            />
          </div>
          <p className="muted text-xs">Hanya kendaraan aktif yang bisa dipilih driver untuk trip baru.</p>
        </>
      )}
      {tab === "cities" && (
        <>
          <Input label="Nama kota / kabupaten" name="city_name" required defaultValue={city?.city_name} />
          <Input label="Provinsi" name="province" required defaultValue={city?.province} />
          <Input
            label="Kode pos (opsional)"
            name="postal_code"
            inputMode="numeric"
            defaultValue={city?.postal_code ?? ""}
          />
        </>
      )}
      {tab === "customers" && (
        <>
          <Input
            label="Kode RS / customer (opsional)"
            name="customer_code"
            defaultValue={customer?.customer_code ?? ""}
          />
          <Input
            label="Nama rumah sakit / customer"
            name="customer_name"
            required
            defaultValue={customer?.customer_name}
          />
          <Input
            label="Cost Allocation Number (default)"
            name="cost_allocation_number"
            defaultValue={customer?.cost_allocation_number ?? ""}
            maxLength={100}
            placeholder="Opsional"
          />
          <Field label="Kota / wilayah">
            <select className="field" name="city_id" defaultValue={customer?.city_id ?? ""}>
              <option value="">Belum ditentukan</option>
              <CityOptions cities={cities} keep={customer?.city_id} />
            </select>
          </Field>
          <Input
            label="Nomor telepon (opsional)"
            name="phone"
            type="tel"
            defaultValue={customer?.phone ?? ""}
          />
          <Field label="Alamat">
            <textarea className="field" name="address" rows={3} defaultValue={customer?.address ?? ""} />
          </Field>
        </>
      )}
      {tab === "shipping_rates" && (
        <>
          <Field label="Kota asal">
            <select
              name="origin_city_id"
              className="field"
              value={origin || ""}
              onChange={(e) => setOrigin(Number(e.target.value))}
              required
            >
              <option value="">Pilih kota asal</option>
              <CityOptions cities={cities} keep={rate?.origin_city_id} />
            </select>
          </Field>
          <Field label="Kota tujuan">
            <select
              name="destination_city_id"
              className="field"
              defaultValue={rate?.destination_city_id ?? ""}
              required
            >
              <option value="">Pilih kota tujuan</option>
              <CityOptions cities={cities} keep={rate?.destination_city_id} exclude={origin} />
            </select>
          </Field>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Input
              label="Tarif (Rp/kg)"
              name="rate_per_kg"
              type="number"
              min="0"
              step="0.01"
              required
              defaultValue={rate?.rate_per_kg}
              onChange={(e) => setPrice(Number(e.target.value))}
            />
            <Input
              label="Minimum (Rp)"
              name="min_charge"
              type="number"
              min="0"
              step="0.01"
              required
              defaultValue={rate?.min_charge ?? 0}
              onChange={(e) => setFloor(Number(e.target.value))}
            />
            <Input
              label="Mulai berlaku"
              name="effective_date"
              type="date"
              required
              value={start}
              onChange={(e) => setStart(e.target.value)}
            />
            <Input
              label="Berlaku sampai (opsional)"
              name="expired_date"
              type="date"
              min={start}
              defaultValue={rate?.expired_date ?? ""}
            />
          </div>
          <p className="muted text-xs leading-relaxed">
            <b>
              {price <= 0 && floor > 0
                ? "Tarif per kg nol. Minimum rupiah tetap berlaku."
                : "Berat minimum rute " + numberID(routeMinimumKg(price, floor), 6) + " kg."}
            </b>{" "}
            Minimum dikenakan sekali per trip. Rute berlaku satu arah. Kosongkan tanggal akhir untuk tarif
            tanpa batas waktu.
          </p>
        </>
      )}
      {!approving && (
        <label className="flex items-center gap-2 text-xs font-semibold">
          <input
            type="checkbox"
            name="is_active"
            className="size-4 accent-blue-600"
            defaultChecked={row?.is_active ?? true}
          />
          Aktif
        </label>
      )}
    </>
  );
}
