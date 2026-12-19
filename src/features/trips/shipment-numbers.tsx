import { useState } from "react";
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
  const [manual, setManual] = useState<string>();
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
          required
          pattern={".*\\S.*"}
        />
        <Input
          label="Cost Allocation Number"
          name="cost_allocation_number"
          maxLength={100}
          autoComplete="off"
          value={manual ?? saved ?? customer?.cost_allocation_number ?? ""}
          onChange={(e) => setManual(e.target.value)}
          required
          pattern={".*\\S.*"}
        />
      </div>
      <p className="text-xs leading-5 text-slate-500">
        Nomor alokasi mengikuti customer tujuan bila tersedia dan bisa disesuaikan untuk trip ini.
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
