import { readCookieValue } from "@/lib/analytics/consent";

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
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  let out = "";
  for (let i = 0; i < trimmed.length && out.length < MAX_UTM_VALUE_LENGTH; i++) {
    const code = trimmed.charCodeAt(i);
    if (code >= 65 && code <= 90) {
      out += String.fromCharCode(code + 32);
    } else if (
      (code >= 97 && code <= 122) ||
      (code >= 48 && code <= 57) ||
      code === 45 || // -
      code === 95 || // _
      code === 46 // .
    ) {
      out += trimmed[i];
    }
  }
  return out.length > 0 ? out : null;
}

/**
 * Mirrors backend `CheckoutUtm.SanitizeAsciiHost`:
 * accepts http(s) URL or hostname, strips path/query/credentials, lowercase `[a-z0-9.-]`,
 * trims leading/trailing dots, bounded to 100 characters.
 */
export function sanitizeReferrerHost(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let candidate = raw.trim();
  if (!candidate) return null;

  if (candidate.includes("://")) {
    try {
      const parsed = new URL(candidate);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        return null;
      }
      candidate = parsed.hostname;
    } catch {
      return null;
    }
  } else if (/[/:?#\s]/.test(candidate)) {
    return null;
  }

  let out = "";
  for (let i = 0; i < candidate.length && out.length < MAX_UTM_VALUE_LENGTH; i++) {
    const code = candidate.charCodeAt(i);
    if (code >= 65 && code <= 90) {
      out += String.fromCharCode(code + 32);
    } else if (
      (code >= 97 && code <= 122) ||
      (code >= 48 && code <= 57) ||
      code === 45 || // -
      code === 46 // .
    ) {
      out += candidate[i];
    }
  }

  const trimmedDots = out.replace(/^\.+|\.+$/g, "");
  return trimmedDots.length > 0 ? trimmedDots : null;
}

export function hasAnyUtmField(utm: FirstTouchUtm | null | undefined): boolean {
  if (!utm) return false;
  return Boolean(utm.utm_source || utm.utm_medium || utm.utm_campaign || utm.referrer_host);
}

export function parseUtmCookieValue(rawValue: string | null | undefined): FirstTouchUtm | null {
  if (!rawValue || rawValue.length > MAX_RAW_UTM_COOKIE_LENGTH) {
    return null;
  }

  let candidate = rawValue.trim();
  if (!candidate.startsWith("{") && candidate.includes("%")) {
    try {
      candidate = decodeURIComponent(candidate).trim();
    } catch {
      return null;
    }
  }

  if (candidate.length > MAX_RAW_UTM_COOKIE_LENGTH || !candidate.startsWith("{") || !candidate.endsWith("}")) {
    return null;
  }

  try {
    const parsed = JSON.parse(candidate) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return null;
    }
    const rec = parsed as Record<string, unknown>;
    const result: FirstTouchUtm = {};

    if (typeof rec.utm_source === "string") {
      const val = sanitizeUtmToken(rec.utm_source);
      if (val) result.utm_source = val;
    }
    if (typeof rec.utm_medium === "string") {
      const val = sanitizeUtmToken(rec.utm_medium);
      if (val) result.utm_medium = val;
    }
    if (typeof rec.utm_campaign === "string") {
      const val = sanitizeUtmToken(rec.utm_campaign);
      if (val) result.utm_campaign = val;
    }
    if (typeof rec.referrer_host === "string") {
      const val = sanitizeReferrerHost(rec.referrer_host);
      if (val) result.referrer_host = val;
    }

    return hasAnyUtmField(result) ? result : null;
  } catch {
    return null;
  }
}

export function parseUtmFromCookieHeader(cookieHeader: string): FirstTouchUtm | null {
  return parseUtmCookieValue(readCookieValue(cookieHeader, UTM_COOKIE_NAME));
}

export function extractUtmFromVisit(input: {
  search: string;
  referrer?: string | null;
  currentHostname?: string | null;
}): FirstTouchUtm | null {
  const params = new URLSearchParams(input.search.startsWith("?") ? input.search.slice(1) : input.search);
  const result: FirstTouchUtm = {};

  const source = sanitizeUtmToken(params.get("utm_source"));
  const medium = sanitizeUtmToken(params.get("utm_medium"));
  const campaign = sanitizeUtmToken(params.get("utm_campaign"));

  if (source) result.utm_source = source;
  if (medium) result.utm_medium = medium;
  if (campaign) result.utm_campaign = campaign;

  const currentHost = sanitizeReferrerHost(input.currentHostname);
  const refHost = sanitizeReferrerHost(input.referrer);
  if (refHost && (!currentHost || refHost !== currentHost)) {
    result.referrer_host = refHost;
  }

  return hasAnyUtmField(result) ? result : null;
}

export function buildUtmCookieString(
  utm: FirstTouchUtm,
  options?: { secure?: boolean }
): string | null {
  const canonical: FirstTouchUtm = {};
  const source = sanitizeUtmToken(utm.utm_source);
  const medium = sanitizeUtmToken(utm.utm_medium);
  const campaign = sanitizeUtmToken(utm.utm_campaign);
  const referrerHost = sanitizeReferrerHost(utm.referrer_host);

  if (source) canonical.utm_source = source;
  if (medium) canonical.utm_medium = medium;
  if (campaign) canonical.utm_campaign = campaign;
  if (referrerHost) canonical.referrer_host = referrerHost;

  if (!hasAnyUtmField(canonical)) return null;

  const encoded = encodeURIComponent(JSON.stringify(canonical));
  if (encoded.length > MAX_RAW_UTM_COOKIE_LENGTH) return null;

  const attrs = [
    `${UTM_COOKIE_NAME}=${encoded}`,
    "Path=/",
    `Max-Age=${UTM_COOKIE_MAX_AGE_SECONDS}`,
    "SameSite=Lax"
  ];
  if (options?.secure) {
    attrs.push("Secure");
  }
  return attrs.join("; ");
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
  if (existing && hasAnyUtmField(existing)) {
    return { shouldWrite: false, cookieString: null, value: existing };
  }

  const extracted = extractUtmFromVisit({
    search: input.search,
    referrer: input.referrer,
    currentHostname: input.currentHostname
  });
  if (!extracted) {
    return { shouldWrite: false, cookieString: null, value: null };
  }

  const cookieString = buildUtmCookieString(extracted, { secure: input.secure });
  if (!cookieString) {
    return { shouldWrite: false, cookieString: null, value: null };
  }

  return { shouldWrite: true, cookieString, value: extracted };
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
