import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { readItems } from "./items-ods.mjs";
import { itemSeed } from "./items-seed.mjs";

const out = ".local/items";

// Standalone local PostgreSQL. No network request or real Auth accounts.
async function runLocal(seed) {
  const { PGlite } = await import("@electric-sql/pglite");
  const { pgcrypto } = await import("@electric-sql/pglite/contrib/pgcrypto");
  const { btree_gist } = await import("@electric-sql/pglite/contrib/btree_gist");
  const db = new PGlite(out + "/postgres", { extensions: { pgcrypto, btree_gist } });
  try {
    if (!(await db.query("select to_regclass('public.items') as items")).rows[0].items) {
      await db.exec(`
        create role authenticated;
        create role anon;
        create schema auth;
        create table auth.users (id uuid primary key,email text,raw_user_meta_data jsonb);
        create function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
      `);
      for (const name of readdirSync("supabase/migrations")
        .filter((n) => n.endsWith(".sql"))
        .sort())
        await db.exec(readFileSync("supabase/migrations/" + name, "utf8"));
    }
    const results = await db.exec(seed);
    console.log(
      "PostgreSQL lokal",
      results.flatMap((r) => r.rows),
    );
  } finally {
    await db.close();
  }
}

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { sql: { type: "boolean" }, local: { type: "boolean" } },
  });
  if (positionals.length !== 1)
    throw Error('Gunakan npm run import:items -- "DATABASE BARANG.ods" [--sql] [--local]');
  const { records, summary, duplicates } = readItems(readFileSync(positionals[0]));
  console.table(summary);
  if (!values.sql && !values.local) return;
  const sql = itemSeed(records);
  mkdirSync(out, { recursive: true });
  const report = { summary, duplicatePolicy: "last", duplicates };
  writeFileSync(out + "/report.json", JSON.stringify(report, null, 2) + "\n");
  const issues = records.filter(
    (r) =>
      !r.weight_kg ||
      !r.length_cm ||
      !r.width_cm ||
      !r.height_cm ||
      r.net_weight_kg == null ||
      r.net_weight_kg > r.weight_kg,
  );
  writeFileSync(out + "/review.json", JSON.stringify(issues, null, 2) + "\n");
  writeFileSync(out + "/items.sql", sql);
  console.log("Seed dan laporan ditulis ke " + out);
  if (values.local) await runLocal(sql);
}
main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
