import { TripList } from "@/features/trips/trip-list";
import { createClient } from "@/lib/supabase/server";
import { account } from "@/lib/supabase/admin-access";
import { redirect } from "next/navigation";
export default async function Page() {
  const db = await createClient();
  const {
    data: { user },
  } = await db.auth.getUser();
  if (!user) redirect("/login");
  const result = await account(db, user);
  if ("denied" in result) redirect("/login?reason=" + result.denied);
  if (result.role === "driver") redirect("/driver");
  return <TripList role={result.role} />;
}
