import { accessErrors } from "@/lib/supabase/admin-access";
import { LoginForm } from "./login-form";

export default async function LoginPage({ searchParams }: {
  searchParams: Promise<{ reason?: string | string[] }>;
}) {
  const { reason } = await searchParams;
  const message = typeof reason === "string" && Object.hasOwn(accessErrors, reason)
    ? accessErrors[reason as keyof typeof accessErrors]
    : "";
  return <LoginForm initialError={message} />;
}
