import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { createClient } from "@supabase/supabase-js";

export const email = "admin.01@asta-sinergy.com";
export const name = "Admin 01";

export async function promptSecret(label) {
  if (!process.stdin.isTTY) throw new Error("Jalankan perintah di terminal interaktif.");
  const output = new Writable({
    write(_chunk, _encoding, done) {
      done();
    },
  });
  const terminal = createInterface({ input: process.stdin, output, terminal: true, historySize: 0 });
  try {
    process.stdout.write(label + " (input disembunyikan) ");
    return await terminal.question("");
  } finally {
    terminal.close();
    process.stdout.write("\n");
  }
}

export async function adminClient(target = email) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!url || !/^https:\/\/[a-z0-9]+\.supabase\.co\/?$/.test(url)) {
    throw new Error("Periksa NEXT_PUBLIC_SUPABASE_URL di .env.local.");
  }
  console.log(`Proyek ${url} · ${target}`);
  const key =
    process.env.SUPABASE_SECRET_KEY ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    (await promptSecret("Secret key Supabase"));
  if (!key || key === process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || key.startsWith("sb_publishable_")) {
    throw new Error("Gunakan secret key dari proyek yang sama.");
  }
  return createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
}
