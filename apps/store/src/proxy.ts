import { NextResponse, type NextRequest } from "next/server";
import {
  isCanonicalPublicLookupPath,
  isSafeInternalRedirectPath,
  normalizeCanonicalPath,
  shouldSkipProxyNormalization
} from "@/lib/seo/config";
import { getCachedRedirect, setCachedRedirect } from "@/lib/seo/redirect-cache";
import { resolveApiInternalBaseUrl } from "@/lib/server-api";

const REDIRECT_LOOKUP_TIMEOUT_MS = 1500;

/**
 * Next 16 proxy (replaces middleware.ts with zero deprecation warnings):
 * 1. BR-SEO-01 / AC-P3-10: 308 permanent URL normalization (lowercase + strip trailing slash + collapse //) in 1 hop.
 * 2. BR-SEO-03: 301 permanent redirect lookup via GET /api/v1/store/redirects?path= with bounded LRU + 30s TTL cache
 *    (immediately cleared by POST /api/revalidate on tag "redirects").
 */
export async function proxy(request: NextRequest): Promise<NextResponse> {
  const method = request.method.toUpperCase();
  if (method !== "GET" && method !== "HEAD") {
    return NextResponse.next();
  }

  const rawUrl = new URL(request.url);
  const rawPathname = rawUrl.pathname;
  if (shouldSkipProxyNormalization(rawPathname)) {
    return NextResponse.next();
  }

  // 1. 308 normalization (BR-SEO-01): strip trailing slash, collapse slashes, lowercase path
  const normalizedPathname = normalizeCanonicalPath(rawPathname);
  if (normalizedPathname !== rawPathname) {
    const destination = new URL(`${normalizedPathname}${rawUrl.search}`, rawUrl.origin);
    return NextResponse.redirect(destination, 308);
  }

  // 2. 301 redirect lookup via backend content.redirects (BR-SEO-03) with bounded LRU + TTL cache
  if (isCanonicalPublicLookupPath(normalizedPathname)) {
    const cached = getCachedRedirect(normalizedPathname);
    if (cached.hit) {
      if (cached.targetPath && isSafeInternalRedirectPath(cached.targetPath) && cached.targetPath !== normalizedPathname) {
        return NextResponse.redirect(new URL(cached.targetPath, rawUrl.origin), 301);
      }
      return NextResponse.next();
    }

    const apiBase = resolveApiInternalBaseUrl();
    if (apiBase) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), REDIRECT_LOOKUP_TIMEOUT_MS);
      try {
        const res = await fetch(
          `${apiBase}/api/v1/store/redirects?path=${encodeURIComponent(normalizedPathname)}`,
          {
            method: "GET",
            headers: { Accept: "application/json" },
            cache: "no-store",
            signal: controller.signal
          }
        );
        if (res.ok) {
          const body = (await res.json()) as { targetPath?: unknown };
          const targetPath = typeof body?.targetPath === "string" ? body.targetPath : null;
          if (isSafeInternalRedirectPath(targetPath) && targetPath !== normalizedPathname) {
            setCachedRedirect(normalizedPathname, targetPath);
            return NextResponse.redirect(new URL(targetPath, rawUrl.origin), 301);
          }
          setCachedRedirect(normalizedPathname, null);
        } else if (res.status === 404) {
          setCachedRedirect(normalizedPathname, null);
        }
      } catch {
        // Fail open without caching transient network/timeout errors.
      } finally {
        clearTimeout(timeout);
      }
    }
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon\\.ico).*)"]
};
