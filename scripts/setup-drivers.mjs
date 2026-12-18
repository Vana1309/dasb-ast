import { adminClient, promptSecret } from "./admin-client.mjs";

const targets = [1, 2, 3].map((n) => ({
  email: `driver${n}@asta-sinergy.com`,
  name: `Driver ${n}`,
  variable: `DRIVER${n}_PASSWORD`,
}));
const fail = (step, error) => {
  throw new Error(step + " gagal (" + (error.code ?? error.status ?? "periksa koneksi") + ")");
};

async function setup() {
  if (process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, "") !== "https://ibzzwcklqbrqgsigawtb.supabase.co")
    throw new Error("Pastikan URL proyek dashboard-ast benar.");
  const db = await adminClient("Driver 1, Driver 2, Driver 3");
  const existing = new Map();
  for (let page = 1; ; page++) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 100 });
    if (error) fail("Pemeriksaan Auth", error);
    for (const user of data.users) {
      const email = user.email?.toLowerCase();
      if (targets.some((t) => t.email === email)) existing.set(email, user);
    }
    if (data.users.length < 100 || existing.size === targets.length) break;
  }
  const passwords = new Map();
  for (const t of targets) {
    if (existing.has(t.email)) continue;
    const password = process.env[t.variable] || (await promptSecret("Kata sandi baru untuk " + t.email));
    if (!password.trim() || [...passwords.values()].includes(password))
      throw new Error("Gunakan kata sandi berbeda dan tidak kosong untuk setiap driver.");
    if (!process.env[t.variable] && password !== (await promptSecret("Ulangi kata sandi " + t.name)))
      throw new Error("Kata sandi tidak sama.");
    passwords.set(t.email, password);
  }
  for (const t of targets) {
    let user = existing.get(t.email);
    if (!user) {
      const { data, error } = await db.auth.admin.createUser({
        email: t.email,
        password: passwords.get(t.email),
        email_confirm: true,
        user_metadata: { full_name: t.name },
      });
      if (error) fail("Membuat " + t.email, error);
      user = data.user;
    }
    if (
      !user?.id ||
      user.email?.toLowerCase() !== t.email ||
      !user.email_confirmed_at ||
      Date.parse(user.banned_until) > Date.now()
    )
      throw new Error(
        "Periksa status Auth " + t.email + ". Akun yang diblokir atau belum terverifikasi tidak diubah.",
      );
    // A signup trigger usually creates the profile. Never overwrite another role or reactivate disabled users.
    const { error: insertError } = await db
      .from("profiles")
      .upsert(
        { id: user.id, full_name: t.name, role: "driver", is_active: true },
        { onConflict: "id", ignoreDuplicates: true },
      );
    if (insertError) fail("Sinkronisasi " + t.email, insertError);
    const { data: profile, error } = await db
      .from("profiles")
      .update({ full_name: t.name })
      .eq("id", user.id)
      .eq("role", "driver")
      .eq("is_active", true)
      .select("id,full_name,role,is_active")
      .maybeSingle();
    if (error) fail("Verifikasi " + t.email, error);
    if (
      profile?.id !== user.id ||
      profile.role !== "driver" ||
      !profile.is_active ||
      profile.full_name !== t.name
    )
      throw new Error("Periksa profil " + t.email + ". Peran lain atau profil nonaktif tidak diubah.");
    console.log(
      t.email,
      existing.has(t.email) ? "sudah ada" : "berhasil dibuat",
      "· email terkonfirmasi · profil aktif · UUID cocok",
    );
  }
}
setup().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
