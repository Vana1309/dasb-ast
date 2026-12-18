import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { account, homeFor } from "@/lib/supabase/admin-access";
import { ExecutiveDashboard } from "@/features/management/dashboard";
import "./management.css";

export default async function Management() {
  const client = await createClient();
  const {
    data: { user },
  } = await client.auth.getUser();
  if (!user) redirect("/login");
  const access = await account(client, user);
  if ("denied" in access) redirect("/login?reason=" + access.denied);
  if (access.role !== "management") redirect(homeFor(access.role));
  return <ExecutiveDashboard email={user.email!} />;
}
