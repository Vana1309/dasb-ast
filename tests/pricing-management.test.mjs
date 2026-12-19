import { test } from "node:test";
import { createClient } from "@supabase/supabase-js";
import { setupManagement } from "../scripts/setup-management.mjs";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { btree_gist } from "@electric-sql/pglite/contrib/btree_gist";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { renderDocument } from "../src/features/documents/render.ts";
import {
  calculateTripPricing,
  calculateShippingLine,
  routeMinimumKg,
} from "../src/features/trips/shipping-calculation.ts";
import { dailySummary } from "../src/features/costs/prorata.ts";
import {
  executiveReport,
  filterAudit,
  auditCsv,
  breakEven,
  dateWindows,
} from "../src/features/management/metrics.ts";
import { account, allowed, homeFor } from "../src/lib/supabase/admin-access.ts";

const cases = [
  ["below minimum", 0.5, 0.2, 225000, 5, 225000, true],
  ["exact minimum", 5, 0.2, 225000, 5, 225000, false],
  ["above minimum", 6.5, 5, 225000, 6.5, 292500, false],
  ["higher volumetric below minimum", 0.5, 2, 225000, 5, 225000, true],
  ["higher volumetric over minimum", 1, 7, 225000, 7, 315000, false],
  ["zero minimum", 0.5, 0.2, 0, 0.5, 22500, false],
  ["missing minimum", 0.5, 0.2, null, 0.5, 22500, false],
];
for (const [title, actual, vol, minimum, billed, total, applied] of cases)
  test("Jakarta to Tangerang: " + title, () => {
    const line = calculateShippingLine(
      { weightKg: actual, lengthCm: 10, widthCm: 10, heightCm: vol * 50, quantity: 1 },
      45000,
      minimum,
    );
    assert.equal(line.volumetricWeightKg, vol);
    assert.equal(line.chargeableWeightKg, billed);
    assert.equal(line.shippingCost, total);
    const p = calculateTripPricing([line], 45000, minimum);
    assert.equal(p.minKg, minimum ? 5 : 0);
    assert.equal(p.minimumApplied, applied);
    assert.equal(p.total, total);
  });
test("Single floor, zero rate, manual-only draft and repeating decimals", () => {
  const line = { totalWeightKg: 0.5, volumetricWeightKg: 0.2 };
  assert.equal(calculateTripPricing([line, line], 45000, 225000).total, 225000);
  for (const rate of [0, -2]) {
    assert.equal(routeMinimumKg(rate, 225000), 0);
    assert.equal(calculateTripPricing([line], rate, 225000).total, 225000);
  }
  const draft = calculateTripPricing([], 45000, 225000);
  assert.equal(draft.total, 0);
  assert.equal(draft.billedKg, 0);
  assert.equal(draft.minKg, 5);
  assert.equal(draft.minimumApplied, false);
  assert.equal(calculateTripPricing([line], 300000, 500000).total, 500000);
  assert.equal(calculateTripPricing([line], 300000, 500000).minKg, 1.666667);
});

test("Executive metrics preserve daily shares, dates, loss, CSV safety and BEP", () => {
  const base = {
    trip_date: "2026-12-03",
    driver_id: "a",
    profiles: { full_name: "Driver 1" },
    status: "completed",
    trip_number: "TR-001",
    shipping_cost:300, chargeable_weight_kg:2,
    vehicle_id: 1,
    total_volume_m3: 0.02,
    customer_id: 1,
    trip_items: [{ quantity: 4 }],
    customers: { customer_name: "=RS A" },
    invoices: { invoice_number: "INV-1", total_amount: 300 },
  };
  const trips = [
    { ...base, id: 1 },
    { ...base, id: 2, invoices: null },
    { ...base, id: 3, status: "cancelled" },
  ];
  const days = dailySummary(
    [
      { ...base, cost_date: base.trip_date, cost_type: "fuel", amount: 100.01 },
      { ...base, cost_date: "2026-12-10", cost_type: "toll", amount: 400 },
    ],
    trips,
  );
  const month = executiveReport(trips, days, "2026-12", "Bulanan", 0);
  assert.equal(month.profit, -200.01);
  assert.equal(month.unallocated, 400);
  assert.equal(month.rows.length, 2);
  assert.equal(month.units, 8);
  assert.equal(month.customers[0].count, 2);
  assert.equal(month.fleet.get(1).monthlyProfit, 199.99);
  assert.equal(
    month.chart.reduce((s, c) => s + c.profit, 0),
    -200.01,
  );
  const audit = filterAudit(month.rows, "a", "inv-1");
  assert.equal(audit.length, 1);
  assert.equal(audit[0].share, 50.01);
  assert.ok(auditCsv(audit).includes("'=RS A"));
  assert.equal(executiveReport(trips, days, "2026-12", "Harian", 2).profit, 199.99);
  assert.equal(executiveReport(trips, days, "2026-12", "Mingguan", 0).profit, 199.99);
  assert.equal(dateWindows("2028-02", "Harian").length, 29);
  assert.equal(breakEven(900, 300, 100).months, 6);
  assert.equal(breakEven(100, 200, 0).months, 0);
  assert.equal(breakEven(900, 300, -5).months, null);
});
test("Management setup creates verified Auth once and links the same active UUID", async () => {
  const email = "afin@asta-sinergy.com";
  let user;
  let creates = 0;
  let prompts = 0;
  const db = createClient("https://example.invalid", "test", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: async (input, init) => {
        const { pathname, searchParams } = new URL(input);
        const method = init.method;
        if (pathname === "/auth/v1/admin/users") {
          if (method === "GET") return Response.json({ users: user ? [user] : [] });
          assert.equal(method, "POST");
          const details = JSON.parse(init.body);
          assert.equal(details.email, email);
          assert.equal(details.email_confirm, true);
          assert.ok(details.password);
          creates++;
          user = { id: "u1", email, email_confirmed_at: new Date().toISOString() };
          return Response.json(user);
        }
        assert.equal(pathname, "/rest/v1/profiles");
        if (method === "GET") return Response.json([]);
        const body = JSON.parse(init.body);
        assert.equal(body.role, "management");
        if (method === "POST") {
          assert.equal(body.id, user.id);
          assert.equal(body.is_active, true);
          assert.match(new Headers(init.headers).get("prefer"), /ignore-duplicates/);
          return new Response(null, { status: 201 });
        }
        assert.equal(method, "PATCH");
        assert.equal(searchParams.get("id"), "eq." + user.id);
        assert.equal(searchParams.get("is_active"), "eq.true");
        assert.equal(searchParams.get("role"), "in.(driver,management)");
        return Response.json([{ id: user.id, role: body.role, is_active: true }]);
      },
    },
  });
  await assert.rejects(setupManagement(db, async () => ""), /kosong/);
  const ask = async () => { prompts++; return "fixture-only"; };
  assert.deepEqual(await setupManagement(db, ask), { created: true });
  assert.deepEqual(await setupManagement(db, ask), { created: false });
  assert.equal(creates, 1);
  assert.equal(prompts, 2);
  user.email_confirmed_at = null;
  await assert.rejects(setupManagement(db, ask), /verifikasi email/);
});

test("Only active verified management profile may open /management", async () => {
  assert.equal(homeFor("management"), "/management");
  assert(allowed("management", "/management"));
  for (const p of ["/", "/master-data", "/approvals", "/trips", "/driver", "/costs"])
    assert(!allowed("management", p));
  for (const r of ["driver", "finance", "admin"]) assert(!allowed(r, "/management"));
  const db = {
    from: () => ({
      select: () => ({
        eq: () => ({ maybeSingle: async () => ({ data: { role: "management", is_active: true } }) }),
      }),
    }),
  };
  const user = { email: "afin@asta-sinergy.com", email_confirmed_at: "2026-12-17" };
  assert.equal((await account(db, user)).role, "management");
  assert.equal((await account(db, { ...user, email: "driver@asta-sinergy.com" })).denied, "role");
  assert.equal((await account(db, { ...user, email_confirmed_at: null })).denied, "role");
  db.from = () => ({
    select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { role: "driver", is_active: true } }) }) }),
  });
  assert.equal((await account(db, user)).denied, "management");
  assert.equal((await account(db, { ...user, email: "driver1@asta-sinergy.com" })).role, "driver");
});

test("Database pricing lifecycle, historical invoices, approval, route changes, A4 and management read-only RLS", async () => {
  const db = new PGlite({ extensions: { pgcrypto, btree_gist } });
  const uid = (n) => "00000000-0000-4000-a000-00000000000" + n;
  const login = (n) => db.exec("set test.uid='" + uid(n) + "'");
  const query = async (sql, args = []) => (await db.query(sql, args)).rows;
  const one = async (sql, args = []) => Object.values((await query(sql, args))[0])[0];
  const route = { origin: { customerId: 1, cityId: 1 }, destination: { customerId: 2, cityId: 2 } };
  const docs = (id, k) => one("select shipment_document_with_numbers($1,$2)", [id, k]);
  const submit = (sj, items = [{ item_id: 1, quantity: 1 }]) =>
    one("select submit_numbered_trip($1,current_date,1,$2,$3,'{}')", [sj, route, items]);
  const send = (id, sj, r = route) =>
    one("select issue_numbered_shipment($1,$2,current_date,$3,'{}')", [id, sj, r]);
  const done = (id) => one("select delivery_step($1,p_receiver=>'Andi')", [id]);
  const invoice = (id, author = null) =>
    one("select issue_invoice($1,$2,'R001',current_date,current_date,' N-001 ',$3)", [id, route, author]);
  try {
    await db.exec(`create role authenticated; create role anon;create schema auth;
 create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb,email_confirmed_at timestamptz default now(),deleted_at timestamptz,banned_until timestamptz);
 create function auth.uid() returns uuid language sql stable as $$select current_setting('test.uid',true)::uuid$$;`);
    const files = readdirSync("supabase/migrations").filter((name)=>name<"20261219").sort() /* pre-proof API upgrade fixture; final schema in security-workflow */;
    const apply = (f) => db.exec(readFileSync("supabase/migrations/" + f, "utf8"));
    const next = files.findIndex((f) => f.endsWith("route_minimum_pricing.sql"));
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
    const legacy = await submit("OLD"),
      open = await submit("OPEN");
    await login(2);
    await send(legacy, "OLD");
    await done(legacy);
    await one("select reconcile_shipment($1,$2,null,current_date,null)", [legacy, route]);
    for (const f of files.slice(next)) await apply(f);
    const sync = async () => (await db.exec(readFileSync("supabase/sync-management.sql", "utf8"))).at(-1).rows[0];
    assert.equal((await sync()).role, "management");
    await db.exec(`update auth.users set email='old@example.invalid' where id='${uid(3)}'`);
    assert.match((await sync()).hasil, /Akun Auth belum ada/);
    await db.exec(`update auth.users set email='afin@asta-sinergy.com' where id='${uid(3)}';
      update profiles set role='driver', is_active=false where id='${uid(3)}'`);
    assert.equal((await sync()).role, "driver");
    await db.exec(`update profiles set is_active=true where id='${uid(3)}'`);
    const linked = await sync();
    assert.equal(linked.role, "management");
    assert.equal(linked.profile_id, uid(3));
    await db.exec("set role authenticated");
    const old = await docs(legacy, "invoice");
    assert.equal(old.invoice.total, 22500);
    assert.equal(old.pricing.minimum, null);
    assert.match(old.invoice.number, /^INV\/ASTA/);
    assert.equal(+(await one("select shipping_cost from trips where id=$1", [open])), 22500);
    await assert.rejects(one("select reprice_trip($1,45000,100)", [open]), /berubah/);
    await one("select reprice_trip($1,45000,225000)", [open]);
    assert.equal(+(await one("select shipping_cost from trips where id=$1", [open])), 225000);
    await assert.rejects(one("select reprice_trip($1,45000,225000)", [legacy]), /invoice/);
    for (const [, a, v, min, billed, total, applied] of cases) {
      const q = (
        await query("select * from asta_private.route_price($1,45000,$2)", [Math.max(a, v), min])
      )[0];
      assert.equal(+q.billed_kg, billed);
      assert.equal(+q.amount, total);
      assert.equal(q.applied, applied);
    }
    assert.equal(+(await one("select amount from asta_private.route_price(0.5,0,225000)")), 225000);
    await login(1);
    const tiny = await submit("SJ-A");
    const change = await submit("SJ-B");
    const mixed = await submit("SJ-C", [
      { item_id: 1, quantity: 1 },
      { item_id: 1, quantity: 1 },
      { manual_name: "Benda", quantity: 1 },
    ]);
    const draft = await submit("SJ-D", [{ manual_name: "Alat baru", quantity: 1 }]);
    const draftPrice = (await query(
      "select min_chargeable_kg,chargeable_weight_kg,shipping_cost,minimum_applied from trips where id=$1",
      [draft],
    ))[0];
    assert.equal(+draftPrice.min_chargeable_kg, 5);
    assert.equal(+draftPrice.chargeable_weight_kg, 0);
    assert.equal(+draftPrice.shipping_cost, 0);
    assert.equal(draftPrice.minimum_applied, false);
    await assert.rejects(one("select reprice_trip($1,45000,225000)", [tiny]), /admin/);
    await login(2);
    await db.exec("update shipping_rates set min_charge=900000 where id=1");
    await one("select approve_measured_item(1,$1)", [
      {
        item_code: "IT2",
        item_name: "Benda",
        unit: "pcs",
        weight_kg: 0.5,
        length_cm: 10,
        width_cm: 10,
        height_cm: 10,
      },
    ]);
    const totals = (
      await query(
        "select sum(chargeable_weight_kg) kg,sum(shipping_cost) cost from trip_items where trip_id=$1",
        [mixed],
      )
    )[0];
    assert.equal(+totals.kg, 5);
    assert.equal(+totals.cost, 225000);
    await send(change, "SJ-B", { ...route, destination: { customerId: 2, cityId: 3 } });
    assert.equal((await docs(change, "sj")).pricing.total, 60000);
    await send(tiny, "SJ-A");
    await done(tiny);
    await send(open, "OPEN");
    await done(open);
    await assert.rejects(invoice(open, "x".repeat(101)), /100 karakter/);
    assert.equal(await one("select count(*)::int from invoices where trip_id=$1", [open]), 0);
    await invoice(open, "   ");
    assert.equal((await docs(open, "invoice")).invoice.author, null);
    await login(4);
    await invoice(tiny, "   Dewi Lestari   ");
    const bill = await docs(tiny, "invoice");
    assert.equal(bill.notification, "N-001");
    assert.equal(bill.invoice.author, "Dewi Lestari");
    assert.match(bill.invoice.number, /^INV\/ASI\/[IVX]+\/\d{4,}$/);
    assert.equal(bill.invoice.total, 225000);
    assert.equal(bill.lines[0].subtotal, 225000);
    assert.equal(bill.lines[0].charge, 5);
    await login(3);
    assert.equal(await one("select public.current_role()"), "management");
    assert.equal(await one("select count(*)::int from trips"), 6);
    assert.equal(await one("select count(*)::int from operational_costs"), 1);
    assert.equal(await one("select count(*)::int from invoices"), 3);
    assert.equal(await one("select count(*)::int from invoice_details"), 3);
    assert.equal(await one("select count(*)::int from profiles"), 4);
    assert.deepEqual(await query("update trips set shipping_cost=1 returning id"), []);
    assert.deepEqual(await query("delete from invoices returning id"), []);
    await assert.rejects(
      query("insert into payments(invoice_id,amount_paid,payment_date)values(1,1,current_date)"),
      (e) => e.code === "42501" || (e.code === "P0001" && e.message === "Invoice tidak tersedia"),
    );
    assert.equal(await one("select count(*)::int from payments"), 0);
    await assert.rejects(one("select reprice_trip($1,45000,900000)", [open]), /admin/);
    await assert.rejects(invoice(open), /ditolak/);
    await assert.rejects(submit("BLOCK"), /driver/);
    for (const kind of ["sj", "invoice"]) {
      const doc = await docs(tiny, kind);
      assert.deepEqual(doc.pricing, {
        rate: 45000,
        minimum: 225000,
        minKg: 5,
        cargoKg: 0.5,
        billedKg: 5,
        minimumApplied: true,
        total: 225000,
      });
      const task = getDocument({ data: new Uint8Array(await renderDocument(doc, "0000")) });
      const pdf = await task.promise;
      const text = (await (await pdf.getPage(1)).getTextContent()).items
        .map((i) => i.str)
        .join(" ")
        .replace(/\s+/g, " ");
      for (const phrase of ["225.000", "45.000", "5 kg"])
        assert.ok(text.includes(phrase), phrase + " " + text.slice(0, 340));
      if (kind === "invoice") {
        assert.match(text, /ID Logistics - RSU FATMAWATI/);
        assert.match(text, /Created by : Dewi Lestari/);
        assert.match(text, /DO No\. SJ-A/);
        assert.doesNotMatch(text.split("DETAIL OF CHARGES")[1], /Minimum rute|Berat minimum|Tarif\/kg|No\. SJ/);
      } else assert.match(text, /Minimum rute diterapkan/);
      await task.destroy();
    }
    assert.equal((await docs(legacy, "invoice")).invoice.total, 22500);
  } finally {
    await db.close();
  }
});
