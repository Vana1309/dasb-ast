import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { zipSync, strToU8 } from "fflate";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { btree_gist } from "@electric-sql/pglite/contrib/btree_gist";
import { readItems } from "../scripts/items-ods.mjs";
import { itemSeed } from "../scripts/items-seed.mjs";

function fixture(rows, header = ["KODE", "NAMA BARANG", "BERAT", "NTGEW", "LAENG", "BREIT", "HOEHE"]) {
  const row = (values, repeat = 1) =>
    '<table:table-row table:number-rows-repeated="' +
    repeat +
    '">' +
    values.map((v) => "<table:table-cell><text:p>" + v + "</text:p></table:table-cell>").join("") +
    "</table:table-row>";
  const xml =
    '<table:table table:name="Example">' +
    row(header) +
    rows.map(([values, repeat]) => row(values, repeat)).join("") +
    row([""], 500000) +
    "</table:table>";
  return zipSync({ "content.xml": strToU8(xml) });
}
const sample = fixture([
  [["001", "Old", "10", "5", "8", "20", "30"], 2],
  [["001", "SCREW'S &amp; NUT", "1,25", "0.8", "10", "20", "30"]],
  [["xy", "Dudukan", "", "", "0", "20", "30"]],
]);
test("ODS aliases, repeated rows, decimal comma, codes and last occurrence", () => {
  const { records, summary } = readItems(sample);
  assert.equal(summary.rows, 4);
  assert.equal(summary.unique, 2);
  assert.equal(summary.duplicates, 2);
  assert.equal(summary.conflicts, 1);
  assert.equal(records[0].item_code, "001");
  assert.equal(records[0].weight_kg, 1.25);
  assert.equal(records[0].item_name, "SCREW'S & NUT");
  assert.equal(records[1].net_weight_kg, null);
  assert.equal(records[1].weight_kg, 0);
  assert.equal(records[1].item_code, "XY");
  const titles = ["KODE", "NAMA BARANG", "BERAT", "BERAT BERSIH", "PANJANG", "LEBAR", "TINGGI"];
  const one = (v) => fixture([[["A", "B", v, "1E-3", "1", "2", "3"]]], titles);
  assert.equal(readItems(one("0")).records[0].net_weight_kg, 0.001);
  assert.throws(() => readItems(one("2 kg")), /tidak valid/);
  assert.throws(() => readItems(one("-2")), /tidak valid/);
  assert.throws(() => readItems(fixture([], ["KODE"])), /judul kolom/);
});

test("SQL seed, stored measures, catalog search and old trip snapshots", async () => {
  const db = new PGlite({ extensions: { pgcrypto, btree_gist } });
  try {
    const id = "11111111-1111-4111-a111-111111111111";
    await db.exec(`create role authenticated; create schema auth;
      create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb);
      create function auth.uid() returns uuid language sql stable as $$ select '${id}'::uuid $$;`);
    const value = async (sql) => Object.values((await db.query(sql)).rows[0])[0];
    const migrations = readdirSync("supabase/migrations").filter((name)=>name<"20261219").sort() /* pre-proof API upgrade fixture; final schema in security-workflow */;
    const apply = async (name) => db.exec(readFileSync("supabase/migrations/" + name, "utf8"));
    for (const f of migrations.slice(0, 3)) await apply(f);
    await db.exec(`insert into auth.users values ('${id}','test@asta-sinergy.com','{}');
      insert into cities(city_name,province) values ('A','P'),('B','P');
      insert into customers(customer_name,city_id) values ('Customer',2);
      insert into vehicles(plate_number) values ('P 1');
      insert into shipping_rates(origin_city_id,destination_city_id,rate_per_kg,effective_date)
        values (1,2,10000,current_date);
      insert into items(item_code,item_name,unit,weight_kg,length_cm,width_cm,height_cm)
        values ('001','Old','box',1,10,20,30);
      select create_trip_with_items('OLD',1,1,1,2,current_date,'[{"item_id":1,"quantity":1}]');`);
    assert.equal(+(await value("select shipping_cost from trips")), 15000);
    for (const f of migrations.slice(3)) await apply(f);
    const seed = itemSeed(readItems(sample).records);
    const run = async () => (await db.exec(seed)).flatMap((r) => r.rows);
    assert.deepEqual(await run(), [{ inserted_or_updated: 2 }, { verified: 2 }]);
    assert.deepEqual(await run(), [{ inserted_or_updated: 0 }, { verified: 2 }]);
    assert.equal(await value("select count(*)::int from items"), 2);
    assert.equal(await value("select unit from items where id=1"), "box");
    assert.equal(await value("select item_code from search_items('nut',true)"), "001");
    assert.equal(await value("select count(*)::int from search_items('xy',true)"), 0);
    assert.equal(+(await value("select volumetric_weight_kg from search_items('xy',false)")), 0);
    assert.equal(+(await value("select volumetric_weight_kg from items where id=1")), 1.2);
    assert.equal(+(await value("select net_weight_kg from items where id=1")), 0.8);
    await db.exec("update items set height_cm=40 where id=1");
    assert.equal(+(await value("select volumetric_weight_kg from items where id=1")), 1.6);
    await db.exec(`select create_trip_with_items('NEW',1,1,1,2,current_date,'[{"item_id":1,"quantity":2}]')`);
    assert.equal(+(await value("select shipping_cost from trips where trip_number='OLD'")), 15000);
    assert.equal(+(await value("select shipping_cost from trips where trip_number='NEW'")), 32000);
    await assert.rejects(db.exec(seed.replace("30,1.2)", "30,9.9)")), /Verifikasi data barang/);
    await db.exec("rollback");
    assert.equal(+(await value("select height_cm from items where id=1")), 40);
    // 275 complete items in the original ODS round to 0 m³ per unit.
    await db.exec(`update items set weight_kg=0.001,length_cm=0.07,width_cm=0.07,height_cm=0.05 where id=1`);
    assert.equal(+(await value("select volume_m3 from search_items('001',true)")), 0);
    await db.exec(
      `select create_trip_with_items('TINY',1,1,1,2,current_date,'[{"item_id":1,"quantity":1000}]')`,
    );
    assert.equal(+(await value("select total_volume_m3 from trips where trip_number='TINY'")), 0.000000245);
    assert.equal(
      +(await value("select volumetric_weight_kg from trip_items order by id desc limit 1")),
      0.000049,
    );
  } finally {
    await db.close();
  }
});
