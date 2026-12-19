import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { btree_gist } from "@electric-sql/pglite/contrib/btree_gist";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { renderDocument } from "../src/features/documents/render.ts";
import { readInvoiceDownload } from "../src/features/documents/invoice-file.ts";
import { customerStop, validRoute } from "../src/features/trips/route-model.ts";
import { allowed } from "../src/lib/supabase/admin-access.ts";
import { readNotifNumber } from "../src/features/trips/invoice-notif.ts";

test("Notif Number requires one nonblank line and preserves leading zeroes", () => {
  const form = new FormData();
  assert.throws(() => readNotifNumber(form), /Notif Number wajib diisi/);
  for (const invalid of ["", "   ", "\t", "\u00a0", "N\n123", "x".repeat(101)]) {
    form.set("notif_no", invalid);
    assert.throws(() => readNotifNumber(form), /Notif Number/);
  }
  form.set("notif_no", "  0007/NT  ");
  assert.equal(readNotifNumber(form), "0007/NT");
});

const sender = { id: 1, customer_name: "Pabrik Bekasi", address: "Jl. Gudang", phone: "021", city_id: 1 };
const receiver = { id: 2, customer_name: "RS Bandung", address: "Jl. Utama", phone: "022", city_id: 2 };
const route = { origin: customerStop(sender), destination: customerStop(receiver) };
test("Customer defaults, branch override and document paths", () => {
  assert.ok(validRoute(route));
  assert.equal(route.destination.cityId, 2);
  assert.equal(route.origin.phone, "021");
  const branch = customerStop(receiver, 3, "Cirebon");
  assert.equal(branch.cityId, 3);
  assert.equal(receiver.city_id, 2);
  assert.equal(validRoute({ ...route, origin: customerStop() }), false);
  assert.equal(validRoute({ ...route, origin: customerStop(sender, 2) }), false);
  assert.equal(allowed("driver", "/api/documents/invoice/1"), false);
  assert.equal(allowed("driver", "/api/documents/sj/1"), false);
  assert.equal(allowed("finance", "/api/documents/invoice/1"), true);
});

test("Two-level route, RLS, atomic changes, immutable history and invoice details", async () => {
  const db = new PGlite({ extensions: { pgcrypto, btree_gist } });
  const query = async (sql, args = []) => (await db.query(sql, args)).rows;
  const one = async (sql, args = []) => Object.values((await query(sql, args))[0])[0];
  const uid = (n) => "00000000-0000-4000-a000-00000000000" + n;
  const login = (n) => db.exec("set test.uid='" + uid(n) + "'");
  try {
    await db.exec(`create role authenticated; create role anon;create schema auth;
    create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb);
    create function auth.uid() returns uuid language sql stable as $$select current_setting('test.uid',true)::uuid$$;`);
    const migrations = readdirSync("supabase/migrations").filter((name)=>name<"20261219").sort() /* pre-proof API upgrade fixture; final schema in security-workflow */;
    const apply = (f) => db.exec(readFileSync("supabase/migrations/" + f, "utf8"));
    const next = migrations.findIndex((f) => f.endsWith("shipment_routes.sql"));
    for (const f of migrations.slice(0, next)) await apply(f);
    await login(1);
    await db.exec(`grant usage on schema auth,public to authenticated;
    grant select,insert,update,delete on all tables in schema public to authenticated;
    grant usage,select on all sequences in schema public to authenticated;
    insert into auth.users values ('${uid(1)}','driver1@asta-sinergy.com','{}'),
      ('${uid(2)}','driver2@asta-sinergy.com','{}'),('${uid(3)}','admin@asta-sinergy.com','{}'),
      ('${uid(4)}','finance@asta-sinergy.com','{}');
    update profiles set role='admin',full_name='Admin 01' where id='${uid(3)}';
    update profiles set role='finance',full_name='Finance 01' where id='${uid(4)}';
    insert into cities(city_name,province)values('Bekasi','Jabar'),('Bandung','Jabar'),('Cirebon','Jabar');
    insert into customers(customer_name,address,phone,city_id)values
      ('Pabrik Bekasi','Jl. Gudang','021',1),('RS Bandung','Jl. Utama','022',2),('Cabang','Alamat 3','023',3);
    insert into shipping_rates(origin_city_id,destination_city_id,rate_per_kg,effective_date)
      values(1,2,10000,current_date),(1,3,15000,current_date);
    insert into vehicles(plate_number) values('B 1234 XYZ');
    insert into items(item_code,item_name,weight_kg,length_cm,width_cm,height_cm) values('IT1','Alat',1,50,40,20);
    select submit_driver_trip('OLD',current_date,1,2,1,2,'[{"item_id":1,"quantity":1}]');`);
    await login(3);
    await db.exec(
      "select delivery_step(1,'OLD',current_date); select delivery_step(1,p_receiver=>'Person');",
    );
    for (const f of migrations.slice(next)) await apply(f);
    await db.exec("set role authenticated");
    const document = (id, kind) => one("select shipment_document_with_numbers($1,$2)", [id, kind]);
    const submit = (r, numbers = {}) =>
      one("select submit_numbered_trip('SJ-02',current_date,1,$1,'[{\"item_id\":1,\"quantity\":2}]',$2)", [
        r,
        numbers,
      ]);
    const issue = (r, numbers = {}) =>
      one("select issue_numbered_shipment(2,'SJ-02',current_date,$1,$2)", [r, numbers]);
    const edit = (nums) => one("select edit_shipment_numbers(2,$1)", [nums]);
    const invoice = (id, r) =>
      one("select reconcile_shipment($1,$2,'RF-25',current_date,current_date+1)", [id, r]);
    assert.match((await document(1, "sj")).origin.name, /tidak tercatat/);
    assert.equal((await document(1, "sj")).deliveryNumber, null);
    await db.exec("update customers set cost_allocation_number='   CA-MASTER  ' where id=2");
    await assert.rejects(invoice(1, {}), /sesuai/);
    await invoice(1, route);
    assert.equal((await document(1, "invoice")).invoice.total, 80000);
    // Legacy invoices can exist without an issued SJ. Never print a draft DO number.
    await db.exec("begin; update delivery_orders set status='draft' where trip_id=1");
    assert.equal(await document(1, "sj"), null);
    assert.equal((await document(1, "invoice")).sj, "—");
    await db.exec("rollback");
    await login(1);
    await assert.rejects(submit({ destination: route.destination }), /customer/);
    await assert.rejects(submit({ ...route, destination: { ...route.destination, cityId: 1 } }), /berbeda/);
    await assert.rejects(
      query("select submit_driver_trip('SKIP',current_date,1,2,1,2,'[]')"),
      (e) => e.code === "42501",
    );
    assert.equal(await submit(route, { delivery_number: "  DN-001  " }), 2);
    assert.deepEqual(
      (await query("select delivery_number,cost_allocation_number from delivery_orders where trip_id=2"))[0],
      { delivery_number: "DN-001", cost_allocation_number: "CA-MASTER" },
    );
    await assert.rejects(edit({ delivery_number: "DRIVER" }), /admin/);
    assert.equal(await document(2, "sj"), null);
    await assert.rejects(issue(route), /admin/);
    await login(3);
    await assert.rejects(issue({ ...route, origin: { ...route.origin, cityId: 3 } }), /Tarif/);
    assert.equal(+(await one("select shipping_cost from trips where id=2")), 160000);
    assert.equal(await document(2, "sj"), null);
    const override = {
      ...route,
      destination: { ...route.destination, cityId: 3, address: "Gudang Timur", phone: "025" },
    };
    await assert.rejects(issue(override, { delivery_number: "X".repeat(101) }), /100 karakter/);
    assert.equal(await one("select status from delivery_orders where trip_id=2"), "draft");
    await issue(override, { delivery_number: "  DN-002\t", cost_allocation_number: " CA-OVERRIDE " });
    assert.equal((await document(2, "sj")).costAllocationNumber, "CA-OVERRIDE");
    assert.equal((await document(2, "sj")).deliveryNumber, "DN-002");
    await edit({ delivery_number: " \t  ", cost_allocation_number: " CA-EDIT  " });
    assert.equal((await document(2, "sj")).deliveryNumber, null);
    assert.equal(await one("select cost_allocation_number from customers where id=2"), "CA-MASTER");
    await assert.rejects(query("update trips set route_snapshot=null where id=2"), /tidak dapat diubah/);
    await assert.rejects(query("update trips set customer_id=3 where id=2"), /tidak dapat diubah/);
    assert.equal(
      await one("select has_function_privilege('anon','public.shipment_document(bigint,text)','execute')"),
      false,
    );
    assert.equal(+(await one("select shipping_cost from trips where id=2")), 240000);
    assert.equal(await one("select address from customers where id=2"), "Jl. Utama");
    await db.exec(
      "update customers set customer_name='Nama berikutnya' where id=2; update vehicles set is_active=false",
    );
    await login(2);
    assert.equal(await document(2, "sj"), null);
    await login(1);
    const sj = await document(2, "sj");
    assert.equal(sj.destination.name, "RS Bandung");
    assert.equal(sj.destination.phone, "025");
    assert.equal(sj.destination.address, "Gudang Timur");
    assert.equal(sj.destination.cityName, "Cirebon");
    assert.equal(sj.vehicle, "B 1234 XYZ");
    assert.equal(sj.lines[0].qty, 2);
    assert.equal(sj.lines[0].rate, undefined);
    await login(3);
    await db.exec("select delivery_step(2,p_receiver=>'Person')");
    await login(4);
    await assert.rejects(invoice(2, route), /sesuai/);
    await invoice(2, override);
    const doc = await document(2, "invoice");
    assert.equal(doc.invoice.author, "Finance 01");
    assert.equal(doc.costAllocationNumber, "CA-EDIT");
    assert.equal(doc.deliveryNumber, null);
    await assert.rejects(edit({ delivery_number: "FINANCE" }), /admin/);
    await login(3);
    await edit({ delivery_number: "  AA-903 " });
    for (const kind of ["sj", "invoice"]) {
      const updated = await document(2, kind);
      assert.equal(updated.deliveryNumber, "AA-903");
      assert.equal(updated.costAllocationNumber, "CA-EDIT");
    }
    assert.equal(doc.invoice.reference, "RF-25");
    assert.equal(doc.invoice.total, 240000);
    assert.equal(doc.lines[0].rate, 15000);
    assert.equal(doc.lines[0].subtotal, 240000);
    assert.equal(doc.lines[0].charge, 16);
    await login(1);
    assert.equal(await document(2, "invoice"), null);
  } finally {
    await db.close();
  }
});

test("Master requests enforce isolation, duplicate checks, atomic review and prompt master availability", async () => {
  const db = new PGlite({ extensions: { pgcrypto, btree_gist } });
  const uid = (n) => "00000000-0000-4000-a000-00000000000" + n;
  const login = (n) => db.exec("set test.uid='" + uid(n) + "'");
  const one = async (sql, args = []) => Object.values((await db.query(sql, args)).rows[0])[0];
  const submit = (kind, details) => one("select submit_master_request($1,$2)", [kind, details]);
  const decide = (id, decision, notes = null, details = {}) =>
    one("select review_master_request($1,$2,$3,$4)", [id, decision, notes, details]);
  const city = { name: "  Kota  Baru ", province: "Jawa Barat", postal_code: "01234" };
  const customer = { name: "RS Sejahtera", phone: "021", address: "Jl. Baru", driver_notes: "Cabang barat" };
  try {
    await db.exec(`create role authenticated; create role anon;create schema auth;
    create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb);
    create function auth.uid() returns uuid language sql stable as $$select current_setting('test.uid',true)::uuid$$;`);
    for (const file of readdirSync("supabase/migrations").filter((name)=>name<"20261219").sort() /* pre-proof API upgrade fixture; final schema in security-workflow */)
      await db.exec(readFileSync("supabase/migrations/" + file, "utf8"));
    await db.exec(`grant usage on schema auth,public to authenticated;
    grant select,insert,update,delete on cities,customers to authenticated;
    insert into auth.users values ('${uid(1)}','driver1@asta-sinergy.com','{}'),
      ('${uid(2)}','driver2@asta-sinergy.com','{}'),('${uid(3)}','admin@asta-sinergy.com','{}'),
      ('${uid(4)}','finance@asta-sinergy.com','{}');
    update profiles set role='admin' where id='${uid(3)}';
    update profiles set role='finance' where id='${uid(4)}';
    insert into cities(city_name,province) values('Bekasi','Jawa Barat');
    insert into customers(customer_name) values('RS Bekasi');
    set role authenticated;`);
    await login(1);
    assert.equal(
      await one("select has_function_privilege('anon','public.submit_master_request(text,jsonb)','execute')"),
      false,
    );
    assert.equal(
      await one("select has_table_privilege('authenticated','public.pending_master_requests','UPDATE')"),
      false,
    );
    await assert.rejects(submit("city", { ...city, province: "  " }), /provinsi/);
    await assert.rejects(submit("city", { ...city, name: " bEkaSI " }), /aktif/);
    await assert.rejects(submit("customer", { name: " RS   BEKASI " }), /aktif/);
    await assert.rejects(submit("customer", { ...customer, city_id: 500 }), /kota aktif/);
    await assert.rejects(
      one("insert into cities(city_name,province) values('Direct','Test') returning id"),
      (e) => e.code === "42501",
    );
    const a = await submit("city", city);
    const b = await submit("customer", { ...customer, submitted_by: uid(2), status: "approved" });
    const c = await submit("customer", { name: "RS Batal" });
    assert.equal(await one("select count(*)::int from pending_master_requests where status='pending'"), 3);
    await assert.rejects(decide(a, "approved"), /admin/);
    await login(2);
    assert.equal(await one("select count(*)::int from pending_master_requests"), 0);
    await assert.rejects(submit("city", { name: "KOTA baru", province: "Jawa   Barat " }), /menunggu/);
    await assert.rejects(submit("customer", { name: "rs SEJAHTERA" }), /menunggu/);
    await login(4);
    await assert.rejects(decide(a, "approved"), /admin/);
    assert.equal(await one("select count(*)::int from pending_master_requests"), 0);
    await login(3);
    await assert.rejects(submit("city", city), /driver/);
    await assert.rejects(decide(c, "rejected", " \t "), /Alasan/);
    await decide(c, "rejected", "  Alamat belum lengkap  ");
    assert.equal(await one("select count(*)::int from customers"), 1);
    await assert.rejects(decide(c, "approved"), /diproses/);
    await decide(a, "approved");
    const cityId = await one("select approved_city_id from pending_master_requests where id=$1", [a]);
    await assert.rejects(decide(b, "approved", null, { customer_name: " RS Bekasi " }), /aktif/);
    await assert.rejects(
      decide(b, "approved", null, { cost_allocation_number: "x".repeat(101) }),
      /100 karakter/,
    );
    assert.equal(await one("select status from pending_master_requests where id=$1", [b]), "pending");
    await decide(b, "approved", "Lengkap", {
      city_id: cityId,
      customer_code: "BARU",
      cost_allocation_number: " CA-135 ",
    });
    await login(1);
    assert.equal(await one("select count(*)::int from master_request_reviews"), 3);
    assert.equal(
      await one("select notes from master_request_reviews where request_id=$1", [c]),
      "Alamat belum lengkap",
    );
    assert.equal(await one("select postal_code from cities where is_active and id=$1", [cityId]), "01234");
    assert.equal(
      await one("select cost_allocation_number from customers where is_active and city_id=$1", [cityId]),
      "CA-135",
    );
    await assert.rejects(submit("customer", customer), /aktif/);
    await submit("customer", { name: "RS Batal", address: "Alamat lengkap" });
    await login(2);
    assert.equal(await one("select count(*)::int from master_request_reviews"), 0);
    await db.exec(
      `reset role; update profiles set is_active=false where id='${uid(2)}';set role authenticated`,
    );
    await assert.rejects(submit("customer", { name: "Nonaktif" }), /driver/);
  } finally {
    await db.close();
  }
});

test("SJ paginates item details and A4 invoice consolidates the route below the printed letterhead", async () => {
  const entries = Array.from({ length: 80 }, (_, i) => ({
    code: "KODE-" + String(i).padStart(3, "0"),
    name: "Alat medis " + "x".repeat(i % 2 ? 18 : 70),
    qty: 2,
    kg: 2,
    volume: 0.08,
    volKg: 16,
    charge: 16,
    rate: 15000,
    subtotal: 240000,
  }));
  const sample = {
    trip: "TR-PDF",
    sj: "SJ-043",
    notification: "NOT-328",
    pricing: {
      rate: 15000,
      minimum: 225000,
      minKg: 15,
      cargoKg: 1280,
      billedKg: 1280,
      total: 19200000,
      minimumApplied: false,
    },
    deliveryNumber: "DO-0081",
    costAllocationNumber: "CA-EXAMPLE-908",
    dn: "2026-12-17",
    driver: "Driver 1",
    vehicle: "B 12",
    receiver: "Nadia",
    origin: customerStop(sender, 1, "Bekasi"),
    destination: customerStop(receiver, 3, "Cirebon"),
    lines: entries,
  };
  const inv = {
    number: "INV-025",
    date: "2026-12-18",
    reference: "REF-241",
    etd: "2026-12-17",
    eta: "2026-12-19",
    author: "Finance 01",
    subtotal: 19200000,
    total: 19200000,
    discount: 0,
    tax: 0,
  };
  const withoutSj = { ...inv, number: "INV/ASI/XII/0007" };
  for (const invoice of [null, inv, withoutSj, { ...inv, author: null }, { ...inv, author: "  " }]) {
    const blank = invoice && !invoice.author?.trim();
    const pdf = await renderDocument({
      ...sample,
      invoice,
      ...(invoice === withoutSj ? { sj: null, costAllocationNumber: null, notif_no: "  0007/NT  " } : {}),
      ...(blank ? { notif_no: null, notification: "  ", costAllocationNumber: null } : {}),
    }, "0000000000");
    if (invoice) {
      const disposition = invoice === withoutSj ? "inline" : "attachment";
      const filename = invoice.number.replaceAll("/", "-") + ".pdf";
      const download = await readInvoiceDownload(new Response(pdf, {
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": disposition + '; filename="' + filename + '"',
        },
      }), 6);
      assert.equal(download.filename, filename);
      assert.equal(download.blob.type, "application/pdf");
      assert.equal(download.blob.size, pdf.byteLength);
    }
    const task = getDocument({ data: new Uint8Array(pdf) });
    const file = await task.promise;
    try {
      if (invoice) assert.equal(file.numPages, 1);
      else assert(file.numPages > 1);
      const pages = [];
      for (let n = 1; n <= file.numPages; n++) {
        const p = await file.getPage(n);
        assert(Math.abs(p.view[2] - 595.28) < 1 && Math.abs(p.view[3] - 841.89) < 1);
        const text = (await p.getTextContent()).items.filter((i) => i.str?.trim());
        for (const item of text) {
          const [, , , , x, y] = item.transform;
          if (invoice)
            assert(y >= 48 && p.view[3] - y - item.height >= 139, "Letterhead margin: " + item.str);
          assert(
            x >= 25 && x + item.width <= p.view[2] - 24 && y >= 10 && y <= p.view[3] - 10,
            "Outside page " + n + ": " + item.str,
          );
        }
        const s = text
          .map((i) => i.str)
          .join(" ")
          .replace(/\s+/g, " ");
        if (!invoice) assert.match(s, /Halaman/);
        if (s.includes("KODE-")) assert.match(s, /Kode.*nama barang/i);
        pages.push(s);
      }
      const all = pages.join(" ");
      for (const expected of ["DO-0081", "COST ALLOCATION NUMBER"])
        assert.ok(all.includes(expected), expected);
      if (!blank && invoice !== withoutSj) assert.match(all, /CA-EXAMPLE-908/);
      if (!invoice) for (const entry of entries) assert.equal(all.split(entry.code).length, 2, entry.code);
      else assert.doesNotMatch(all, /KODE-|OPERASIONAL LOGISTIK/);
      for (const word of [
        invoice ? "PT. Asta Sinergy Indonesia" : "PT Asta Sinergy Indonesia",
        "Pabrik Bekasi",
        "RS Bandung",
        "Cirebon",
      ])
        assert(all.includes(word), word);
      if (invoice) {
        for (const word of [
          "BILL TO",
          "PT. GATEAWAY CONTAINER LINE",
          "JL. OTTO ISKANDAR DINATA KOMP. III NO 18",
          "RT 001 RW001, CIPINANG CEMPEDAK",
          "KEC JATINEGARA, KOTA JAKARTA TIMUR 13340",
          "BANK ACCOUNT DETAIL",
          "BRI",
          "0000000000",
          "REF-241",
          "19.200.000",
          "Created by",
          "ETD/ETA",
          "DETAIL OF CHARGES",
          "Pabrik Bekasi - RS Bandung",
          "QUANTITY",
          "UNIT RATE",
          "AMOUNT",
          "NOTIF NO.",
          "1.280 kg",
          "TOTAL",
          "GWT",
          "CBM",
        ])
          assert(all.includes(word), word);
        assert.doesNotMatch(all, /Tarif\/kg|Minimum rute|Berat minimum|No\. SJ|SJ-043|Tidak tercatat|—/);
        if (invoice === withoutSj) {
          assert.match(all, /INV\/ASI\/XII\/0007/);
          assert.match(all, /DO-0081/);
          assert.match(all, /NOTIF NO\. : 0007\/NT/);
          assert.doesNotMatch(all, /CA-EXAMPLE-908|NOT-328|null|undefined/);
        }
        if (blank) {
          assert.doesNotMatch(all, /CA-EXAMPLE-908|Finance 01|NOT-328/);
          assert.match(all, /NOTIF NO\. : DETAIL OF CHARGES/);
          assert.match(all.trim(), /Created by :$/);
        } else {
          assert.match(all, /Created by : Finance 01/);
          if (invoice !== withoutSj) assert.match(all, /NOT-328/);
        }
      } else {
        assert.match(all, /SJ-043/);
        assert.doesNotMatch(all, /GATEAWAY/);
        assert.doesNotMatch(all, /BRI|0000000000|Subtotal/);
        assert.match(all, /Tarif\/kg/);
        assert.match(pages.at(-1), /Pengirim.*Driver.*Penerima/);
      }
    } finally {
      await task.destroy();
    }
  }
});
