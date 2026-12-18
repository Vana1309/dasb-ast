import { adminClient, email, name, promptSecret } from "./admin-client.mjs";

async function setup() {
  const client = await adminClient();
  const password = process.env.ADMIN_INITIAL_PASSWORD || await promptSecret("Kata sandi awal");
  if (!password) throw new Error("Kata sandi wajib diisi.");

  const { data, error } = await client.auth.admin.createUser({
    email, password, email_confirm: true, user_metadata: { full_name: name },
  });
  if (error) {
    if (["email_exists", "user_already_exists"].includes(error.code)) {
      throw new Error("Email sudah terdaftar. Periksa akun di Authentication > Users. Tidak ada perubahan.");
    }
    throw new Error(`Pembuatan akun gagal (${error.code ?? error.status}). Periksa Auth di Supabase.`);
  }

  const profile = await client.from("profiles")
    .upsert({ id: data.user.id, full_name: name, role: "admin", is_active: true })
    .select("role, is_active").single();
  if (profile.error || profile.data?.role !== "admin" || !profile.data.is_active) {
    throw new Error("Akun Auth sudah dibuat. Periksa profil dan jalankan supabase/admin-01.sql di SQL Editor.");
  }
  console.log("Akun dan profil admin aktif. Silakan masuk di /login.");
}

setup().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
