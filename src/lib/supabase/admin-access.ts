import type { SupabaseClient, User } from "@supabase/supabase-js";
export const accessErrors = {
  domain: "Gunakan email perusahaan dengan domain @asta-sinergy.com.",
  profile: "Profil belum tersedia. Hubungi pengelola sistem.",
  inactive: "Profil Anda dinonaktifkan. Hubungi pengelola sistem.",
  role: "Peran akun belum memiliki akses operasional.",
  management: "Profil direksi belum terhubung. Minta pengelola menyinkronkan akses manajemen.",
  unavailable: "Profil belum dapat diperiksa. Coba lagi beberapa saat lagi.",
};
export type Role = "admin" | "driver" | "finance" | "management";
const destination = {
  driver: "/driver",
  admin: "/approvals",
  finance: "/costs",
  management: "/management",
} as const;
export const homeFor = (role: Role) => destination[role];
export const companyEmail = (email?: string) => /^[^@\s]+@asta-sinergy\.com$/i.test(email ?? "");
export function allowed(role: Role, path: string) {
  if (/^\/api\/photos\/[1-9]\d*\/(sj|handover)$/.test(path)) return true;
  if (path === "/api/reports/audit") return role === "management";
  if (path === "/api/reports/trips" || path === "/api/reports/costs")
    return role === "admin" || role === "finance";
  if (/^\/api\/documents\/invoice\/[1-9]\d*$/.test(path)) return role !== "driver";
  if (role === "management") return path === "/management";
  if (role === "driver") return path === "/driver";
  return (
    path === "/" ||
    path === "/trips" ||
    path === "/costs" ||
    (role === "admin" && (path === "/approvals" || path === "/master-data"))
  );
}
export async function account(
  db: SupabaseClient,
  user: User,
): Promise<{ role: Role; fullName: string } | { denied: keyof typeof accessErrors }> {
  if (!companyEmail(user.email)) return { denied: "domain" };
  const { data, error, status } = await db
    .from("profiles")
    .select("role,is_active,full_name")
    .eq("id", user.id)
    .maybeSingle();
  if (error) {
    console.error("[login] public.profiles", { status, code: error.code });
    return { denied: "unavailable" };
  }
  if (!data) return { denied: "profile" };
  if (data.is_active !== true) return { denied: "inactive" };
  if (!["admin", "finance", "driver", "management"].includes(data.role)) return { denied: "role" };
  const isExecutive = user.email?.toLowerCase() === "afin@asta-sinergy.com";
  if (data.role === "management" && (!isExecutive || !user.email_confirmed_at)) return { denied: "role" };
  // Only explicitly provisioned management profiles can enter this portal.
  if (isExecutive && data.role !== "management") return { denied: "management" };
  return { role: data.role, fullName: data.full_name?.trim() || "" };
}
