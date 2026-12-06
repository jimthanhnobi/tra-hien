import path from "node:path";
import type { NextConfig } from "next";
import { buildStoreContentSecurityPolicy } from "./src/lib/seo/csp";
import { buildStoreImageConfig } from "./src/lib/seo/image-config";

const contentSecurityPolicy = buildStoreContentSecurityPolicy({
  isDev: process.env.NODE_ENV === "development"
});

const nextConfig: NextConfig = {
  output: process.env.TP_STANDALONE === "1" ? "standalone" : undefined,
  outputFileTracingRoot: path.resolve(process.cwd(), "../.."),
  transpilePackages: ["@teapremium/api-client"],
  distDir: process.env.STORE_TEST_DIST_DIR ?? ".next",
  images: buildStoreImageConfig(process.env),
  skipTrailingSlashRedirect: true,
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: contentSecurityPolicy },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" }
        ]
      }
    ];
  }
};

export default nextConfig;
