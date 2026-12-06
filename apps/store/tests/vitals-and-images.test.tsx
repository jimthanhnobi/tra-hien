import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  VITALS_ENDPOINT,
  buildWebVitalPayload,
  detectVitalsDevice,
  sanitizeVitalsPath,
  sendWebVital
} from "../src/lib/analytics/vitals";
import { buildStoreContentSecurityPolicy } from "../src/lib/seo/csp";
import { buildStoreImageConfig, parseMediaRemotePattern } from "../src/lib/seo/image-config";

test("BR-SEO-88 Web Vitals payload builder validates metric/value, detects device, and strips query/PII from path", () => {
  assert.equal(detectVitalsDevice(390), "mobile");
  assert.equal(detectVitalsDevice(767), "mobile");
  assert.equal(detectVitalsDevice(768), "desktop");
  assert.equal(detectVitalsDevice(1440), "desktop");

  assert.equal(sanitizeVitalsPath("/san-pham/am-van-lo?phone=0912345678&utm_source=zalo#spec"), "/san-pham/am-van-lo");
  assert.equal(sanitizeVitalsPath("https://evil.example/x"), "/");
  assert.equal(sanitizeVitalsPath(""), "/");

  const lcp = buildWebVitalPayload({
    name: "LCP",
    value: 1423.456,
    pathname: "/san-pham/am-van-lo?email=a@b.com",
    viewportWidth: 412
  });
  assert.deepEqual(lcp, {
    metric: "LCP",
    value: 1423.46,
    path: "/san-pham/am-van-lo",
    device: "mobile"
  });

  const cls = buildWebVitalPayload({
    name: "CLS",
    value: 0.01234,
    pathname: "/",
    viewportWidth: 1280
  });
  assert.deepEqual(cls, {
    metric: "CLS",
    value: 0.0123,
    path: "/",
    device: "desktop"
  });

  // Invalid metric or negative/non-finite value rejected
  assert.equal(buildWebVitalPayload({ name: "FID", value: 100, pathname: "/", viewportWidth: 400 }), null);
  assert.equal(buildWebVitalPayload({ name: "LCP", value: -1, pathname: "/", viewportWidth: 400 }), null);
  assert.equal(buildWebVitalPayload({ name: "LCP", value: Number.NaN, pathname: "/", viewportWidth: 400 }), null);
  assert.equal(buildWebVitalPayload({ name: "LCP", value: Number.POSITIVE_INFINITY, pathname: "/", viewportWidth: 400 }), null);
});

test("BR-SEO-88 sendWebVital uses POST application/json with keepalive and credentials omit, and fails silently", async () => {
  const calls: Array<{ input: RequestInfo | URL; init?: RequestInit }> = [];
  const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ input, init });
    return new Response(null, { status: 204 });
  }) as typeof fetch;

  await sendWebVital(
    { metric: "TTFB", value: 120.5, path: "/danh-muc/am-tu-sa", device: "mobile" },
    mockFetch
  );

  assert.equal(calls.length, 1);
  assert.equal(calls[0].input, VITALS_ENDPOINT);
  assert.equal(calls[0].init?.method, "POST");
  assert.equal(calls[0].init?.keepalive, true);
  assert.equal(calls[0].init?.credentials, "omit");
  assert.deepEqual(calls[0].init?.headers, { "Content-Type": "application/json" });
  assert.deepEqual(JSON.parse(String(calls[0].init?.body)), {
    metric: "TTFB",
    value: 120.5,
    path: "/danh-muc/am-tu-sa",
    device: "mobile"
  });

  // Network error must be swallowed without throwing
  const failingFetch = (async () => {
    throw new Error("offline");
  }) as unknown as typeof fetch;
  await sendWebVital({ metric: "FCP", value: 500, path: "/", device: "desktop" }, failingFetch);
});

test("BR-SEO-84 / GAP-P316-03 Next Image config enforces AVIF/WebP, rejects SVG, keeps local IP SSRF guard off by default", () => {
  const prodDefault = buildStoreImageConfig({
    MEDIA_PUBLIC_BASE_URL: "https://media.trahien.vn/public"
  });
  assert.equal("unoptimized" in prodDefault, false);
  assert.deepEqual(prodDefault.formats, ["image/avif", "image/webp"]);
  assert.equal(prodDefault.dangerouslyAllowSVG, false);
  assert.equal(prodDefault.dangerouslyAllowLocalIP, false);
  assert.deepEqual(prodDefault.remotePatterns, [
    {
      protocol: "https",
      hostname: "media.trahien.vn",
      pathname: "/public/**"
    }
  ]);

  // Rejects non-HTTPS, wildcard hostnames, and malformed URLs
  assert.equal(parseMediaRemotePattern("http://media.trahien.vn"), null);
  assert.equal(parseMediaRemotePattern("https://*.trahien.vn"), null);
  assert.equal(parseMediaRemotePattern("not-a-url"), null);
  assert.equal(parseMediaRemotePattern(""), null);

  // Test-only local mock opt-in enables loopback ONLY when TP_ALLOW_LOCAL_IMAGE_MOCK=1
  const testMock = buildStoreImageConfig({
    TP_ALLOW_LOCAL_IMAGE_MOCK: "1"
  });
  assert.equal(testMock.dangerouslyAllowLocalIP, true);
  assert.equal(testMock.dangerouslyAllowSVG, false);
  assert.equal(testMock.remotePatterns?.length, 2);
});

test("BR-SEO-87 self-hosted SIL OFL fonts exist locally with WOFF2 headers and CSP restricts font-src to 'self'", () => {
  const prodCsp = buildStoreContentSecurityPolicy({ isDev: false });
  assert.match(prodCsp, /(?:^|; )font-src 'self'(?:;|$)/);

  const fontsDir = path.resolve(process.cwd(), "src/app/fonts");
  const expectedFiles = [
    "be-vietnam-pro-400.woff2",
    "be-vietnam-pro-600.woff2",
    "be-vietnam-pro-700.woff2",
    "lora-600.woff2",
    "lora-700.woff2",
    "OFL.txt"
  ];
  for (const file of expectedFiles) {
    const full = path.join(fontsDir, file);
    assert.equal(fs.existsSync(full), true, `Missing self-hosted font asset: ${file}`);
    if (file.endsWith(".woff2")) {
      const header = fs.readFileSync(full).subarray(0, 4).toString("ascii");
      assert.equal(header, "wOF2", `${file} must be a valid WOFF2 font`);
    }
  }
});
