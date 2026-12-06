/**
 * Builds an ISR-cache-safe Content-Security-Policy for the Trà Hiên storefront.
 * Intentionally avoids per-request nonces so Next.js ISR/tag cache stays valid
 * while strictly restricting script/connect/frame/object origins to self + GA4.
 */
export function buildStoreContentSecurityPolicy(options?: { isDev?: boolean }): string {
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
    "font-src 'self' data:",
    "connect-src 'self' https://www.google-analytics.com https://*.google-analytics.com https://*.analytics.google.com https://www.googletagmanager.com",
    "frame-src 'self'"
  ];

  return directives.join("; ");
}
