import { resolveApiInternalBaseUrl } from "@/lib/server-api";

export const STORE_REQUEST_PATH_HEADER = "x-tp-request-path";
export const STORE_INTERNAL_SECRET_HEADER = "X-Store-Internal-Secret";
export const NOT_FOUND_REPORT_TIMEOUT_MS = 800;

const MAX_PATH_LENGTH = 240;

const IGNORED_PREFIXES = ["/_next", "/api", "/health", "/admin"];

const IGNORED_EXTENSIONS = [
  ".ico",
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".avif",
  ".svg",
  ".gif",
  ".css",
  ".js",
  ".mjs",
  ".map",
  ".woff",
  ".woff2",
  ".ttf",
  ".eot",
  ".txt",
  ".xml",
  ".json"
];

const SCANNER_TOKENS = [
  "wp-login",
  "wp-admin",
  "wp-content",
  "wp-includes",
  ".php",
  ".env",
  ".git",
  "xmlrpc",
  "phpmyadmin",
  "adminer",
  "cgi-bin",
  "boaform",
  ".well-known"
];

const BOT_UA_PATTERN =
  /bot|crawl|spider|slurp|bingpreview|facebookexternalhit|whatsapp|telegrambot|zalo|googleother|google-inspectiontool|lighthouse|headlesschrome|applebot|yandex|duckduckbot|baidu|semrush|ahrefs|mj12bot|dotbot|petalbot|bytespider/i;

const VALID_HOST_PATTERN =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

export function normalizeNotFoundPath(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (
    !trimmed ||
    trimmed.length > MAX_PATH_LENGTH ||
    !trimmed.startsWith("/") ||
    trimmed.includes("?") ||
    trimmed.includes("#") ||
    trimmed.includes("\\") ||
    trimmed.includes("\0") ||
    /[\u0000-\u001F\u007F\s]/.test(trimmed)
  ) {
    return null;
  }

  let normalized = trimmed.replace(/\/+/g, "/").toLowerCase();
  if (normalized.length > 1 && normalized.endsWith("/")) {
    normalized = normalized.slice(0, -1);
  }
  if (!normalized || normalized.length > MAX_PATH_LENGTH) return null;

  for (const segment of normalized.split("/").filter(Boolean)) {
    if (segment === "." || segment === "..") return null;
  }

  return normalized;
}

export function shouldIgnoreNotFoundPath(normalizedPath: string): boolean {
  if (!normalizedPath || normalizedPath === "/") return true;

  for (const prefix of IGNORED_PREFIXES) {
    if (normalizedPath === prefix || normalizedPath.startsWith(`${prefix}/`)) {
      return true;
    }
  }

  for (const token of SCANNER_TOKENS) {
    if (normalizedPath.includes(token)) {
      return true;
    }
  }

  const lastSegment = normalizedPath.slice(normalizedPath.lastIndexOf("/") + 1);
  for (const ext of IGNORED_EXTENSIONS) {
    if (lastSegment.endsWith(ext)) {
      return true;
    }
  }

  return false;
}

export function extractReferrerHost(
  referer: string | null | undefined,
  selfHost: string | null | undefined
): string | null {
  if (!referer) return null;
  try {
    const parsed = new URL(referer);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    const host = parsed.hostname.toLowerCase();
    if (!host || host === "localhost" || host === "127.0.0.1" || host === "::1") {
      return null;
    }
    if (!VALID_HOST_PATTERN.test(host)) {
      return null;
    }
    const normalizedSelf = selfHost?.trim().toLowerCase().replace(/:\d+$/, "") ?? "";
    if (normalizedSelf && host === normalizedSelf) {
      return null;
    }
    return host;
  } catch {
    return null;
  }
}

export function detectBotUserAgent(userAgent: string | null | undefined): boolean {
  if (!userAgent) return false;
  return BOT_UA_PATTERN.test(userAgent);
}

export interface ReportStoreNotFoundInput {
  path: string | null | undefined;
  referer: string | null | undefined;
  host: string | null | undefined;
  userAgent: string | null | undefined;
  fetchImpl?: typeof fetch;
  apiBaseUrl?: string | null;
  internalSecret?: string | null;
  timeoutMs?: number;
}

/**
 * BR-SEO-96 / GAP-P317-01: Server-only fail-open 404 reporting.
 * Never throws, never blocks 404 rendering past timeoutMs (default 800ms), sends 0 query/PII/raw UA.
 */
export async function reportStoreNotFound(input: ReportStoreNotFoundInput): Promise<void> {
  const normalizedPath = normalizeNotFoundPath(input.path);
  if (!normalizedPath || shouldIgnoreNotFoundPath(normalizedPath)) {
    return;
  }

  const apiBase = input.apiBaseUrl !== undefined ? input.apiBaseUrl : resolveApiInternalBaseUrl();
  const secret =
    input.internalSecret !== undefined
      ? input.internalSecret?.trim()
      : process.env.STORE_INTERNAL_SECRET?.trim();
  if (!apiBase || !secret) {
    return;
  }

  const referrerHost = extractReferrerHost(input.referer, input.host);
  const isBot = detectBotUserAgent(input.userAgent);
  const fetcher = input.fetchImpl ?? fetch;
  const timeoutMs = input.timeoutMs ?? NOT_FOUND_REPORT_TIMEOUT_MS;

  try {
    await fetcher(`${apiBase}/api/v1/store/not-found`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        [STORE_INTERNAL_SECRET_HEADER]: secret
      },
      body: JSON.stringify({
        path: normalizedPath,
        referrerHost,
        isBot
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs)
    });
  } catch {
    // Fail-open by contract: 404 page MUST always render HTTP 404 even if API is down or slow.
  }
}
