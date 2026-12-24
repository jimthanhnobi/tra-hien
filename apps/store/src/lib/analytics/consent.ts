export const CONSENT_COOKIE_NAME = "tp_consent";
export const CONSENT_COOKIE_MAX_AGE_SECONDS = 180 * 24 * 60 * 60; // 180 days = 15,552,000s
const MAX_RAW_CONSENT_COOKIE_LENGTH = 512;

export type ConsentDecision = "granted" | "denied";
export type ConsentState = "unknown" | ConsentDecision;

type StoredConsentPayload = {
  v: 1;
  analytics: boolean;
};

export function readCookieValue(cookieHeader: string, cookieName: string): string | null {
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx > 0 && part.slice(0, idx).trim() === cookieName) return part.slice(idx + 1).trim();
  }
  return null;
}

/** First-party cookie for the whole shop, `SameSite=Lax`, and `Secure` on HTTPS. */
export function buildJsonCookie(name: string, encodedValue: string, maxAgeSeconds: number, secure?: boolean): string {
  return `${name}=${encodedValue}; Path=/; Max-Age=${maxAgeSeconds}; SameSite=Lax${secure ? "; Secure" : ""}`;
}

/** Reads a cookie value that must hold one JSON object, plain or percent-encoded; anything else is `null`. */
export function parseJsonCookie(rawValue: string | null | undefined, maxLength: number): Record<string, unknown> | null {
  if (!rawValue || rawValue.length > maxLength) return null;
  try {
    let text = rawValue.trim();
    if (!text.startsWith("{")) text = decodeURIComponent(text).trim();
    const parsed: unknown = text.startsWith("{") ? JSON.parse(text) : null;
    return parsed as Record<string, unknown> | null;
  } catch {
    return null;
  }
}

/**
 * Parses `tp_consent` cookie strictly (0 PII, version 1, boolean analytics flag).
 * Fail-closed: any missing, malformed, oversized, or unexpected value returns `"unknown"`.
 */
export function parseConsentCookieValue(rawValue: string | null | undefined): ConsentState {
  const stored = parseJsonCookie(rawValue, MAX_RAW_CONSENT_COOKIE_LENGTH);
  if (stored?.v !== 1 || typeof stored.analytics !== "boolean") return "unknown";
  return stored.analytics ? "granted" : "denied";
}

export function parseConsentFromCookieHeader(cookieHeader: string): ConsentState {
  return parseConsentCookieValue(readCookieValue(cookieHeader, CONSENT_COOKIE_NAME));
}

export function isAnalyticsGranted(state: ConsentState): boolean {
  return state === "granted";
}

/**
 * Serializes `tp_consent` cookie string with 0 PII:
 * `SameSite=Lax`, 180-day `Max-Age=15552000`, `Path=/`, and `Secure` on HTTPS.
 */
export function buildConsentCookieString(
  decision: ConsentDecision,
  options?: { secure?: boolean }
): string {
  const payload: StoredConsentPayload = {
    v: 1,
    analytics: decision === "granted"
  };
  return buildJsonCookie(CONSENT_COOKIE_NAME, encodeURIComponent(JSON.stringify(payload)), CONSENT_COOKIE_MAX_AGE_SECONDS, options?.secure);
}

export function readConsentStateFromDocument(): ConsentState {
  if (typeof document === "undefined") return "unknown";
  return parseConsentFromCookieHeader(document.cookie ?? "");
}

export function writeConsentStateToDocument(decision: ConsentDecision): string | null {
  if (typeof document === "undefined" || typeof window === "undefined") return null;
  const cookieString = buildConsentCookieString(decision, {
    secure: window.location.protocol === "https:"
  });
  document.cookie = cookieString;
  return cookieString;
}
