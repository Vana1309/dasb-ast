import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import sharp from "sharp";
import { unzipSync, strFromU8 } from "fflate";
import { SaxesParser } from "saxes";
import { normalizePhoto } from "../src/lib/shipment-photo.ts";
import { allowedRequest } from "../src/lib/request-limit.ts";
import { columns, csvFile, excelFile, reportFilter } from "../src/features/trips/report-file.ts";
import { allowed } from "../src/lib/supabase/admin-access.ts";
import { readInvoiceDownload } from "../src/features/documents/invoice-file.ts";

test(
  "Vercel excludes database files but keeps every tracked application module",
  { skip: !existsSync(".git") },
  () => {
    const excluded = execFileSync(
      "git",
      ["ls-files", "--cached", "--ignored", "--exclude-from=.vercelignore", "--", "src", "supabase"],
      { encoding: "utf8" },
    ).split(/\r?\n/);
    assert.ok(excluded.some((path) => path.startsWith("supabase/migrations/")));
    assert.deepEqual(
      excluded.filter((path) => path.startsWith("src/")),
      [],
    );
  },
);

test("Invoice download rejects errors, login pages and truncated files before saving", async () => {
  const headers = { "Content-Type": "application/pdf" };
  for (const response of [
    new Response("Session expired", { status: 401 }),
    new Response("<html>Login</html>", { headers: { "Content-Type": "text/html" } }),
    new Response("Unavailable", { status: 503, headers }),
    new Response("not a pdf", { headers }),
    new Response("%PDF-1.7\npartial", { headers }),
  ]) {
    assert.equal(await readInvoiceDownload(response, 6), null);
  }
});

test("JPEG, PNG and WebP become metadata-free JPEG. Reject fake, wrong type and oversized uploads", async () => {
  const image = sharp({ create: { width: 30, height: 20, channels: 3, background: "white" } });
  for (const fmt of ["jpeg", "png", "webp"]) {
    const buffer = await image.clone().toFormat(fmt).withMetadata().toBuffer();
    const file = new File([buffer], "x." + fmt, { type: "image/" + fmt });
    const jpeg = await normalizePhoto(file);
    const meta = await sharp(jpeg).metadata();
    assert.equal(meta.format, "jpeg");
    assert.equal(meta.exif, undefined);
    assert.equal(await normalizePhoto(new File([buffer], "x", { type: "image/gif" })), null);
  }
  const jpeg = (bytes) => new File([bytes], "x.jpg", { type: "image/jpeg" });
  assert.equal(await normalizePhoto(jpeg("<html>")), null);
  assert.equal(await normalizePhoto(jpeg(await image.png().toBuffer())), null);
  assert.equal(await normalizePhoto(jpeg(new Uint8Array(3145729))), null);
});
test("Inclusive date filters, customer IDs, spreadsheet injection, Excel totals", () => {
  const f = (s) => reportFilter(new URLSearchParams(s));
  assert.deepEqual(f("month=2028-02&customer=3"), { from: "2028-02-01", until: "2028-02-29", customer: "3" });
  assert.ok(f("from=2026-12-01&until=2026-12-01"));
  for (const invalid of [
    "month=2026-00",
    "month=2026-13",
    "month=2026-12&customer=3,4",
    "from=2026-02-30&until=2026-03-01",
    "from=2026-01-02&until=2026-01-01",
  ])
    assert.equal(f(invalid), null);
  const row = columns.map(() => "");
  row[6] = "  =1+1";
  row[8] = 'RS "A" <B> & C';
  row[19] = 225000;
  row[20] = 210000;
  assert.ok(csvFile([row]).includes("'  =1+1"));
  const parts = unzipSync(excelFile([row, row]));
  assert.equal(Object.keys(parts).length, 6);
  for (const bytes of Object.values(parts)) new SaxesParser({ xmlns: true }).write(strFromU8(bytes)).close();
  const sheet = strFromU8(parts["xl/worksheets/sheet1.xml"]);
  assert.match(sheet, /&lt;B&gt; &amp; C/);
  assert.doesNotMatch(sheet, /<f>/);
  assert.match(sheet, /<v>450000<\/v>/);
  assert.match(sheet, /<v>420000<\/v>/);
});
test("File routes and local limiter", () => {
  assert.equal(allowed("driver", "/api/reports/trips"), false);
  assert.equal(allowed("driver", "/api/photos/1/sj"), true);
  assert.equal(allowed("driver", "/api/documents/invoice/1"), false);
  assert.equal(allowed("management", "/api/reports/audit"), true);
  assert.equal(allowed("management", "/api/reports/trips"), false);
  assert.equal(allowedRequest("test", 1, 0), true);
  assert.equal(allowedRequest("test", 1, 1), false);
  assert.equal(allowedRequest("test", 1, 60001), true);
});
