import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import { buildUpstreamUrl } from "../src/app/api/v1/[...path]/route";
import { GET as handleTrackingRedirect } from "../src/app/r/[code]/route";
import {
  buildAttrCookieValue,
  extractClientIp,
  isSecureRequest,
  isValidTrackingCode,
  parseVisitorIdFromCookieHeader,
  resolveSafeRedirectTarget,
  resolveTrackingLinkClick,
  STORE_CLIENT_IP_HEADER
} from "../src/lib/analytics/tracking-links";

test("BR-MKT-04 / GAP-P5-04: resolveSafeRedirectTarget blocks Open Redirect vectors and keeps safe internal paths", () => {
  assert.equal(resolveSafeRedirectTarget("/"), "/");
  assert.equal(resolveSafeRedirectTarget("/san-pham/am-van-lo-chu-ne"), "/san-pham/am-van-lo-chu-ne");
  assert.equal(resolveSafeRedirectTarget("/danh-muc/am?page=2#top"), "/danh-muc/am?page=2#top");

  for (const unsafe of [
    "",
    null,
    undefined,
    "https://evil.example/phish",
    "http://evil.example",
    "//evil.example/phish",
    "/\\evil.example",
    "/san-pham/../admin",
    "/san-pham/./am",
    "/san-pham/has space",
    "/san-pham/ctrl\r\nSet-Cookie:a=b",
    "/" + "a".repeat(505)
  ]) {
    assert.equal(resolveSafeRedirectTarget(unsafe), "/", `Expected "/" for unsafe target: ${String(unsafe)}`);
  }
});

test("BR-MKT-04 / GAP-P5-04: buildUpstreamUrl blocks internal store/links/{code}/click from public proxy", () => {
  assert.equal(buildUpstreamUrl("http://api:5000", ["store", "links", "AbCd1234", "click"], ""), null);
  assert.equal(buildUpstreamUrl("http://api:5000", ["store", "LINKS", "AbCd1234", "CLICK"], ""), null);
  assert.equal(
    buildUpstreamUrl("http://api:5000", ["store", "settings"], ""),
    "http://api:5000/api/v1/store/settings"
  );
});

test("BR-MKT-04 / GAP-P5-03: resolveTrackingLinkClick sends X-Store-Internal-Secret, parses consent/visitorId, and fails safe", async () => {
  assert.equal(isValidTrackingCode("ZaloTp01"), true);
  assert.equal(isValidTrackingCode("bad-code"), false);

  const existingVid = "11111111-1111-4111-8111-111111111111";
  assert.equal(
    parseVisitorIdFromCookieHeader(`tp_vid=${existingVid}; tp_consent=%7B%22v%22%3A1%2C%22analytics%22%3Atrue%7D`),
    existingVid
  );
  assert.equal(parseVisitorIdFromCookieHeader("tp_vid=not-a-uuid"), null);
  assert.equal(isSecureRequest("https://shop.trahien.vn/r/AbCd1234", null), true);
  assert.equal(isSecureRequest("http://127.0.0.1:3102/r/AbCd1234", "https"), true);
  assert.equal(isSecureRequest("http://127.0.0.1:3102/r/AbCd1234", null), false);

  let capturedSecret: string | null = null;
  let capturedClientIp: string | null = null;
  let capturedBody: Record<string, unknown> | null = null;

  const res = await resolveTrackingLinkClick({
    code: "ZaloTp01",
    cookieHeader: `tp_vid=${existingVid}; tp_consent=${encodeURIComponent(JSON.stringify({ v: 1, analytics: true }))}`,
    referer: "https://l.facebook.com/l.php?u=test",
    host: "shop.trahien.vn",
    userAgent: "Mozilla/5.0 Chrome/131.0.0.0",
    clientIp: "203.0.113.10",
    apiBaseUrl: "http://127.0.0.1:5000",
    internalSecret: "secret-123",
    fetchImpl: (async (_url, init) => {
      const headers = init?.headers as Record<string, string>;
      capturedSecret = headers["X-Store-Internal-Secret"] ?? null;
      capturedClientIp = headers[STORE_CLIENT_IP_HEADER] ?? null;
      capturedBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      return new Response(
        JSON.stringify({
          targetPath: "/san-pham/am-tu-sa",
          setAttribution: true,
          visitorId: existingVid,
          clickedAt: "2026-12-07T10:00:00Z"
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }) as typeof fetch
  });

  assert.equal(capturedSecret, "secret-123");
  assert.equal(capturedClientIp, "203.0.113.10");
  assert.deepEqual(capturedBody, {
    visitorId: existingVid,
    userAgent: "Mozilla/5.0 Chrome/131.0.0.0",
    referrerHost: "l.facebook.com",
    hasCookieConsent: true
  });
  assert.deepEqual(res, {
    targetPath: "/san-pham/am-tu-sa",
    setAttribution: true,
    visitorId: existingVid,
    clickedAt: "2026-12-07T10:00:00Z"
  });
  assert.equal(
    buildAttrCookieValue("ZaloTp01", "2026-12-07T10:00:00Z"),
    '{"link_code":"ZaloTp01","clicked_at":"2026-12-07T10:00:00Z"}'
  );

  // Coerces unsafe upstream targetPath to "/".
  const coerced = await resolveTrackingLinkClick({
    code: "ZaloTp01",
    cookieHeader: null,
    referer: null,
    host: "shop.trahien.vn",
    userAgent: "Mozilla/5.0 Chrome/131.0.0.0",
    apiBaseUrl: "http://127.0.0.1:5000",
    internalSecret: "secret-123",
    fetchImpl: (async () =>
      new Response(
        JSON.stringify({
          targetPath: "https://evil.example/phish",
          setAttribution: false,
          visitorId: null,
          clickedAt: null
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )) as typeof fetch
  });
  assert.equal(coerced.targetPath, "/");
  assert.equal(coerced.setAttribution, false);

  // Fail-safe when secret is missing or network throws.
  const noSecret = await resolveTrackingLinkClick({
    code: "ZaloTp01",
    cookieHeader: null,
    referer: null,
    host: null,
    userAgent: null,
    apiBaseUrl: "http://127.0.0.1:5000",
    internalSecret: ""
  });
  assert.equal(noSecret.targetPath, "/");
  assert.equal(noSecret.setAttribution, false);
});

test("BR-MKT-04 / GAP-P5-04: extractClientIp parses valid proxy IPs and rejects spoofed or malformed values", () => {
  assert.equal(extractClientIp("203.0.113.10, 10.0.0.1", null), "203.0.113.10");
  assert.equal(extractClientIp("203.0.113.10:54321", null), "203.0.113.10");
  assert.equal(extractClientIp("[2001:db8::1]:443, 10.0.0.1", null), "2001:db8::1");
  assert.equal(extractClientIp("2001:db8::2", null), "2001:db8::2");
  assert.equal(extractClientIp("invalid-hop, 10.0.0.1", "198.51.100.7"), "198.51.100.7");
  assert.equal(extractClientIp(null, "198.51.100.7"), "198.51.100.7");
  assert.equal(extractClientIp("fe80::1%eth0", null), null);
  assert.equal(extractClientIp("12345", "not-an-ip"), null);
  assert.equal(extractClientIp("01.02.03.04", "203.0.113.10\r\nX-Injected: 1"), null);
});

test("BR-MKT-04 / GAP-P5-04: GET /r/[code] emits relative 302 Location (no http:// downgrade), sets Secure cookies, and forwards X-Store-Client-Ip", async () => {
  const prevApiUrl = process.env.API_INTERNAL_URL;
  const prevSecret = process.env.STORE_INTERNAL_SECRET;
  const prevFetch = globalThis.fetch;

  let capturedHeaders: Record<string, string> | null = null;
  process.env.API_INTERNAL_URL = "http://api:8080";
  process.env.STORE_INTERNAL_SECRET = "route-test-secret";
  globalThis.fetch = (async (_url, init) => {
    capturedHeaders = (init?.headers ?? null) as Record<string, string> | null;
    return new Response(
      JSON.stringify({
        targetPath: "/san-pham/am-tu-sa",
        setAttribution: true,
        visitorId: "22222222-2222-4222-8222-222222222222",
        clickedAt: "2026-12-07T10:00:00Z"
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  }) as typeof fetch;

  try {
    // Behind Caddy TLS termination, Next.js sees internal http://store:3000 with X-Forwarded-Proto: https.
    const request = new NextRequest("http://store:3000/r/ZaloTp01", {
      headers: {
        "x-forwarded-proto": "https",
        "x-forwarded-host": "shop.trahien.vn",
        "x-forwarded-for": "203.0.113.42, 172.18.0.2",
        "user-agent":
          "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Zalo/24.08 ZaloTheme/light"
      }
    });

    const response = await handleTrackingRedirect(request, {
      params: Promise.resolve({ code: "ZaloTp01" })
    });

    assert.equal(response.status, 302);
    const location = response.headers.get("location");
    assert.equal(location, "/san-pham/am-tu-sa");
    assert.equal(location?.startsWith("http://"), false);
    assert.equal(location?.startsWith("https://"), false);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(response.headers.get("x-robots-tag"), "noindex, nofollow");

    const setCookies = response.headers.getSetCookie();
    assert.equal(setCookies.some((c) => c.startsWith("tp_vid=22222222-2222-4222-8222-222222222222") && c.includes("HttpOnly") && c.includes("Secure")), true);
    assert.equal(setCookies.some((c) => c.startsWith("tp_attr=") && c.includes("HttpOnly") && c.includes("Secure")), true);

    assert.equal(capturedHeaders?.["X-Store-Internal-Secret"], "route-test-secret");
    assert.equal(capturedHeaders?.[STORE_CLIENT_IP_HEADER], "203.0.113.42");
  } finally {
    globalThis.fetch = prevFetch;
    if (prevApiUrl === undefined) delete process.env.API_INTERNAL_URL;
    else process.env.API_INTERNAL_URL = prevApiUrl;
    if (prevSecret === undefined) delete process.env.STORE_INTERNAL_SECRET;
    else process.env.STORE_INTERNAL_SECRET = prevSecret;
  }
});
