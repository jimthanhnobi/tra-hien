import type { NextConfig } from "next";

type ImagesConfig = NonNullable<NextConfig["images"]>;
type RemotePattern = Extract<NonNullable<ImagesConfig["remotePatterns"]>[number], { hostname: string }>;

/**
 * Parses a single strict HTTPS remotePattern from MEDIA_PUBLIC_BASE_URL (BR-SEO-84 / GAP-P316-03).
 * Never emits wildcard hostnames, never accepts non-HTTPS origins, and never allows SVG.
 */
export function parseMediaRemotePattern(rawBaseUrl: string | undefined): RemotePattern | null {
  if (!rawBaseUrl) return null;
  const trimmed = rawBaseUrl.trim();
  if (!trimmed) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== "https:") return null;
  if (!parsed.hostname || parsed.hostname.includes("*")) return null;

  const basePath = parsed.pathname.replace(/\/+$/, "");
  const pathname = basePath ? `${basePath}/**` : "/**";

  const pattern: RemotePattern = {
    protocol: "https",
    hostname: parsed.hostname,
    pathname
  };
  if (parsed.port) {
    pattern.port = parsed.port;
  }
  return pattern;
}

export function buildStoreImageConfig(
  env: Record<string, string | undefined> = process.env
): ImagesConfig {
  const remotePatterns: RemotePattern[] = [];

  const mediaPattern = parseMediaRemotePattern(env.MEDIA_PUBLIC_BASE_URL);
  if (mediaPattern) {
    remotePatterns.push(mediaPattern);
  }

  // Test-harness-only opt-in for Playwright & Lighthouse CI against loopback mock-store-api.
  // Never enabled by default and never set in infra/Dockerfile.web or infra/compose.prod.yml.
  const allowLocalImageMock = env.TP_ALLOW_LOCAL_IMAGE_MOCK === "1";
  if (allowLocalImageMock) {
    remotePatterns.push(
      {
        protocol: "http",
        hostname: "127.0.0.1",
        port: "3102",
        pathname: "/api/v1/store/mock-img/**"
      },
      {
        protocol: "http",
        hostname: "127.0.0.1",
        port: "3199",
        pathname: "/api/v1/store/mock-img/**"
      }
    );
  }

  return {
    formats: ["image/avif", "image/webp"],
    // The resized images outlive a release, and the default is half of the free disk space.
    maximumDiskCacheSize: 5 * 1024 ** 3,
    dangerouslyAllowSVG: false,
    dangerouslyAllowLocalIP: allowLocalImageMock,
    remotePatterns
  };
}
