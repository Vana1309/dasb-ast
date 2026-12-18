import { pathToFileURL } from "node:url";
import { adminClient, promptSecret } from "./admin-client.mjs";

const project = "https://ibzzwcklqbrqgsigawtb.supabase.co";
const email = "afin@asta-sinergy.com";

async function findAccount(admin) {
  for (let page = 1; ; page++) {
    const { data, error } = await admin.listUsers({ page, perPage: 100 });
    if (error) throw new Error(`Gagal membaca Auth (${error.code ?? error.status}). Periksa secret key dashboard-ast.`);
    const match = data.users.find((user) => user.email?.toLowerCase() === email);
    if (match || data.users.length < 100) return match;
  }
}

export async function setupManagement(db, ask = promptSecret) {
  const admin = db.auth.admin;
  const existing = await findAccount(admin);
  // Check the enum before creating an Auth account with the default driver profile.
  const { error: schemaError } = await db.from("profiles").select("id").eq("role", "management").limit(0);
  if (schemaError) throw new Error(`Periksa migrasi management dan izin profiles (${schemaError.code}).`);

  let user = existing;
  if (!user) {
    const password = await ask("Kata sandi baru yang unik untuk " + email);
    if (!password.trim() || password !== (await ask("Ulangi kata sandi baru"))) {
      throw new Error("Kata sandi kosong atau berbeda. Akun belum dibuat.");
    }
    const { data, error } = await admin.createUser({
      email, password, email_confirm: true, user_metadata: { full_name: "Direksi" },
    });
    if (error) throw new Error(`Pembuatan akun Auth gagal (${error.code ?? error.status}).`);
    user = data.user;
  }
  if (!user?.id || user.email?.toLowerCase() !== email || !user.email_confirmed_at ||
      user.deleted_at || Date.parse(user.banned_until) > Date.now()) {
    throw new Error("Periksa identitas, verifikasi email, dan status Auth Afin. Profil tidak diubah.");
  }

  const { error: insertError } = await db.from("profiles").upsert(
    { id: user.id, full_name: "Direksi", role: "management", is_active: true },
    { onConflict: "id", ignoreDuplicates: true },
  );
  if (insertError) throw new Error(`Akun Auth ada. Sinkronisasi profil gagal (${insertError.code}). Jalankan kembali setelah diperbaiki.`);

  // The signup trigger defaults to driver. Never reactivate a disabled profile or replace admin/finance.
  const { data: profile, error } = await db.from("profiles")
    .update({ role: "management" })
    .eq("id", user.id).eq("is_active", true).in("role", ["driver", "management"])
    .select("id,role,is_active").maybeSingle();
  if (error || profile?.id !== user.id || !profile.is_active || profile.role !== "management") {
    throw new Error("Akun Auth ada. Periksa UUID, status aktif, peran profil, dan izin pengelola di dashboard-ast.");
  }
  return { created: !existing };
}

async function main() {
  if (process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, "") !== project) {
    throw new Error("Gunakan URL Supabase dashboard-ast di .env.local.");
  }
  const { created } = await setupManagement(await adminClient(email));
  console.log(email, created ? "berhasil dibuat." : "sudah ada. Kata sandi tetap.");
  console.log("Email terkonfirmasi, UUID cocok, profil management aktif. Masuk melalui /login → /management.");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
