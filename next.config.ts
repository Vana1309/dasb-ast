import type { NextConfig } from "next";
const nextConfig: NextConfig = {
  serverExternalPackages: ["pdfmake"],
  outputFileTracingIncludes: { "/api/documents/*/*": ["./node_modules/pdfmake/fonts/Roboto/*.ttf"] },
};
export default nextConfig;
