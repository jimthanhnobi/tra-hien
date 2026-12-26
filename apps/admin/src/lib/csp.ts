/** Presigned uploads and private evidence go straight to Cloudflare R2, the only storage the API accepts. */
const MEDIA_STORAGE = "https://*.r2.cloudflarestorage.com";

/**
 * Every Admin page is rendered per request, so scripts need the nonce of that request. Styles stay
 * inline because React and Tiptap write style attributes. Images may come from the media domain or
 * from an https address in an article.
 */
export function buildAdminContentSecurityPolicy(nonce: string, isDev = false): string {
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "media-src 'self' blob:",
    "font-src 'self'",
    `connect-src 'self' ${MEDIA_STORAGE}`,
    "object-src 'none'",
    "frame-src 'none'",
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "form-action 'self'"
  ].join("; ");
}
