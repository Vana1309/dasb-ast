"use server";

import { createHash } from "node:crypto";
import { allowedRequest } from "@/lib/request-limit";
import { redirect } from "next/navigation";
import { accessErrors, account, companyEmail, homeFor } from "@/lib/supabase/admin-access";
import { createClient } from "@/lib/supabase/server";

export async function login(_previous: string, form: FormData): Promise<string> {
  const email = form.get("email");
  const password = form.get("password");
  if (typeof email !== "string" || !email.trim() || typeof password !== "string" || !password) {
    return "Isi email dan kata sandi Anda.";
  }

  if (email.length > 254 || !companyEmail(email.trim())) return accessErrors.domain;
  if (
    password.length > 1024 ||
    !allowedRequest("login:" + createHash("sha256").update(email.trim().toLowerCase()).digest("hex"), 10)
  )
    return "Terlalu banyak percobaan. Tunggu satu menit dan coba lagi.";
  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithPassword({
    email: email.trim().toLowerCase(),
    password,
  });
  if (error) {
    // Log only the Auth response fields, never the submitted form or session.
    console.error(
      "[login] supabase.auth.signInWithPassword",
      JSON.stringify({
        status: error.status,
        code: error.code,
      }),
    );
    if (error.code === "invalid_credentials") {
      return "Email atau kata sandi tidak cocok. Periksa kembali data yang Anda masukkan.";
    }
    if (error.code === "email_not_confirmed") return "Konfirmasi email Anda sebelum masuk.";
    if (error.status === 429) return "Terlalu banyak percobaan. Tunggu sebentar sebelum mencoba lagi.";
    return "Tidak dapat masuk saat ini. Periksa koneksi atau hubungi pengelola sistem.";
  }

  const access = await account(supabase, data.user);
  if ("denied" in access) {
    console.warn("[login] Akses ditolak", { reason: access.denied });
    await supabase.auth.signOut({ scope: "local" });
    return accessErrors[access.denied];
  }
  // Match the portal to the verified profile, never a role supplied in the form.
  const destination = homeFor(access.role);
  redirect(destination);
}
