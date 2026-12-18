import { volumetricWeightKg } from "../src/features/trips/shipping-calculation.ts";

function quote(value) {
  if (value == null) return "null";
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value !== "string" || value.includes("\0")) throw Error("Nilai SQL tidak valid");
  return "'" + value.replaceAll("'", "''") + "'";
}

// Build one transaction. The generated kg column in PostgreSQL is checked against the UI for every code.
export function itemSeed(records) {
  if (!records.length) throw Error("Tidak ada barang");
  const statements = [
    `begin;
set local standard_conforming_strings = on;
create temporary table incoming_items (
  item_code text primary key,
  item_name text not null,
  weight_kg numeric(12,3) not null,
  net_weight_kg numeric(12,3),
  length_cm numeric(12,3) not null,
  width_cm numeric(12,3) not null,
  height_cm numeric(12,3) not null,
  expected_kg numeric(15,6) not null
) on commit drop;`,
  ];
  for (let start = 0; start < records.length; start += 500) {
    const values = records.slice(start, start + 500).map((r) => {
      const fields = [
        r.item_code,
        r.item_name,
        r.weight_kg,
        r.net_weight_kg,
        r.length_cm,
        r.width_cm,
        r.height_cm,
        volumetricWeightKg(r.length_cm, r.width_cm, r.height_cm),
      ];
      return "(" + fields.map(quote).join(",") + ")";
    });
    statements.push("insert into pg_temp.incoming_items values\n" + values.join(",\n") + ";");
  }
  statements.push(`
analyze pg_temp.incoming_items;
with changed as (
  insert into public.items as i (item_code,item_name,weight_kg,net_weight_kg,length_cm,width_cm,height_cm)
  select s.item_code,s.item_name,s.weight_kg,s.net_weight_kg,s.length_cm,s.width_cm,s.height_cm
  from pg_temp.incoming_items s left join public.items old using(item_code)
  where old.id is null or
    (old.item_name,old.weight_kg,old.net_weight_kg,old.length_cm,old.width_cm,old.height_cm)
    is distinct from (s.item_name,s.weight_kg,s.net_weight_kg,s.length_cm,s.width_cm,s.height_cm)
  on conflict (item_code) do update set
    item_name=excluded.item_name, weight_kg=excluded.weight_kg, net_weight_kg=excluded.net_weight_kg,
    length_cm=excluded.length_cm, width_cm=excluded.width_cm, height_cm=excluded.height_cm,
    updated_at=now()
  returning item_code
)
select count(*)::integer as inserted_or_updated from changed;

do $$ begin
  if (select count(*) from pg_temp.incoming_items) <> ${records.length}
     or exists (
       select from pg_temp.incoming_items s left join public.items i using(item_code)
       where i.id is null or
       (i.item_name,i.weight_kg,i.net_weight_kg,i.length_cm,i.width_cm,i.height_cm,i.volumetric_weight_kg,i.volume_m3)
       is distinct from
       (s.item_name,s.weight_kg,s.net_weight_kg,s.length_cm,s.width_cm,s.height_cm,s.expected_kg,
        round(s.length_cm*s.width_cm*s.height_cm/1000000.0,9))
     ) then raise exception 'Verifikasi data barang gagal. Impor dibatalkan.';
  end if;
end $$;
select count(*)::integer as verified from pg_temp.incoming_items;
commit;`);
  return statements.join("\n") + "\n";
}
