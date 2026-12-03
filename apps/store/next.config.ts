import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: process.env.TP_STANDALONE === "1" ? "standalone" : undefined,
  outputFileTracingRoot: path.resolve(process.cwd(), "../.."),
  transpilePackages: ["@teapremium/api-client"],
  async rewrites() {
    const apiUrl = process.env.API_INTERNAL_URL;
    return apiUrl
      ? [{ source: "/api/:path*", destination: `${apiUrl}/api/:path*` }]
      : [];
  }
};

export default nextConfig;
