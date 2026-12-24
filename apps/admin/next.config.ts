import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: process.env.TP_STANDALONE === "1" ? "standalone" : undefined,
  outputFileTracingRoot: path.resolve(process.cwd(), "../.."),
  transpilePackages: ["@teapremium/api-client"],
  distDir: process.env.ADMIN_TEST_DIST_DIR ?? ".next",
  allowedDevOrigins: ["admin.localhost"],
  // Page payloads hold only the route, never session or business data (T08), so the open tab may reuse them.
  experimental: { staleTimes: { dynamic: 300, static: 300 } },
  async headers() {
    return [
      // Next.js itself marks the hashed files under /_next/static as immutable.
      { source: "/((?!_next/static/).*)", headers: [
        { key: "Cache-Control", value: "private, no-store, max-age=0" }
      ] },
      { source: "/:path*", headers: [
        { key: "X-Robots-Tag", value: "noindex, nofollow" },
        { key: "Referrer-Policy", value: "no-referrer" },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "X-Frame-Options", value: "DENY" }
      ] }
    ];
  }
};

export default nextConfig;
