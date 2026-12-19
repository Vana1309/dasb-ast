import { createClient } from "./server";
import { account, type Role } from "./admin-access";
import { allowedRequest } from "@/lib/request-limit";

export const privateHeaders = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
};
export const problem = (status: number, message: string) =>
  new Response(message, { status, headers: privateHeaders });
export async function sessionFor(roles: Role[], purpose: string, limit: number) {
  const db = await createClient();
  const {
    data: { user },
    error,
  } = await db.auth.getUser();
  if (error || !user) return problem(401, "Silakan masuk kembali.");
  const access = await account(db, user);
  if (!("role" in access) || !roles.includes(access.role)) return problem(403, "Akses ditolak.");
  if (!allowedRequest(purpose + ":" + user.id, limit))
    return problem(429, "Tunggu sebentar sebelum mencoba kembali.");
  return { db, role: access.role, user };
}
