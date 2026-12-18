import { AppShell } from "@/components/app-shell";
import { createClient } from "@/lib/supabase/server";
import { account, homeFor } from "@/lib/supabase/admin-access";
import { redirect } from "next/navigation";
export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const db = await createClient();
  const {
    data: { user },
  } = await db.auth.getUser();
  if (!user) redirect("/login");
  const access = await account(db, user);
  if ("denied" in access) redirect("/login?reason=" + access.denied);
  if (access.role === "driver" || access.role === "management") redirect(homeFor(access.role));
  return (
    <AppShell role={access.role} email={user.email ?? ""}>
      {children}
    </AppShell>
  );
}
