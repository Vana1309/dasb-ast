import type { NextConfig } from "next";
const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
if (key && !key.startsWith("sb_publishable_")) {
  let role = "";
  try {
    role = JSON.parse(Buffer.from(key.split(".")[1], "base64url").toString()).role;
  } catch {}
  if (role !== "anon") throw new Error("Gunakan kunci Supabase publik untuk aplikasi web.");
}
if (
  Object.keys(process.env).some((k) =>
    /^(NEXT_PUBLIC_|VITE_).*(SECRET|SERVICE_ROLE|PRIVATE_KEY|PASSWORD|ACCESS_TOKEN)/i.test(k),
  )
)
  throw new Error("Variabel sensitif tidak boleh memiliki awalan publik.");
const nextConfig: NextConfig = {
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=()" },
          ...(process.env.NODE_ENV === "production"
            ? [{ key: "Strict-Transport-Security", value: "max-age=31536000" }]
            : []),
        ],
      },
    ];
  },
  experimental: { serverActions: { bodySizeLimit: "4mb" } },
  serverExternalPackages: ["pdfmake", "sharp"],
  outputFileTracingIncludes: {
    "/api/documents/*/*": [
      "./node_modules/pdfmake/build/pdfmake.js",
      "./node_modules/pdfmake/build/vfs_fonts.js",
    ],
  },
};
export default nextConfig;
