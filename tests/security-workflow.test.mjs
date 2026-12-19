import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { btree_gist } from "@electric-sql/pglite/contrib/btree_gist";
test("Final RLS and Storage contracts, driver handover, invoice actor and payment", async () => {
  const db = new PGlite({ extensions: { pgcrypto, btree_gist } });
  const uid = (n) => "00000000-0000-4000-a000-00000000000" + n;
  const login = (n) => db.exec("set test.uid='" + uid(n) + "'");
  const query = async (sql, args = []) => (await db.query(sql, args)).rows;
  const one = async (sql, args = []) => Object.values((await query(sql, args))[0])[0];
  const route = { origin: { customerId: 1, cityId: 1 }, destination: { customerId: 2, cityId: 2 } };
  const docs = (id, k) => one("select shipment_document_with_numbers($1,$2)", [id, k]);
  const invoice = (id, author = null, notif = " N-001 ") =>
    one("select issue_invoice($1,$2,'R001',current_date,current_date,$3,$4)", [id, route, notif, author]);
  const issue = (id, notif) =>
    one(
      `select issue_invoice_with_notif(p_trip_id=>$1, p_route=>$2, p_reference=>'R002',
          p_etd=>current_date, p_eta=>null, p_created_by=>'Cetak', p_notif_no=>$3)`,
      [id, route, notif],
    );
  try {
    await db.exec(`create role authenticated; create role anon;create schema auth;
 create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb,email_confirmed_at timestamptz default now(),deleted_at timestamptz,banned_until timestamptz);
 create function auth.uid() returns uuid language sql stable as $$select current_setting('test.uid',true)::uuid$$;`);
    const files = readdirSync("supabase/migrations").sort();
    const apply = (f) => db.exec(readFileSync("supabase/migrations/" + f, "utf8"));
    const next = files.findIndex((f) => f.startsWith("20261219"));
    for (const f of files.slice(0, next)) await apply(f);
    await login(1);
    await db.exec(`grant usage on schema auth,public to authenticated;
 grant select,insert,update,delete on all tables in schema public to authenticated;
 grant usage,select on all sequences in schema public to authenticated;
 insert into auth.users(id,email,raw_user_meta_data) values
 ('${uid(1)}','driver1@asta-sinergy.com','{}'),('${uid(2)}','admin@asta-sinergy.com','{}'),
 ('${uid(3)}','afin@asta-sinergy.com','{}'),('${uid(4)}','finance@asta-sinergy.com','{}');
 update profiles set role='admin' where id='${uid(2)}';
 update profiles set role='finance' where id='${uid(4)}';
 insert into cities(city_name,province) values('Jakarta','DKI'),('Tangerang','Banten'),('Bandung','Jabar');
 insert into customers(customer_name,city_id)values('ID Logistics',1),('RSU FATMAWATI',2);
 insert into shipping_rates(origin_city_id,destination_city_id,rate_per_kg,min_charge,effective_date)
 values(1,2,45000,225000,current_date),(1,3,60000,60000,current_date);
 insert into vehicles(plate_number) values('B 1234 XYZ');
 insert into items(item_code,item_name,weight_kg,length_cm,width_cm,height_cm) values('IT1','Alat',0.5,10,10,10);
 insert into operational_costs(driver_id,cost_type,cost_date,amount) values ('${uid(1)}','fuel',current_date,5500);`);

    await db.exec(`update profiles set role='management' where id='${uid(3)}';
    insert into auth.users(id,email) values ('${uid(5)}','driver2@asta-sinergy.com');
    create schema storage;
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    create table storage.objects(bucket_id text,name text,owner_id text,metadata jsonb,primary key(bucket_id,name));
    alter table storage.objects enable row level security;
    grant usage on schema storage to authenticated;
    grant select,insert,update,delete on storage.objects to authenticated;`);
    // A pre-migration invoice without a notification must remain readable and payable.
    const legacyTrip = async (sj, notif) => {
      await login(1);
      const tripId = await one("select submit_numbered_trip($1,current_date,1,$2,$3,'{}')", [
        sj,
        route,
        JSON.stringify([{ item_id: 1, quantity: 1 }]),
      ]);
      await login(2);
      await one("select issue_numbered_shipment($1,$2,current_date,$3,'{}')", [tripId, sj, route]);
      await one("select delivery_step($1,p_receiver=>'Budi')", [tripId]);
      return [tripId, await invoice(tripId, null, notif)];
    };
    const [legacy, legacyInvoice] = await legacyTrip("SJ-OLD", null);
    const [numbered] = await legacyTrip("SJ-OLD-2", "OLD-008");
    await db.exec("update customers set cost_allocation_number='DEFAULT' where id=2");
    const notifMigration = files.findIndex((f) => f.endsWith("_invoice_notif_no.sql"));
    assert.ok(notifMigration > next);
    for (const f of files.slice(next, notifMigration)) await apply(f);
    const original = () => query("select id,xmin::text,notif_number,total_amount from invoices order by id");
    const before = await original();
    await apply(files[notifMigration]);
    await apply(files[notifMigration]);
    assert.deepEqual(await original(), before);
    assert.equal(await one("select count(*)::int from invoices where notif_no is not null"), 0);
    for (const f of files.slice(notifMigration + 1)) await apply(f);
    assert.equal(
      await one(`select has_function_privilege('anon',
      'public.issue_invoice_with_notif(bigint,jsonb,text,date,date,text,text)','execute')`),
      false,
    );
    assert.equal(await one("select public from storage.buckets"), false);
    assert.equal(
      await one(
        "select count(*)::int from pg_policies where schemaname='public' and (qual='true' or with_check='true')",
      ),
      0,
    );
    assert.equal(
      await one("select count(*)::int from pg_tables where schemaname='public' and not rowsecurity"),
      0,
    );
    await db.exec("set role authenticated");
    await login(1);
    const photo = (kind, n = 1) => uid(n) + "/" + kind + "/00000000-0000-4000-a000-000000000001.jpg";
    const upload = (name) =>
      query(
        `insert into storage.objects values('shipment-proofs',$1,auth.uid()::text,'{"size":123,"mimetype":"image/jpeg"}')`,
        [name],
      );
    const numbers = { delivery_number: " DN01 ", cost_allocation_number: " CC2 " };
    const submit = (
      nums,
      key = photo("sj"),
      sj = null,
      items = [{ item_id: 1, quantity: 1, shipping_cost: 1 }],
    ) =>
      one("select register_driver_trip($1,current_date,1,$2,$3::jsonb,$4,$5)", [
        sj,
        route,
        JSON.stringify(items),
        nums,
        key,
      ]);
    const complete = (id, name = "Budi", proof = photo("handover")) =>
      one("select complete_driver_trip($1,$2,$3)", [id, name, proof]);
    await assert.rejects(upload(photo("sj", 5)), /row-level security/);
    await upload(photo("sj"));
    await assert.rejects(submit({ ...numbers, delivery_number: " " }), /tidak lengkap/);
    await assert.rejects(submit({ ...numbers, cost_allocation_number: 12 }), /tidak lengkap/);
    await assert.rejects(submit({ ...numbers, cost_allocation_number: "x".repeat(101) }), /100 karakter/);
    await assert.rejects(
      one("select submit_numbered_trip('1',current_date,1,$1,'[]','{}')", [route]),
      /permission denied/,
    );
    assert.equal(await one("select count(*)::int from search_items('Alat',true)"), 1);
    await one("select save_driver_expenses(current_date,5000,0,0,null)");
    assert.equal(await one("select sum(amount)::int from operational_costs"), 5000);
    await assert.rejects(
      query("insert into items(item_code,item_name) values ('FAKE','FAKE')"),
      /row-level security/,
    );
    const id = await submit({ ...numbers, cost_allocation_number: null });
    assert.equal(await one("select count(*)::int from storage.objects"), 1);
    for (const table of [
      "trips",
      "trip_items",
      "delivery_orders",
      "shipping_rates",
      "invoices",
      "payments",
      "audit_log",
      "trip_cost_allocations",
    ])
      assert.equal(await one("select count(*)::int from " + table), 0, table);
    const history = () => one("select driver_trip_history()");
    const [trip] = await history();
    assert.equal(trip.delivery_orders.delivery_number, "DN01");
    assert.equal(trip.delivery_orders.sj_number, null);
    assert.equal(trip.delivery_orders.cost_allocation_number, null);
    assert.match(trip.trip_number, /^TR-ASI-\d+$/);
    assert.equal(trip.trip_items.length, 1);
    assert.doesNotMatch(JSON.stringify(trip), /shipping_cost|rate_per_kg|min_charge|225000|45000/);
    assert.equal(await docs(id, "sj"), null);
    await assert.rejects(complete(id), /Foto/);
    await upload(photo("handover"));
    await assert.rejects(complete(id, "  "), /penerima/);
    await login(5);
    assert.deepEqual(await history(), []);
    assert.equal(await one("select trip_photo_path($1,'sj')", [id]), null);
    assert.equal(await one("select count(*)::int from storage.objects"), 0);
    await assert.rejects(complete(id), /tidak aktif/);
    await login(1);
    await complete(id);
    await assert.rejects(issue(id, "DRIVER"), /Akses/);
    await assert.rejects(complete(id), /tidak aktif/);
    assert.equal((await history())[0].status, "completed");
    const second = await submit({ delivery_number: "DN02" }, null, null, [
      { manual_name: "New item", quantity: 2 },
    ]);
    assert.notEqual((await history())[0].trip_number, trip.trip_number);
    assert.equal((await history())[0].delivery_orders.cost_allocation_number, null);
    const oldClient = await submit(numbers, null, "SJ-2");
    await assert.rejects(complete(second), /verifikasi/);
    await login(2);
    const pending = await one("select id from pending_items where trip_id=$1", [second]);
    await one("select approve_measured_item($1,$2,null)", [
      pending,
      {
        item_code: "IT2",
        item_name: "Alat",
        weight_kg: 0.5,
        length_cm: 10,
        width_cm: 10,
        height_cm: 10,
        unit: "pcs",
      },
    ]);
    assert.equal(await one("select shipping_cost::int from trips where id=$1", [id]), 225000);
    assert.equal(await one("select completed_by from delivery_orders where trip_id=$1", [id]), uid(1));
    await assert.rejects(query("update profiles set role='admin'"), /permission denied/);
    await assert.rejects(query("update trips set shipping_cost=1"), /permission denied/);
    await assert.rejects(
      one("select edit_shipment_numbers($1,$2)", [id, { delivery_number: " " }]),
      /client_delivery_complete/,
    );
    await one("select issue_numbered_shipment($1,null,current_date,$2,$3)", [
      second,
      route,
      { delivery_number: "DN02", cost_allocation_number: "  " },
    ]);
    assert.deepEqual(
      await query("select sj_number, cost_allocation_number from delivery_orders where trip_id=$1", [second]),
      [{ sj_number: null, cost_allocation_number: null }],
    );
    await one("select issue_numbered_shipment($1,null,current_date,$2,$3)", [oldClient, route, numbers]);
    assert.equal(await one("select sj_number from delivery_orders where trip_id=$1", [oldClient]), "SJ-2");
    assert.equal(await one("select status from trips where id=$1", [second]), "on_delivery");
    await assert.rejects(one("select delivery_step($1,p_receiver=>'Budi')", [second]), /permission denied/);
    await assert.rejects(
      one("select issue_invoice_with_notif($1,$2,null,current_date,null)", [id, route]),
      /Notif Number/,
    );
    for (const blank of [null, "", "  \t ", "\u00a0"]) {
      await assert.rejects(invoice(id, "Cetak", blank), /Notif Number/);
      await assert.rejects(issue(id, blank), { code: "AN001", message: "Notif Number wajib diisi." });
    }
    for (const invalid of ["n".repeat(101), "N\n002"])
      await assert.rejects(issue(id, invalid), { code: "AN002" });
    assert.equal(await docs(id, "invoice"), null);
    const { invoice_id: inv, notif_no } = await issue(id, "  0007/NT  ");
    assert.equal(notif_no, "0007/NT");
    assert.equal(await one("select notif_no from invoices where id=$1", [inv]), notif_no);
    await assert.rejects(issue(id, "REPLACE"), /sudah memiliki invoice/);
    assert.equal(await one("select created_by_user_id from invoices where id=$1", [inv]), uid(2));
    const bill = await docs(id, "invoice");
    assert.equal(bill.invoice.author, "Cetak");
    assert.equal(bill.notif_no, notif_no);
    assert.equal(bill.notification, notif_no);
    assert.equal((await docs(numbered, "invoice")).notif_no, "OLD-008");
    assert.equal(bill.costAllocationNumber, null);
    assert.equal(bill.deliveryNumber, "DN01");
    await login(4);
    assert.equal(await one("select count(*)::int from storage.objects"), 2);
    await login(1);
    const nextPhoto = photo("handover").replace("001.jpg", "002.jpg");
    await upload(nextPhoto);
    await complete(oldClient, "Budi", nextPhoto);
    await login(4);
    assert.equal((await issue(oldClient, "FIN-01")).notif_no, "FIN-01");
    assert.equal((await docs(oldClient, "invoice")).notif_no, "FIN-01");
    await assert.rejects(
      query("insert into payments(invoice_id,amount_paid) values ($1,1)", [inv]),
      /permission denied/,
    );
    await one("select record_payment($1,current_date,225000,'Bank',null)", [inv]);
    assert.equal(await one("select payment_status from invoices where id=$1", [inv]), "paid");
    await one("select record_payment($1,current_date,225000,'Bank',null)", [legacyInvoice]);
    const oldBill = await docs(legacy, "invoice");
    assert.equal(oldBill.sj, "SJ-OLD");
    assert.equal(oldBill.notification, null);
    assert.equal(oldBill.notif_no, null);
    await assert.rejects(one("select record_payment($1,current_date,10,'Bank',null)", [inv]), /melebihi/);
    await login(3);
    assert.equal(await one("select count(*)::int from storage.objects"), 3);
    assert.equal(await one("select count(*)::int from invoices"), 4);
    assert.equal((await docs(id, "invoice")).notif_no, notif_no);
    await assert.rejects(issue(second, "READONLY"), /Akses/);
    await assert.rejects(query("update invoices set notif_no='CHANGED'"), /permission denied/);
    assert.ok(await one("select count(*)::int from audit_log"));
    await assert.rejects(query("update invoices set total_amount=1"), /permission denied/);
    await assert.rejects(query("insert into cities(city_name) values ('test')"), /row-level security/);
    await assert.rejects(invoice(second), /Akses/);
    await assert.rejects(upload(photo("sj", 3)), /row-level security/);
    await login(1);
    assert.equal(await docs(id, "invoice"), null);
    await db.exec(
      "reset role;update profiles set is_active=false where id='" + uid(1) + "'; set role authenticated",
    );
    assert.deepEqual(await history(), []);
  } finally {
    await db.close();
  }
});
