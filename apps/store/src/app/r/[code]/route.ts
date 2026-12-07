import { NextResponse, type NextRequest } from "next/server";
import {
  ATTR_COOKIE_MAX_AGE_SECONDS,
  ATTR_COOKIE_NAME,
  buildAttrCookieValue,
  extractClientIp,
  isSecureRequest,
  isValidTrackingCode,
  resolveSafeRedirectTarget,
  resolveTrackingLinkClick,
  VISITOR_COOKIE_MAX_AGE_SECONDS,
  VISITOR_COOKIE_NAME
} from "@/lib/analytics/tracking-links";

export const dynamic = "force-dynamic";

/**
 * BR-MKT-04 / GAP-P5-03 / GAP-P5-04:
 * Isolated dynamic redirect handler for /r/[code].
 * Never touches SEO destination page caching (Static/ISR stays 100% intact).
 * Always emits Cache-Control: no-store and X-Robots-Tag: noindex, nofollow.
 */
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ code: string }> }
): Promise<NextResponse> {
  const { code } = await context.params;

  const clientIp = extractClientIp(
    request.headers.get("x-forwarded-for"),
    request.headers.get("x-real-ip")
  );

  const result = await resolveTrackingLinkClick({
    code,
    cookieHeader: request.headers.get("cookie"),
    referer: request.headers.get("referer"),
    host: request.headers.get("x-forwarded-host") ?? request.headers.get("host"),
    userAgent: request.headers.get("user-agent"),
    clientIp
  });

  const safeTarget = resolveSafeRedirectTarget(result.targetPath);
  const response = new NextResponse(null, {
    status: 302,
    headers: {
      Location: safeTarget,
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex, nofollow"
    }
  });

  if (result.setAttribution && result.visitorId && result.clickedAt && isValidTrackingCode(code)) {
    const secure = isSecureRequest(request.url, request.headers.get("x-forwarded-proto"));

    response.cookies.set(VISITOR_COOKIE_NAME, result.visitorId, {
      path: "/",
      httpOnly: true,
      secure,
      sameSite: "lax",
      maxAge: VISITOR_COOKIE_MAX_AGE_SECONDS
    });

    response.cookies.set(ATTR_COOKIE_NAME, buildAttrCookieValue(code, result.clickedAt), {
      path: "/",
      httpOnly: true,
      secure,
      sameSite: "lax",
      maxAge: ATTR_COOKIE_MAX_AGE_SECONDS
    });
  }

  return response;
}
