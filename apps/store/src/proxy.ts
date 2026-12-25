import { NextResponse, type NextRequest } from "next/server";
import {
  copyTrackingParams,
  isCanonicalPublicLookupPath,
  isSafeInternalRedirectPath,
  normalizeCanonicalPath,
  shouldSkipProxyNormalization
} from "@/lib/seo/config";
import { buildStoreContentSecurityPolicy, parseMediaUploadOrigin } from "@/lib/seo/csp";
import { STORE_REQUEST_PATH_HEADER } from "@/lib/seo/not-found";
import { isProductQrPath, PRODUCT_QR_ROBOTS, resolveProductQr } from "@/lib/product-qr";
import { getCachedRedirect, getRedirectCacheGeneration, setCachedRedirect } from "@/lib/seo/redirect-cache";
import { resolveApiInternalBaseUrl } from "@/lib/server-api";
import {
  isOutageSuspected,
  isUpstreamOutageStatus,
  outageResponse,
  recordRedirectLookup
} from "@/lib/upstream-outage";

const REDIRECT_LOOKUP_TIMEOUT_MS = 1500;
const OUTAGE_PROBE_HEADER = "x-tp-outage-probe";
// Longer than two reads in a row (STORE_READ_TIMEOUT_MS each).
const OUTAGE_PROBE_TIMEOUT_MS = 12_000;
const MAX_OUTAGE_PROBES = 8;
// Random per process, so a visitor cannot ask to skip the redirect lookup.
const OUTAGE_PROBE_TOKEN = crypto.randomUUID();

function nextWithCleanedHeaders(request: NextRequest, normalizedPath?: string): NextResponse {
  const headers = new Headers(request.headers);
  // GAP-P317-01: strip any client-supplied x-tp-request-path on EVERY branch;
  // only pass normalized pathname (0 query, 0 PII) on normal GET/HEAD pass-through.
  headers.delete(STORE_REQUEST_PATH_HEADER);
  headers.delete(OUTAGE_PROBE_HEADER);
  if (normalizedPath) {
    headers.set(STORE_REQUEST_PATH_HEADER, normalizedPath);
  }
  const response = NextResponse.next({ request: { headers } });
  // Only the review page uploads to R2. The policy in next.config.ts is fixed at build time, this address is not.
  const mediaUploadOrigin = request.nextUrl.pathname.startsWith("/danh-gia/")
    ? parseMediaUploadOrigin(process.env.MEDIA_UPLOAD_ORIGIN)
    : null;
  if (mediaUploadOrigin) {
    const isDev = process.env.NODE_ENV === "development";
    response.headers.set("Content-Security-Policy", buildStoreContentSecurityPolicy({ isDev, mediaUploadOrigin }));
  }
  return response;
}

function redirectTo(targetPath: string, from: URL): NextResponse {
  const destination = new URL(targetPath, from.origin);
  copyTrackingParams(from.searchParams, destination.searchParams);
  const response = NextResponse.redirect(destination, 301);
  // Without a limit a browser keeps a 301 for good, also after the page has been published again.
  response.headers.set("Cache-Control", "private, max-age=300");
  return response;
}

type RedirectLookup = { answered: boolean; targetPath: string | null; cacheable: boolean };

async function lookUpRedirect(apiBase: string, path: string): Promise<RedirectLookup> {
  let result: RedirectLookup = { answered: false, targetPath: null, cacheable: false };
  try {
    const res = await fetch(`${apiBase}/api/v1/store/redirects?path=${encodeURIComponent(path)}`, {
      method: "GET",
      headers: { Accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(REDIRECT_LOOKUP_TIMEOUT_MS)
    });
    if (res.ok) {
      const body = (await res.json()) as { targetPath?: unknown };
      result = {
        answered: true,
        targetPath: typeof body?.targetPath === "string" ? body.targetPath : null,
        cacheable: true
      };
    } else {
      result = { answered: !isUpstreamOutageStatus(res.status), targetPath: null, cacheable: res.status === 404 };
    }
  } catch {
    // Fail open without caching transient network/timeout errors.
  }
  recordRedirectLookup(result.answered);
  return result;
}

const UNAVAILABLE_HTML = `<!DOCTYPE html>
<html lang="vi">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Không thể tải nội dung lúc này</title></head>
<body><main><h1>Không thể tải nội dung lúc này</h1><p>Hệ thống đang gián đoạn. Vui lòng thử lại sau ít phút.</p><p><a href="">Thử lại</a></p></main></body>
</html>
`;

type FailedPage = { body: string; contentType: string };

const HTML = "text/html; charset=utf-8";
const STATIC_FAILURE: FailedPage = { body: UNAVAILABLE_HTML, contentType: HTML };
const probes = new Map<string, Promise<FailedPage | null>>();

/** Renders the page once without the visitor's cookies. Null means the normal render can go ahead. */
async function probePage(origin: string, pathAndQuery: string, path: string): Promise<FailedPage | null> {
  try {
    const page = await fetch(`${origin}${pathAndQuery}`, {
      method: "GET",
      headers: { Accept: "text/html", [OUTAGE_PROBE_HEADER]: OUTAGE_PROBE_TOKEN },
      cache: "no-store",
      redirect: "manual",
      signal: AbortSignal.timeout(OUTAGE_PROBE_TIMEOUT_MS)
    });
    if (page.status < 500) {
      await page.body?.cancel();
      return null;
    }
    return { body: await page.text(), contentType: page.headers.get("content-type") ?? HTML };
  } catch (error) {
    if ((error as Error)?.name !== "TimeoutError") return null;
    // The page may just be slow: only an API that does not answer now either makes it an outage.
    const apiBase = resolveApiInternalBaseUrl();
    return !apiBase || (await lookUpRedirect(apiBase, path)).answered ? null : STATIC_FAILURE;
  }
}

/**
 * A page that throws always answers 500 in Next.js. When the API may be down, render the page once from here:
 * if it has no cached copy left, answer 503 + Retry-After so crawlers come back instead of dropping the URL.
 */
async function outageAnswer(request: NextRequest, url: URL): Promise<Response | null> {
  const port = process.env.PORT;
  const destination = request.headers.get("sec-fetch-dest");
  if (!port || (destination && destination !== "document")) return null;

  const key = `${url.pathname}${url.search}`;
  let probe = probes.get(key);
  if (!probe) {
    // Unchecked is not failed: the page may still have a good cached copy.
    if (probes.size >= MAX_OUTAGE_PROBES) return null;
    probe = probePage(`http://127.0.0.1:${port}`, key, url.pathname).finally(() => probes.delete(key));
    probes.set(key, probe);
  }
  const failed = await probe;
  return failed && outageResponse(request.method === "HEAD" ? null : failed.body, failed.contentType);
}

/**
 * BR-CAT-16: a printed label goes to the current product page. Never cached or permanent, because the page
 * behind a label may move. Anything customers may not see falls through to app/q/[code], which answers 404.
 */
async function openProductQr(request: NextRequest, url: URL): Promise<Response> {
  const result = await resolveProductQr(url.pathname);
  let response: Response;
  if (result.kind === "found") {
    const destination = new URL(result.path, url.origin);
    copyTrackingParams(url.searchParams, destination.searchParams);
    response = NextResponse.redirect(destination, 302);
  } else if (result.kind === "unavailable") {
    response = outageResponse(request.method === "HEAD" ? null : UNAVAILABLE_HTML, HTML);
  } else {
    // No request path: a mistyped label is not a broken link for the 404 report.
    response = nextWithCleanedHeaders(request);
  }
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("X-Robots-Tag", PRODUCT_QR_ROBOTS);
  return response;
}

/**
 * Next 16 proxy (replaces middleware.ts with zero deprecation warnings):
 * 1. BR-SEO-01 / AC-P3-10: 308 permanent URL normalization (lowercase + strip trailing slash + collapse //) in 1 hop.
 * 2. BR-SEO-03: 301 permanent redirect lookup via GET /api/v1/store/redirects?path= with bounded LRU + 30s TTL cache
 *    (immediately cleared by POST /api/revalidate on tag "redirects").
 * 3. BR-SEO-96 / GAP-P317-01: sanitize x-tp-request-path so Server Component not-found.tsx reads trusted pathname only.
 * 4. While the API is down, a public page without a cached copy answers 503 + Retry-After. Known limit: when
 *    the lookup still works, is cached, or does not exist (home, search), the outage is only learned from the
 *    first page that fails, so that one request answers 500 (again after 30 s without a failure). Avoiding it
 *    would mean rendering every page twice.
 *    Pages asked for while MAX_OUTAGE_PROBES checks are running are not checked and may answer 500 too.
 */
export async function proxy(request: NextRequest): Promise<Response> {
  const method = request.method.toUpperCase();
  if (method !== "GET" && method !== "HEAD") {
    return nextWithCleanedHeaders(request);
  }

  const rawUrl = new URL(request.url);
  const rawPathname = rawUrl.pathname;
  if (isProductQrPath(rawPathname)) return openProductQr(request, rawUrl);
  if (shouldSkipProxyNormalization(rawPathname)) {
    return nextWithCleanedHeaders(request);
  }

  // 1. 308 normalization (BR-SEO-01): strip trailing slash, collapse slashes, lowercase path
  const normalizedPathname = normalizeCanonicalPath(rawPathname);
  if (normalizedPathname !== rawPathname) {
    const destination = new URL(`${normalizedPathname}${rawUrl.search}`, rawUrl.origin);
    return NextResponse.redirect(destination, 308);
  }

  if (request.headers.get(OUTAGE_PROBE_HEADER) === OUTAGE_PROBE_TOKEN) {
    return nextWithCleanedHeaders(request);
  }

  // 2. 301 redirect lookup via backend content.redirects (BR-SEO-03) with bounded LRU + TTL cache
  const isLookupPath = isCanonicalPublicLookupPath(normalizedPathname);
  let lookupFailed = false;
  if (isLookupPath) {
    const cached = getCachedRedirect(normalizedPathname);
    let targetPath = cached.hit ? cached.targetPath : null;
    const apiBase = resolveApiInternalBaseUrl();
    if (!cached.hit && apiBase) {
      const generation = getRedirectCacheGeneration();
      const lookup = await lookUpRedirect(apiBase, normalizedPathname);
      lookupFailed = !lookup.answered;
      if (isSafeInternalRedirectPath(lookup.targetPath) && lookup.targetPath !== normalizedPathname) {
        targetPath = lookup.targetPath;
      }
      if (lookup.cacheable) setCachedRedirect(normalizedPathname, targetPath, { generation });
    }
    if (isSafeInternalRedirectPath(targetPath) && targetPath !== normalizedPathname) {
      return redirectTo(targetPath, rawUrl);
    }
  }

  const isOutageChecked = isLookupPath || normalizedPathname === "/" || normalizedPathname === "/tim-kiem";
  if (isOutageChecked && (lookupFailed || isOutageSuspected())) {
    const unavailable = await outageAnswer(request, rawUrl);
    if (unavailable) return unavailable;
  }

  return nextWithCleanedHeaders(request, normalizedPathname);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image).*)"]
};
