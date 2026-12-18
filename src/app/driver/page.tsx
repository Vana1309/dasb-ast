import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { account, homeFor } from "@/lib/supabase/admin-access";
import { DriverPortal } from "@/features/driver/driver-portal";
export default async function Page() {
  const client = await createClient();
  const {
    data: { user },
  } = await client.auth.getUser();
  if (!user) redirect("/login");
  const access = await account(client, user);
  if ("denied" in access) redirect("/login?reason=" + access.denied);
  if (access.role !== "driver") redirect(homeFor(access.role));
  return (
    <DriverPortal
      driverId={user.id}
      email={user.email!}
      name={access.fullName || user.email!.split("@")[0]}
    />
  );
}
