import { buildJsonCookie, parseJsonCookie, readCookieValue } from "@/lib/analytics/consent";

/**
 * BR-MKT-09 & BR-SEO-95: First-touch attribution cookie `tp_utm` (independent of GA4 consent).
 * Strictly allowlists the exact 4 ASCII keys parsed by backend `CheckoutUtm.cs`:
 * `utm_source`, `utm_medium`, `utm_campaign`, `referrer_host` (30 days, SameSite=Lax, 0 PII).
 */
export const UTM_COOKIE_NAME = "tp_utm";
export const UTM_COOKIE_MAX_AGE_SECONDS = 30 * 24 * 60 * 60; // 30 days = 2,592,000s
const MAX_RAW_UTM_COOKIE_LENGTH = 2048;
const MAX_UTM_VALUE_LENGTH = 100;

export type FirstTouchUtm = {
  utm_source?: string;
  utm_medium?: string;
  utm_campaign?: string;
  referrer_host?: string;
};

/**
 * Mirrors backend `CheckoutUtm.SanitizeAsciiToken`:
 * lowercase ASCII `[a-z0-9._-]`, bounded to 100 characters.
 */
export function sanitizeUtmToken(raw: string | null | undefined): string | null {
  return (raw ?? "").replace(/[^A-Za-z0-9._-]+/g, "").slice(0, MAX_UTM_VALUE_LENGTH).toLowerCase() || null;
}

/**
 * Mirrors backend `CheckoutUtm.SanitizeAsciiHost`:
 * accepts http(s) URL or hostname, strips path/query/credentials, lowercase `[a-z0-9.-]`,
 * trims leading/trailing dots, bounded to 100 characters.
 */
export function sanitizeReferrerHost(raw: string | null | undefined): string | null {
  let host = (raw ?? "").trim();
  if (host.includes("://")) {
    try {
      const parsed = new URL(host);
      if (!/^https?:$/.test(parsed.protocol)) return null;
      host = parsed.hostname;
    } catch {
      return null;
    }
  } else if (/[/:?#\s]/.test(host)) {
    return null;
  }
  return sanitizeUtmToken(host.replace(/_/g, ""))?.replace(/^\.+|\.+$/g, "") || null;
}

export function hasAnyUtmField(utm: FirstTouchUtm | null | undefined): boolean {
  return Boolean(utm && (utm.utm_source || utm.utm_medium || utm.utm_campaign || utm.referrer_host));
}

/** Keeps only the four allowed fields, each cleaned; `null` when nothing is left. */
function canonicalUtm(read: (key: keyof FirstTouchUtm) => unknown): FirstTouchUtm | null {
  const result: FirstTouchUtm = {};
  for (const key of ["utm_source", "utm_medium", "utm_campaign", "referrer_host"] as const) {
    const raw = read(key);
    const value = typeof raw === "string" ? (key === "referrer_host" ? sanitizeReferrerHost : sanitizeUtmToken)(raw) : null;
    if (value) result[key] = value;
  }
  return hasAnyUtmField(result) ? result : null;
}

export function parseUtmCookieValue(rawValue: string | null | undefined): FirstTouchUtm | null {
  const stored = parseJsonCookie(rawValue, MAX_RAW_UTM_COOKIE_LENGTH);
  return stored && canonicalUtm((key) => stored[key]);
}

export function parseUtmFromCookieHeader(cookieHeader: string): FirstTouchUtm | null {
  return parseUtmCookieValue(readCookieValue(cookieHeader, UTM_COOKIE_NAME));
}

export function extractUtmFromVisit(input: {
  search: string;
  referrer?: string | null;
  currentHostname?: string | null;
}): FirstTouchUtm | null {
  const params = new URLSearchParams(input.search.replace(/^\?/, ""));
  const referrerHost = sanitizeReferrerHost(input.referrer);
  return canonicalUtm((key) =>
    key !== "referrer_host" ? params.get(key) : referrerHost !== sanitizeReferrerHost(input.currentHostname) ? referrerHost : null
  );
}

export function buildUtmCookieString(
  utm: FirstTouchUtm,
  options?: { secure?: boolean }
): string | null {
  const canonical = canonicalUtm((key) => utm[key]);
  if (!canonical) return null;

  const encoded = encodeURIComponent(JSON.stringify(canonical));
  return encoded.length > MAX_RAW_UTM_COOKIE_LENGTH
    ? null
    : buildJsonCookie(UTM_COOKIE_NAME, encoded, UTM_COOKIE_MAX_AGE_SECONDS, options?.secure);
}

/**
 * Pure first-touch resolver: if a valid `tp_utm` cookie already exists, never overwrites it.
 */
export function resolveFirstTouchUtmCapture(input: {
  existingCookieHeader: string;
  search: string;
  referrer?: string | null;
  currentHostname?: string | null;
  secure?: boolean;
}): { shouldWrite: boolean; cookieString: string | null; value: FirstTouchUtm | null } {
  const existing = parseUtmFromCookieHeader(input.existingCookieHeader);
  if (existing) return { shouldWrite: false, cookieString: null, value: existing };

  const extracted = extractUtmFromVisit(input);
  const cookieString = extracted && buildUtmCookieString(extracted, input);
  return { shouldWrite: Boolean(cookieString), cookieString, value: cookieString ? extracted : null };
}

export function captureFirstTouchUtmInBrowser(): FirstTouchUtm | null {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return null;
  }
  const result = resolveFirstTouchUtmCapture({
    existingCookieHeader: document.cookie ?? "",
    search: window.location.search ?? "",
    referrer: document.referrer ?? "",
    currentHostname: window.location.hostname ?? "",
    secure: window.location.protocol === "https:"
  });
  if (result.shouldWrite && result.cookieString) {
    document.cookie = result.cookieString;
  }
  return result.value;
}
