import { createServerClient, type CookieMethodsServer } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { account, allowed, homeFor } from "@/lib/supabase/admin-access";

export async function proxy(request: NextRequest) {
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const host = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!).origin;
  const dev = process.env.NODE_ENV === "development";
  const csp = [
    "default-src 'self'",
    "script-src 'self' 'nonce-" + nonce + "' 'strict-dynamic'" + (dev ? " 'unsafe-eval'" : ""),
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self' data:",
    "img-src 'self' data: blob:",
    "connect-src 'self' " + host + (dev ? " ws: wss:" : ""),
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
  request.headers.set("Content-Security-Policy", csp);
  const next = () => {
    const result = NextResponse.next({ request: { headers: request.headers } });
    result.headers.set("Content-Security-Policy", csp);
    result.headers.set("Cache-Control", "private, no-store");
    return result;
  };
  const isLogin = request.nextUrl.pathname === "/login";
  if (isLogin && request.method === "POST") return next();
  // The document handler refreshes cookies and verifies the user and role itself.
  // Avoid a second Auth round trip and keep errors inside its JSON boundary.
  if (request.nextUrl.pathname.startsWith("/api/documents/")) return next();

  let response = next();
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          response = next();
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

  // Every API handler validates its own session and permissions. Never redirect a file response to HTML.
  if (request.nextUrl.pathname.startsWith("/api/")) return response;
  if (!user) return isLogin ? response : redirect("/login");
  const access = await account(supabase, user);
  if ("denied" in access) return isLogin ? response : redirect(`/login?reason=${access.denied}`);
  return allowed(access.role, request.nextUrl.pathname) ? response : redirect(homeFor(access.role));
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)"],
};
