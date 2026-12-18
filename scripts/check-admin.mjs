import { adminClient, email, name, promptSecret } from "./admin-client.mjs";

// Pin both the project and the existing user. Never look up a reset target by display name.
const project = "https://ibzzwcklqbrqgsigawtb.supabase.co";
const id = "3dcb0c5d-e830-4645-8bda-f727a9d494ff";

async function main() {
  if (process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, "") !== project) {
    throw new Error("URL proyek bukan URL dashboard-ast yang telah diverifikasi.");
  }
  const client = await adminClient();
  const { data: { user }, error } = await client.auth.admin.getUserById(id);
  if (error) throw new Error(`Gagal membaca Auth (${error.code ?? error.status}). Periksa proyek, kunci, dan UUID.`);
  if (user?.id !== id || user.email?.toLowerCase() !== email) {
    throw new Error("UUID dan email Auth tidak cocok. Proses dihentikan.");
  }

  const { data: profile, error: profileError } = await client.from("profiles")
    .select("id, full_name, role, is_active").eq("id", id).maybeSingle();
  if (profileError) throw new Error(`Gagal membaca profil (${profileError.code}).`);
  console.log({
    authId: user.id,
    profileId: profile?.id ?? null,
    idsMatch: profile?.id === user.id,
    expectedName: profile?.full_name === name,
    role: profile?.role,
    active: profile?.is_active,
  });
  if (profile?.id !== id || profile.full_name !== name || profile.role !== "admin" || profile.is_active !== true) {
    throw new Error("Profil Admin 01 tidak sesuai. Periksa supabase/check-admin-01.sql.");
  }
  if (process.argv[2] !== "--reset-password") return;

  const password = await promptSecret("Kata sandi baru yang unik untuk Admin 01");
  if (!password || password !== await promptSecret("Ulangi kata sandi baru")) {
    throw new Error("Kata sandi kosong atau tidak sama. Dibatalkan.");
  }
  const result = await client.auth.admin.updateUserById(id, { password });
  if (result.error) throw new Error(`Reset gagal (${result.error.code ?? result.error.status}).`);
  console.log("Kata sandi Admin 01 telah diganti. Uji kata sandi baru di /login.");
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
