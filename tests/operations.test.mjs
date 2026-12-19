import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { btree_gist } from "@electric-sql/pglite/contrib/btree_gist";
import {
  calculateShippingLine,
  volumeM3,
  volumetricWeightKg,
} from "../src/features/trips/shipping-calculation.ts";
import { dailySummary } from "../src/features/costs/prorata.ts";
import { companyEmail, allowed, homeFor } from "../src/lib/supabase/admin-access.ts";

const routeSql = `'{"origin":{"customerId":2,"cityId":1},"destination":{"customerId":1,"cityId":2}}'`;

test("Company accounts and role destinations", () => {
  assert.equal(companyEmail("Driver@ASTA-SINERGY.COM"), true);
  assert.equal(companyEmail("driver@asta-sinergy.com.example"), false);
  assert.equal(companyEmail("driver@example.com"), false);
  for (const role of ["admin", "driver", "finance"]) assert.ok(allowed(role, homeFor(role)));
  assert.equal(allowed("driver", "/master-data"), false);
  assert.equal(allowed("finance", "/approvals"), false);
  assert.equal(allowed("finance", "/trips"), true);
});
test("Use cm³ / 5000 for kg, keep m³ separate and safely handle missing dimensions", () => {
  for (const value of [null, undefined, "", 0, NaN]) {
    assert.equal(volumetricWeightKg(value, 20, 30), 0);
    assert.equal(volumeM3(10, value, 30), 0);
  }
  assert.equal(volumetricWeightKg(10, 20, 30), 1.2);
  assert.equal(volumetricWeightKg(3, 1, 1), 0.0006);
  assert.equal(volumetricWeightKg(1.111, 1.222, 1.333), 0.000362);
  const tiny = calculateShippingLine(
    { quantity: 1000, weightKg: 0.001, lengthCm: 0.07, widthCm: 0.07, heightCm: 0.05 },
    10000,
  );
  assert.equal(tiny.volumetricWeightKg, 0.000049);
  assert.equal(tiny.totalVolumeM3, 0.000000245);
  assert.equal(
    calculateShippingLine({ quantity: 3, weightKg: 1, lengthCm: 10, widthCm: null, heightCm: 30 }, 10000)
      .chargeableWeightKg,
    3,
  );
});
test("Charge the larger of gross and volumetric weights per line", () => {
  const actual = calculateShippingLine(
    { quantity: 2, weightKg: 5.25, lengthCm: 10, widthCm: 20, heightCm: 30 },
    10000,
  );
  const volume = calculateShippingLine(
    { quantity: 2, weightKg: 1, lengthCm: 50, widthCm: 40, heightCm: 20 },
    10000,
  );
  assert.equal(actual.volumePerUnitM3, 0.006);
  assert.equal(actual.chargeableWeightKg, 10.5);
  assert.equal(volume.chargeableWeightKg, 16);
  assert.equal(actual.shippingCost + volume.shippingCost, 265000);
  const decimal = calculateShippingLine(
    { quantity: 3, weightKg: 0.001, lengthCm: 10.001, widthCm: 20, heightCm: 10 },
    0.8,
  );
  assert.equal(decimal.volumetricWeightKg, 1.20012);
  assert.throws(() =>
    calculateShippingLine({ quantity: -1, weightKg: 1, lengthCm: 50, widthCm: 40, heightCm: 20 }, 10000),
  );
});
test("Prorata per driver and day including exact cents and zero trips", () => {
  const base = { driver_id: "A", trip_date: "2026-11-30", status: "completed", shipping_cost: 5000 };
  const c = { driver_id: "A", cost_date: "2026-11-30", cost_type: "fuel", amount: 100 };
  const days = dailySummary(
    [c, { ...c, driver_id: "B", amount: 300 }, { ...c, cost_date: "2026-12-01", amount: 900 }],
    [...[3, 2, 1].map((id) => ({ ...base, id })), { ...base, id: 4, status: "cancelled" }],
  );
  assert.equal(days.length, 3);
  const day = days.find((x) => x.count === 3);
  assert.equal(day.total, 100);
  assert.deepEqual(
    day.allocations.map((a) => a.share),
    [33.34, 33.33, 33.33],
  );
  assert.equal(days.find((x) => x.driverId === "B").perTrip, 0);
});
test("Migrations, RLS and driver to invoice lifecycle on isolated PostgreSQL", async () => {
  const db = new PGlite({ extensions: { pgcrypto, btree_gist } });
  try {
    await db.exec(
      "create role authenticated;create schema auth;create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb);create function auth.uid() returns uuid language sql stable as $$ select current_setting('test.uid',true)::uuid $$;",
    );
    for (const f of fs.readdirSync("supabase/migrations").filter((name)=>name<"20261219").sort() /* pre-proof API upgrade fixture; final schema in security-workflow */) {
      const sql = fs.readFileSync("supabase/migrations/" + f, "utf8");
      await db.exec(sql);
      console.log("migration passed", f);
    }
    const a = "00000000-0000-4000-a000-000000000001",
      d = "00000000-0000-4000-a000-000000000002",
      f = "00000000-0000-4000-a000-000000000003",
      other = "00000000-0000-4000-a000-000000000004";
    const q = async (sql) => {
      const r = await db.query(sql);
      return r.rows[0];
    };
    const as = async (id) => db.exec("set test.uid = '" + id + "'");
    await db.exec(`
grant usage on schema auth,public to authenticated;
grant select,insert,update,delete on all tables in schema public to authenticated;
grant usage,select on all sequences in schema public to authenticated;
insert into auth.users values ('${a}','admin@asta-sinergy.com','{}'),('${d}','driver@asta-sinergy.com','{}'),('${f}','finance@asta-sinergy.com','{}'),('${other}','other@example.org','{}');
update profiles set role='admin' where id='${a}';
update profiles set role='finance' where id='${f}';
set role authenticated;`);
    await as(a);
    await db.exec(`insert into cities(city_name,province)values('Kota A','A'),('Kota B','B'),('Kota C','C');
update cities set postal_code='12345' where id=3;
insert into shipping_rates(origin_city_id,destination_city_id,rate_per_kg,effective_date) values(1,2,10000,current_date),(1,3,1000,current_date);
update shipping_rates set rate_per_kg=9000 where id=2;
delete from shipping_rates where id=2;delete from cities where id=3;
insert into customers(customer_name,city_id) values('Customer',2),('Sender',1);
insert into vehicles(plate_number)values('B 9901');
insert into items(item_code,item_name,weight_kg,length_cm,width_cm,height_cm)values('IT','Item 1',5.25,10,20,30);`);
    assert.equal(+(await q("select volume_m3 from items where id=1")).volume_m3, 0.006);
    await assert.rejects(
      q(
        "insert into shipping_rates(origin_city_id,destination_city_id,rate_per_kg,effective_date) values(1,2,500,current_date)",
      ),
      (e) => e.code === "23P01",
    );
    console.log("PASS CRUD & volume & exclusion");
    await as(d);
    await assert.rejects(
      q("insert into cities(city_name,province) values ('X','Y')"),
      (e) => e.code === "42501",
    );
    await q(
      "insert into pending_items(submitted_by,raw_item_name,quantity,customer_id) values(auth.uid(),'New Item',2,1)",
    );
    const approve = `select approve_measured_item(1,'{"item_name":"Item 2","item_code":"NEW","unit":"unit","weight_kg":1,"net_weight_kg":0.75,"length_cm":50,"width_cm":40,"height_cm":20}')`;
    await assert.rejects(q(approve), /Akses ditolak/);
    await as(a);
    await q(approve);
    assert.equal(+(await q("select net_weight_kg from items where item_code='NEW'")).net_weight_kg, 0.75);
    await assert.rejects(q(approve), /diproses/);
    await as(d);
    assert.equal((await q("select decision from pending_item_reviews")).decision, "approved");
    const input = `select submit_routed_trip('TR01',current_date,1,${routeSql},'[{"item_id":1,"quantity":2},{"item_id":2,"quantity":2}]')`;
    await q(input);
    const t = await q("select * from trips");
    assert.equal(+t.volumetric_factor_snapshot, 200);
    assert.equal(+t.shipping_cost, 265000);
    assert.equal(+t.chargeable_weight_kg, 26.5);
    console.log("PASS driver approval + per-line max + trip totals");
    await q(
      `select save_driver_day(current_date,'{"fuel":50000,"parking":0,"toll":10000,"manpower":0,"meal":0,"other":0}')`,
    );
    await q(
      `select save_driver_day(current_date,'{"fuel":75000,"parking":0,"toll":10000,"manpower":0,"meal":0,"other":0}')`,
    );
    assert.equal(+(await q("select sum(amount) as sum from operational_costs")).sum, 85000);
    assert.equal(+(await q("select count(*) n from operational_costs")).n, 2);
    await as(other);
    assert.equal(+(await q("select count(*) n from items")).n, 0);
    await as(a);
    await q(`select issue_shipment(1,'SJ1',current_date - 1,${routeSql})`);
    assert.equal(+(await q("select count(*) n from delivery_order_items")).n, 2);
    await q("select delivery_step(1,p_receiver=>'Receiver')");
    await as(f);
    assert.equal((await q("select role from profiles where id='" + d + "'")).role, "driver");
    await q("select create_invoice_for_trip(1)");
    assert.equal(+(await q("select sum(subtotal) s from invoice_details")).s, 265000);
    await q("insert into payments(invoice_id,amount_paid) values(1,150000)");
    assert.equal((await q("select payment_status from invoices")).payment_status, "partial");
    await assert.rejects(q("insert into payments(invoice_id,amount_paid) values(1,115001)"), /melebihi/);
    await q("insert into payments(invoice_id,amount_paid) values(1,115000)");
    assert.equal((await q("select payment_status from invoices")).payment_status, "paid");
    console.log("PASS daily costs, domain policy, SJ, invoice detail, payments");
  } finally {
    await db.close();
  }
});
test("Vehicles: admin edits, active-only driver access, stale trip rejection and history", async () => {
  const db = new PGlite({ extensions: { pgcrypto, btree_gist } });
  try {
    const admin = "00000000-0000-4000-a000-000000000001";
    const driver = "00000000-0000-4000-a000-000000000002";
    const finance = "00000000-0000-4000-a000-000000000003";
    const login = (id) => db.exec("set test.uid='" + id + "'");
    const read = async (s) => (await db.query(s)).rows;
    await db.exec(`create role authenticated; create schema auth;
      create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb);
      create function auth.uid() returns uuid language sql stable as $$ select current_setting('test.uid',true)::uuid $$;`);
    for (const f of fs.readdirSync("supabase/migrations").filter((name)=>name<"20261219").sort() /* pre-proof API upgrade fixture; final schema in security-workflow */)
      await db.exec(fs.readFileSync("supabase/migrations/" + f, "utf8"));
    await db.exec(`
      grant usage on schema auth,public to authenticated;
      grant select on trips to authenticated;
      grant delete on vehicles to authenticated;
      insert into auth.users values ('${admin}','admin@asta-sinergy.com','{}'),
        ('${driver}','driver@asta-sinergy.com','{}'),('${finance}','finance@asta-sinergy.com','{}');
      update profiles set role='admin' where id='${admin}';
      update profiles set role='finance' where id='${finance}';
      insert into cities(city_name,province) values ('A','P'),('B','P');
      insert into customers(customer_name,city_id) values ('Customer',2),('Sender',1);
      insert into shipping_rates(origin_city_id,destination_city_id,rate_per_kg,effective_date)
        values (1,2,10000,current_date);
      insert into items(item_code,item_name,weight_kg,length_cm,width_cm,height_cm)
        values ('ITEM','Test',1,10,20,30);
      set role authenticated;`);
    await login(admin);
    const add = "insert into vehicles(plate_number) values ('B 1234 ABC')";
    await read(add);
    await assert.rejects(read(add), (e) => e.code === "23505");
    await read("insert into vehicles(plate_number,is_active) values ('B 99', false)");
    await read(
      "update vehicles set vehicle_name='Armada 1', vehicle_type='Boks', capacity_weight_kg=1250.5 where id=1",
    );
    assert.equal((await read("select id from vehicles")).length, 2);
    assert.deepEqual(await read("delete from vehicles where not is_active returning id"), []);
    await login(driver);
    assert.deepEqual(
      await read(
        "select plate_number,vehicle_name,vehicle_type,capacity_weight_kg::float as kg from vehicles",
      ),
      [{ plate_number: "B 1234 ABC", vehicle_name: "Armada 1", vehicle_type: "Boks", kg: 1250.5 }],
    );
    await assert.rejects(
      read("insert into vehicles(plate_number) values ('B 9999')"),
      (e) => e.code === "42501",
    );
    assert.deepEqual(await read("update vehicles set is_active=false returning id"), []);
    const submit = (sj) =>
      read(`select submit_routed_trip('${sj}',current_date,1,${routeSql},'[{"item_id":1,"quantity":1}]')`);
    await submit("SJ-A");
    await login(admin);
    await read("update vehicles set is_active=false where id=1");
    await login(driver);
    assert.deepEqual(await read("select id from vehicles"), []);
    await assert.rejects(submit("SJ-B"), /kendaraan/);
    assert.deepEqual(
      await read(
        "select t.vehicle_id, v.plate_number from trips t left join vehicles v on v.id=t.vehicle_id",
      ),
      [{ vehicle_id: 1, plate_number: null }],
    );
    await login(finance);
    assert.equal(
      (await read("select v.plate_number from trips t join vehicles v on v.id=t.vehicle_id"))[0].plate_number,
      "B 1234 ABC",
    );
    assert.deepEqual(await read("update vehicles set is_active=true returning id"), []);
    await login(admin);
    await read("update vehicles set is_active=true where id=1");
    await login(driver);
    await submit("SJ-B");
    assert.equal((await read("select id from trips")).length, 2);
    await db.exec(
      `reset role; update profiles set is_active=false where id='${driver}'; set role authenticated;`,
    );
    assert.deepEqual(await read("select id from vehicles"), []);
  } finally {
    await db.close();
  }
});
test("Driver portal: isolated drivers, pending-only & mixed SJs, snapshot pricing and daily notes", async () => {
  const db = new PGlite({ extensions: { pgcrypto, btree_gist } });
  try {
    const driver = (n) => "00000000-0000-4000-a000-00000000000" + n;
    const login = async (n) => db.exec("set test.uid='" + driver(n) + "'");
    const sql = async (s) => (await db.query(s)).rows;
    const value = async (s) => Object.values((await sql(s))[0])[0];
    await db.exec(
      "create role authenticated; create role anon; create schema auth;create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb,email_confirmed_at timestamptz default now(),banned_until timestamptz,deleted_at timestamptz);create function auth.uid() returns uuid language sql stable as $$ select current_setting('test.uid',true)::uuid $$;",
    );
    for (const f of fs.readdirSync("supabase/migrations").filter((name)=>name<"20261219").sort() /* pre-proof API upgrade fixture; final schema in security-workflow */)
      await db.exec(fs.readFileSync("supabase/migrations/" + f, "utf8"));
    await db.exec(`
   grant usage on schema auth,public to authenticated;
   grant select,insert,update,delete on all tables in schema public to authenticated;
   grant usage,select on all sequences in schema public to authenticated;
   insert into auth.users(id,email) values ('${driver(1)}','driver1@asta-sinergy.com'),('${driver(2)}','driver2@asta-sinergy.com'),('${driver(3)}','driver3@asta-sinergy.com'),('${driver(4)}','staff@asta-sinergy.com');
   update profiles set role='admin' where id='${driver(4)}';
   insert into cities(city_name,province)values('A','Jawa'),('B','Jawa');
   insert into shipping_rates(origin_city_id,destination_city_id,rate_per_kg,effective_date) values(1,2,10000,current_date);
   insert into customers(customer_name,city_id) values('RS A',2),('Sender',1);
   insert into vehicles(plate_number)values('B 1234');
   insert into items(item_code,item_name,weight_kg,length_cm,width_cm,height_cm)values('T','Test',5,10,10,10);
 `);
    const sync = fs.readFileSync("supabase/sync-driver-profiles.sql", "utf8");
    await db.exec(sync);
    await db.exec(sync);
    assert.equal(
      await value(
        "select count(*)::int from profiles where full_name like 'Driver %' and role='driver' and is_active",
      ),
      3,
    );
    await db.exec("set role authenticated");
    await login(1);
    const mixed = `select submit_routed_trip('SJ-001',current_date,1,${routeSql},'[{"item_id":1,"quantity":2},{"manual_name":"X","quantity":1,"notes":"box"}]')`;
    const first = await value(mixed);
    assert.equal(first, 1);
    await assert.rejects(sql(mixed), /sudah dipakai/);
    assert.equal(await value("select count(*)::int from trips"), 1);
    assert.equal(await value("select driver_notes from pending_items"), "box");
    assert.equal(await value("select quantity from delivery_order_items"), 2);
    assert.equal(await value("select status from delivery_orders"), "draft");
    await sql("select save_driver_expenses(current_date,100,10,30,'first')");
    await sql("select save_driver_expenses(current_date,120,10,30,'edited')");
    assert.equal(+(await value("select sum(amount) from operational_costs")), 160);
    assert.equal(await value("select min(day_note) from operational_costs"), "edited");
    await assert.rejects(sql("select review_pending_item(1,'rejected','no')"), /ditolak/);
    await assert.rejects(sql("select append_priced_item(1,1,50)"), (e) => e.code === "42501");
    await assert.rejects(
      sql("insert into items(item_code,item_name)values('ZZ','BAD')"),
      (e) => e.code === "42501",
    );
    for (const table of ["items", "customers", "cities", "shipping_rates"]) {
      assert.equal((await sql("update " + table + " set is_active=false returning id")).length, 0);
      assert.equal((await sql("delete from " + table + " returning id")).length, 0);
    }
    await login(2);
    for (const table of [
      "trips",
      "trip_items",
      "delivery_orders",
      "delivery_order_items",
      "operational_costs",
      "pending_items",
      "pending_item_reviews",
      "invoices",
      "payments",
    ]) {
      assert.equal(await value("select count(*)::int from " + table), 0, table);
    }
    await assert.rejects(
      sql(
        `select create_trip_with_items('BAD',1,1,1,2,current_date,'[{"item_id":1,"quantity":1}]','${driver(1)}')`,
      ),
      (e) => e.code === "42501",
    );
    const second = await value(
      `select submit_routed_trip('SJ-002',current_date,1,${routeSql},'[{"manual_name":"Y","quantity":4}]')`,
    );
    assert.equal(await value("select count(*)::int from trip_items"), 0);
    const pending = await value("select id from pending_items");
    await login(4);
    await assert.rejects(sql(`select issue_shipment(1,'SJ-001',current_date,${routeSql})`), /verifikasi/);
    await sql("update shipping_rates set rate_per_kg=50000");
    const approve = (id, code) =>
      sql(
        `select approve_measured_item(${id},'{"item_name":"Test","item_code":"${code}","unit":"unit","weight_kg":1,"length_cm":10,"width_cm":10,"height_cm":10}')`,
      );
    await approve(1, "X");
    assert.equal(+(await value("select shipping_cost from trips where id=1")), 110000);
    assert.equal(await value("select count(*)::int from delivery_order_items"), 2);
    await sql(`select issue_shipment(1,'SJ-001',current_date,${routeSql})`);
    await sql("select delivery_step(1,p_receiver=>'Penerima')");
    await sql("select create_invoice_for_trip(1)");
    await sql(`select review_pending_item(${pending},'rejected','Perbaiki')`);
    await login(1);
    assert.equal(await value("select count(*)::int from invoices"), 0);
    await assert.rejects(sql(`select retry_driver_item(${pending},'Y',4,'ok')`), /tidak dapat/);
    await login(2);
    const retry = `select retry_driver_item(${pending},'Y',4,'ok')`;
    await sql(retry);
    await assert.rejects(sql(retry), (e) => e.code === "23505");
    const next = await value("select id from pending_items where status='pending'");
    await login(4);
    await approve(next, "Y");
    assert.equal(+(await value("select shipping_cost from trips where id=" + second)), 40000);
    assert.equal(await value("select count(*)::int from delivery_order_items"), 3);
    await sql("update profiles set is_active=false where id='" + driver(2) + "'");
    await login(2);
    await assert.rejects(sql("select save_driver_expenses(current_date,1,2,3,'')"), /ditolak/);
    assert.equal(await value("select count(*)::int from trips"), 0);
  } finally {
    await db.close();
  }
});
