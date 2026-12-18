import { Input } from "@/components/operations";
import { textValue } from "@/lib/operations";
import type { Customer } from "@/features/master-data/catalog";

export type ShipmentNumbers = {
  delivery_number: string | null;
  cost_allocation_number: string | null;
};

export function readNumbers(form: FormData): ShipmentNumbers {
  return {
    delivery_number: textValue(form, "delivery_number", false) || null,
    cost_allocation_number: textValue(form, "cost_allocation_number", false) || null,
  };
}

export function NumberFields({
  order,
  customer,
  originalId,
}: {
  order?: ShipmentNumbers | null;
  customer?: Customer;
  originalId?: number;
}) {
  const saved = customer?.id === originalId ? order?.cost_allocation_number : null;
  return (
    <div className="space-y-2">
      <div className="grid gap-3 sm:grid-cols-2">
        <Input
          label="Delivery Number"
          name="delivery_number"
          maxLength={100}
          autoComplete="off"
          defaultValue={order?.delivery_number ?? ""}
          placeholder="Opsional"
        />
        <Input
          key={customer?.id ?? 0}
          label="Cost Allocation Number"
          name="cost_allocation_number"
          maxLength={100}
          autoComplete="off"
          defaultValue={saved ?? customer?.cost_allocation_number ?? ""}
          placeholder="Opsional"
        />
      </div>
      <p className="text-xs leading-5 text-slate-500">
        Jika Delivery Number kosong, DO No. memakai nomor SJ. Nomor alokasi mengikuti customer tujuan dan
        dapat diubah untuk pengiriman ini.
      </p>
    </div>
  );
}

export function NumberSummary({ order }: { order?: ShipmentNumbers | null }) {
  return (
    <div className="space-y-1 text-xs text-slate-600">
      <p className="max-w-64 whitespace-normal break-words">
        Delivery Number · <b className="break-all">{order?.delivery_number || "—"}</b>
      </p>
      <p className="max-w-64 whitespace-normal break-words">
        <span className="whitespace-nowrap">Cost Allocation Number</span>{" "}
        <b className="break-all">{order?.cost_allocation_number?.trim()}</b>
      </p>
    </div>
  );
}
