import { isIP } from "node:net";
import { parseConsentFromCookieHeader, readCookieValue } from "@/lib/analytics/consent";
import { isSafeInternalRedirectPath } from "@/lib/seo/config";
import {
  extractReferrerHost,
  STORE_INTERNAL_SECRET_HEADER
} from "@/lib/seo/not-found";
import { resolveApiInternalBaseUrl } from "@/lib/server-api";

export const ATTR_COOKIE_NAME = "tp_attr";
export const VISITOR_COOKIE_NAME = "tp_vid";
export const STORE_CLIENT_IP_HEADER = "X-Store-Client-Ip";
export const ATTR_COOKIE_MAX_AGE_SECONDS = 30 * 24 * 60 * 60; // 30 days = 2,592,000s
export const VISITOR_COOKIE_MAX_AGE_SECONDS = 365 * 24 * 60 * 60; // 365 days, non-PII random UUID
export const LINK_CLICK_TIMEOUT_MS = 1500;

const TRACKING_CODE_RE = /^[A-Za-z0-9]{6,12}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_TARGET_PATH_LENGTH = 500;
const MAX_USER_AGENT_LENGTH = 512;
const MAX_CLIENT_IP_LENGTH = 64;

export interface TrackingLinkClickResponse {
  targetPath: string;
  setAttribution: boolean;
  visitorId: string | null;
  clickedAt: string | null;
}

export interface ResolveTrackingClickInput {
  code: string | null | undefined;
  cookieHeader: string | null | undefined;
  referer: string | null | undefined;
  host: string | null | undefined;
  userAgent: string | null | undefined;
  clientIp?: string | null | undefined;
  fetchImpl?: typeof fetch;
  apiBaseUrl?: string | null;
  internalSecret?: string | null;
  timeoutMs?: number;
}

export function isValidTrackingCode(code: string | null | undefined): code is string {
  return typeof code === "string" && TRACKING_CODE_RE.test(code);
}

export function isValidUuid(value: string | null | undefined): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

/**
 * Second-layer Open Redirect defense (BR-MKT-04 / GAP-P5-04):
 * Uses shared isSafeInternalRedirectPath plus whitespace, length, and dot-segment checks.
 */
export function resolveSafeRedirectTarget(targetPath: string | null | undefined): string {
  if (!isSafeInternalRedirectPath(targetPath)) {
    return "/";
  }
  if (targetPath.length > MAX_TARGET_PATH_LENGTH || /\s/.test(targetPath)) {
    return "/";
  }
  const pathOnly = targetPath.split(/[?#]/, 1)[0] ?? "";
  if (!pathOnly.startsWith("/") || pathOnly.startsWith("//")) {
    return "/";
  }
  for (const segment of pathOnly.split("/").filter(Boolean)) {
    if (segment === "." || segment === "..") {
      return "/";
    }
  }
  return targetPath;
}

export function parseVisitorIdFromCookieHeader(cookieHeader: string | null | undefined): string | null {
  if (!cookieHeader) return null;
  const raw = readCookieValue(cookieHeader, VISITOR_COOKIE_NAME);
  if (!raw) return null;
  const trimmed = raw.trim();
  return isValidUuid(trimmed) ? trimmed : null;
}

export function buildAttrCookieValue(code: string, clickedAt: string): string {
  return JSON.stringify({ link_code: code, clicked_at: clickedAt });
}

function normalizeIpCandidate(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_CLIENT_IP_LENGTH || /[\u0000-\u001F\u007F\s%]/.test(trimmed)) {
    return null;
  }

  let candidate = trimmed;
  if (candidate.startsWith("[")) {
    const bracketed = /^\[([^\]]+)\](?::(\d{1,5}))?$/.exec(candidate);
    if (!bracketed) return null;
    if (bracketed[2] !== undefined) {
      const port = Number(bracketed[2]);
      if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
    }
    candidate = bracketed[1];
  } else if (candidate.includes(".") && candidate.indexOf(":") !== -1 && candidate.indexOf(":") === candidate.lastIndexOf(":")) {
    const colonIdx = candidate.indexOf(":");
    const portStr = candidate.slice(colonIdx + 1);
    if (!/^\d{1,5}$/.test(portStr)) return null;
    const port = Number(portStr);
    if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
    candidate = candidate.slice(0, colonIdx);
  }

  return isIP(candidate) !== 0 ? candidate : null;
}

/**
 * Extracts a validated client IP from reverse-proxy headers (X-Forwarded-For / X-Real-IP)
 * solely for internal rate-limit partitioning (X-Store-Client-Ip); never persisted or logged.
 */
export function extractClientIp(
  forwardedFor: string | null | undefined,
  realIp?: string | null | undefined
): string | null {
  if (forwardedFor) {
    const firstHop = forwardedFor.split(",", 1)[0];
    const normalized = normalizeIpCandidate(firstHop);
    if (normalized) return normalized;
  }
  return normalizeIpCandidate(realIp);
}

export function isSecureRequest(url: string, forwardedProto: string | null | undefined): boolean {
  const proto = forwardedProto?.split(",")[0]?.trim().toLowerCase();
  if (proto === "https") return true;
  if (proto === "http") return false;
  try {
    return new URL(url).protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * Server-side click resolution for GET /r/[code] (BR-MKT-04 / GAP-P5-03 / GAP-P5-04).
 * Fail-safe: any invalid code, missing secret, upstream error, timeout, or unsafe targetPath resolves to "/" without setting attribution cookies.
 */
export async function resolveTrackingLinkClick(
  input: ResolveTrackingClickInput
): Promise<TrackingLinkClickResponse> {
  const fallback: TrackingLinkClickResponse = {
    targetPath: "/",
    setAttribution: false,
    visitorId: null,
    clickedAt: null
  };

  if (!isValidTrackingCode(input.code)) {
    return fallback;
  }

  const apiBase = input.apiBaseUrl !== undefined ? input.apiBaseUrl : resolveApiInternalBaseUrl();
  const secret =
    input.internalSecret !== undefined
      ? input.internalSecret?.trim()
      : process.env.STORE_INTERNAL_SECRET?.trim();
  if (!apiBase || !secret) {
    return fallback;
  }

  const cookieHeader = input.cookieHeader ?? "";
  const visitorId = parseVisitorIdFromCookieHeader(cookieHeader);
  const hasCookieConsent = parseConsentFromCookieHeader(cookieHeader) === "granted";
  const referrerHost = extractReferrerHost(input.referer, input.host);
  const userAgent = input.userAgent?.trim().slice(0, MAX_USER_AGENT_LENGTH) || null;
  const safeClientIp = normalizeIpCandidate(input.clientIp);
  const fetcher = input.fetchImpl ?? fetch;
  const timeoutMs = input.timeoutMs ?? LINK_CLICK_TIMEOUT_MS;

  const requestHeaders: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json",
    [STORE_INTERNAL_SECRET_HEADER]: secret
  };
  if (safeClientIp) {
    requestHeaders[STORE_CLIENT_IP_HEADER] = safeClientIp;
  }

  try {
    const res = await fetcher(
      `${apiBase}/api/v1/store/links/${encodeURIComponent(input.code)}/click`,
      {
        method: "POST",
        headers: requestHeaders,
        body: JSON.stringify({
          visitorId,
          userAgent,
          referrerHost,
          hasCookieConsent
        }),
        cache: "no-store",
        signal: AbortSignal.timeout(timeoutMs)
      }
    );

    if (!res.ok) {
      return fallback;
    }

    const raw = (await res.json()) as Record<string, unknown> | null;
    if (!raw || typeof raw !== "object") {
      return fallback;
    }

    const safeTarget = resolveSafeRedirectTarget(
      typeof raw.targetPath === "string" ? raw.targetPath : null
    );
    const setAttribution = raw.setAttribution === true;
    const returnedVisitorId =
      typeof raw.visitorId === "string" && isValidUuid(raw.visitorId)
        ? raw.visitorId
        : null;
    const clickedAt =
      typeof raw.clickedAt === "string" && !Number.isNaN(Date.parse(raw.clickedAt))
        ? raw.clickedAt
        : null;

    if (!setAttribution || !returnedVisitorId || !clickedAt) {
      return {
        targetPath: safeTarget,
        setAttribution: false,
        visitorId: null,
        clickedAt: null
      };
    }

    return {
      targetPath: safeTarget,
      setAttribution: true,
      visitorId: returnedVisitorId,
      clickedAt
    };
  } catch {
    return fallback;
  }
}
