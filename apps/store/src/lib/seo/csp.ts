/**
 * Review photos go straight from the browser to the R2 endpoint the API signs for (`MediaStorage__Endpoint`).
 * Accepts only the address the API itself accepts, so the policy never opens to another host or a wildcard.
 */
export function parseMediaUploadOrigin(raw: string | undefined): string | null {
  const origin = raw?.trim().replace(/\/$/, "") ?? "";
  return /^https:\/\/[a-f0-9]{32}(?:\.(?:eu|fedramp))?\.r2\.cloudflarestorage\.com$/.test(origin) ? origin : null;
}

/**
 * Builds an ISR-cache-safe Content-Security-Policy for the Trà Tâm Giao storefront.
 * Intentionally avoids per-request nonces so Next.js ISR/tag cache stays valid
 * while strictly restricting script/connect/frame/object origins to self + GA4.
 */
export function buildStoreContentSecurityPolicy(options?: {
  isDev?: boolean;
  mediaUploadOrigin?: string | null;
}): string {
  const isDev = Boolean(options?.isDev);

  const scriptSrc = [
    "'self'",
    "'unsafe-inline'",
    ...(isDev ? ["'unsafe-eval'"] : []),
    "https://www.googletagmanager.com",
    "https://www.google-analytics.com"
  ];

  const directives = [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "frame-ancestors 'self'",
    "form-action 'self'",
    `script-src ${scriptSrc.join(" ")}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self'",
    `connect-src 'self' https://www.google-analytics.com https://*.google-analytics.com https://*.analytics.google.com https://www.googletagmanager.com${options?.mediaUploadOrigin ? ` ${options.mediaUploadOrigin}` : ""}`,
    "frame-src 'self'"
  ];

  return directives.join("; ");
}
