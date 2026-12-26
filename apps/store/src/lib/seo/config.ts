import type { PublicSettings } from "@/lib/server-api";

export const DEFAULT_SITE_URL = "https://tratamgiao.vn";
export const DEFAULT_BRAND_NAME = "Trà Tâm Giao";

const CANONICAL_SEGMENT_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const NON_REDIRECT_PREFIXES = [
  "/_next",
  "/api",
  "/og",
  "/gio-hang",
  "/thanh-toan",
  "/tai-khoan",
  "/tra-cuu-don",
  "/tim-kiem",
  "/dat-hang-thanh-cong",
  "/danh-gia",
  "/feeds",
  "/r",
  "/q"
] as const;

export function resolveSiteUrl(): string {
  const raw = process.env.SITE_URL?.trim();
  if (!raw) return DEFAULT_SITE_URL;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return DEFAULT_SITE_URL;
    }
    return parsed.origin + parsed.pathname.replace(/\/+$/, "");
  } catch {
    return DEFAULT_SITE_URL;
  }
}

export function resolveSiteHost(): string {
  try {
    return new URL(resolveSiteUrl()).host;
  } catch {
    return new URL(DEFAULT_SITE_URL).host;
  }
}

export function isValidSlug(slug: string): boolean {
  return slug.length > 0 && slug.length <= 80 && CANONICAL_SEGMENT_RE.test(slug);
}

/**
 * Fail-closed site indexability gate (BR-SEO-12, AC-P3-09):
 * - Explicit SITE_INDEXABLE=false always wins (even if backend says true).
 * - Explicit SITE_INDEXABLE=true requires backend not explicitly false.
 * - Unset SITE_INDEXABLE defers to backend's fail-closed PublicSettings.seo.siteIndexable
 *   (false whenever unset or API unreachable).
 */
export function isSiteIndexable(settings?: PublicSettings | null): boolean {
  const raw = process.env.SITE_INDEXABLE?.trim().toLowerCase();
  if (raw === "false" || raw === "0") return false;
  if (raw === "true" || raw === "1") {
    return settings?.seo?.siteIndexable !== false;
  }
  return settings?.seo?.siteIndexable === true;
}

/** True when neither the environment nor the API can say whether the site is indexable. */
export function isSiteIndexableUnknown(settings: PublicSettings | null): boolean {
  const raw = process.env.SITE_INDEXABLE?.trim().toLowerCase();
  return !settings && !["true", "1", "false", "0"].includes(raw ?? "");
}

/** Lettering set beside the logo mark; every other place uses the full brand name. */
export const LOGO_WORDMARK = "TÂM GIAO";

export function resolveBrandName(settings?: PublicSettings | null): string {
  const seoBrand = settings?.seo?.brandName?.trim();
  if (seoBrand) return seoBrand;
  const siteName = settings?.site?.name?.trim();
  if (siteName) return siteName;
  return DEFAULT_BRAND_NAME;
}

/**
 * BR-SEO-01: lowercase path, collapse duplicate slashes, strip trailing slash (except root "/").
 */
export function normalizeCanonicalPath(pathname: string): string {
  if (!pathname || pathname === "/") return "/";
  let normalized = pathname.replace(/\/{2,}/g, "/");
  if (normalized.length > 1 && normalized.endsWith("/")) {
    normalized = normalized.replace(/\/+$/, "") || "/";
  }
  return normalized.toLowerCase();
}

export function shouldSkipProxyNormalization(pathname: string): boolean {
  if (
    pathname.startsWith("/_next/") ||
    pathname.startsWith("/api/") ||
    pathname === "/api" ||
    pathname === "/og" ||
    pathname === "/robots.txt" ||
    pathname === "/favicon.ico" ||
    pathname === "/icon-96.png" ||
    pathname === "/icon-192.png" ||
    pathname === "/apple-touch-icon.png" ||
    pathname === "/sitemap.xml" ||
    /^\/sitemap-[a-z]+\.xml$/.test(pathname) ||
    pathname === "/feeds/google-merchant.xml" ||
    pathname.startsWith("/r/") ||
    pathname.startsWith("/q/") ||
    pathname.startsWith("/danh-gia/") ||
    pathname.startsWith("/dat-hang-thanh-cong/")
  ) {
    return true;
  }
  return false;
}

export function isCanonicalPublicLookupPath(pathname: string): boolean {
  if (!pathname || pathname === "/" || pathname.length > 240 || !pathname.startsWith("/")) {
    return false;
  }
  for (const prefix of NON_REDIRECT_PREFIXES) {
    if (pathname === prefix || pathname.startsWith(`${prefix}/`)) {
      return false;
    }
  }
  const segments = pathname.slice(1).split("/");
  return segments.length > 0 && segments.every((seg) => CANONICAL_SEGMENT_RE.test(seg));
}

const TRACKING_PARAM_RE = /^(utm_[a-z_]+|gclid|gbraid|wbraid|dclid|gclsrc|srsltid|fbclid|ttclid|msclkid|zarsrc)$/i;

/**
 * For a 301 target: campaign parameters survive (they never change the canonical, BR-SEO-02),
 * anything else belonged to the old page (page number, filter, variant) and is dropped.
 */
export function copyTrackingParams(from: URLSearchParams, to: URLSearchParams): void {
  for (const [name, value] of from) {
    if (TRACKING_PARAM_RE.test(name)) to.append(name, value);
  }
}

/** Same rule for a page that sends the visitor on: without it the order loses its source (BR-MKT-09). */
export function withTrackingParams(
  href: string,
  raw: Record<string, string | string[] | undefined>
): string {
  const from = new URLSearchParams();
  for (const [name, value] of Object.entries(raw)) {
    for (const item of [value ?? []].flat()) from.append(name, item);
  }
  const kept = new URLSearchParams();
  copyTrackingParams(from, kept);
  if (kept.size === 0) return href;
  return `${href}${href.includes("?") ? "&" : "?"}${kept}`;
}

export function isSafeInternalRedirectPath(targetPath: string | null | undefined): targetPath is string {
  if (!targetPath || !targetPath.startsWith("/") || targetPath.startsWith("//")) {
    return false;
  }
  if (targetPath.includes("\\") || /[\u0000-\u001f\u007f]/.test(targetPath)) {
    return false;
  }
  return true;
}
