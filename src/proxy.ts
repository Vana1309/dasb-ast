import { createServerClient, type CookieMethodsServer } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { account, allowed, homeFor } from "@/lib/supabase/admin-access";

export async function proxy(request: NextRequest) {
  const isLogin = request.nextUrl.pathname === "/login";
  if (isLogin && request.method === "POST") return NextResponse.next();

  let response = NextResponse.next({ request });
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
        },
      } satisfies CookieMethodsServer,
    },
  );

  const {
    data: { user },
  } = await supabase.auth.getUser();
  function redirect(path: string) {
    const next = NextResponse.redirect(new URL(path, request.url));
    for (const cookie of response.cookies.getAll()) next.cookies.set(cookie);
    next.headers.set("Cache-Control", "private, no-store");
    return next;
  }

  if (!user) return isLogin ? response : redirect("/login");
  const access = await account(supabase, user);
  if ("denied" in access) return isLogin ? response : redirect(`/login?reason=${access.denied}`);
  return allowed(access.role, request.nextUrl.pathname) ? response : redirect(homeFor(access.role));
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)"],
};
