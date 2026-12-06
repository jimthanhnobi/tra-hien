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
  if (!cookieHeader || !cookieName) return null;
  const parts = cookieHeader.split(";");
  for (const part of parts) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const name = part.slice(0, idx).trim();
    if (name === cookieName) {
      return part.slice(idx + 1).trim();
    }
  }
  return null;
}

/**
 * Parses `tp_consent` cookie strictly (0 PII, version 1, boolean analytics flag).
 * Fail-closed: any missing, malformed, oversized, or unexpected value returns `"unknown"`.
 */
export function parseConsentCookieValue(rawValue: string | null | undefined): ConsentState {
  if (!rawValue || rawValue.length > MAX_RAW_CONSENT_COOKIE_LENGTH) {
    return "unknown";
  }

  let candidate = rawValue.trim();
  if (!candidate.startsWith("{") && candidate.includes("%")) {
    try {
      candidate = decodeURIComponent(candidate).trim();
    } catch {
      return "unknown";
    }
  }

  if (!candidate.startsWith("{") || !candidate.endsWith("}")) {
    return "unknown";
  }

  try {
    const parsed = JSON.parse(candidate) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return "unknown";
    }
    const rec = parsed as Record<string, unknown>;
    if (rec.v !== 1 || typeof rec.analytics !== "boolean") {
      return "unknown";
    }
    return rec.analytics ? "granted" : "denied";
  } catch {
    return "unknown";
  }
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
  const encoded = encodeURIComponent(JSON.stringify(payload));
  const attrs = [
    `${CONSENT_COOKIE_NAME}=${encoded}`,
    "Path=/",
    `Max-Age=${CONSENT_COOKIE_MAX_AGE_SECONDS}`,
    "SameSite=Lax"
  ];
  if (options?.secure) {
    attrs.push("Secure");
  }
  return attrs.join("; ");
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
