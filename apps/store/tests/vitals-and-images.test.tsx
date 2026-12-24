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

  // A refused sample must not leave its answer unread
  let released = false;
  const refusingFetch = (async () =>
    new Response(new ReadableStream({ cancel: () => void (released = true) }), { status: 429 })) as typeof fetch;
  await sendWebVital({ metric: "FCP", value: 500, path: "/", device: "desktop" }, refusingFetch);
  assert.equal(released, true);
});

test("BR-SEO-84 / GAP-P316-03 Next Image config enforces AVIF/WebP, rejects SVG, keeps local IP SSRF guard off by default", () => {
  const prodDefault = buildStoreImageConfig({
    MEDIA_PUBLIC_BASE_URL: "https://media.trahien.vn/public"
  });
  assert.equal("unoptimized" in prodDefault, false);
  assert.deepEqual(prodDefault.formats, ["image/avif", "image/webp"]);
  // Each photo is encoded on the VPS once per width and format: keep the list short and the disk use bounded.
  assert.ok([...prodDefault.deviceSizes!, ...prodDefault.imageSizes!].length <= 8);
  assert.ok(Math.max(...prodDefault.deviceSizes!) >= 1408, "the home banner keeps its full width");
  assert.equal(prodDefault.minimumCacheTTL, 86_400);
  assert.equal(prodDefault.maximumDiskCacheSize, 2_000_000_000);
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

test("BR-SEO-87 next/font loads exactly the two self-hosted families in use and CSP restricts font-src to 'self'", () => {
  const prodCsp = buildStoreContentSecurityPolicy({ isDev: false });
  assert.match(prodCsp, /(?:^|; )font-src 'self'(?:;|$)/);

  const read = (file: string) => fs.readFileSync(path.resolve(process.cwd(), file), "utf8");
  const fontsDir = path.resolve(process.cwd(), "src/app/fonts");
  const fontFiles = [
    "merriweather-latin.woff2",
    "merriweather-vietnamese.woff2",
    "noto-serif-latin.woff2",
    "noto-serif-vietnamese.woff2"
  ];
  assert.deepEqual(fs.readdirSync(fontsDir).sort(), ["OFL.txt", ...fontFiles]);
  assert.equal(fs.existsSync(path.resolve(process.cwd(), "public/fonts")), false);
  for (const file of fontFiles) {
    const header = fs.readFileSync(path.join(fontsDir, file)).subarray(0, 4).toString("ascii");
    assert.equal(header, "wOF2", `${file} must be a valid WOFF2 font`);
  }

  const loader = read("src/app/fonts.ts");
  assert.match(loader, /from "next\/font\/local"/);
  assert.deepEqual(
    [...loader.matchAll(/src: "\.\/fonts\/([^"]+)"/g)].map((match) => match[1]).sort(),
    fontFiles
  );
  assert.equal((loader.match(/display: "swap"/g) ?? []).length, fontFiles.length);
  assert.equal((loader.match(/prop: "unicode-range"/g) ?? []).length, fontFiles.length);

  const tokens = read("src/styles/tokens.css");
  assert.doesNotMatch(tokens + read("src/app/globals.css"), /@font-face/);
  assert.match(tokens, /--font-ui-sans: var\(--font-merriweather-latin\), var\(--font-merriweather-vietnamese\),/);
  assert.match(tokens, /--font-ui-serif: var\(--font-noto-serif-latin\), var\(--font-noto-serif-vietnamese\),/);
  assert.match(read("src/app/layout.tsx"), /<html lang="vi" className=\{fontVariables\}>/);

  const licence = read("src/app/fonts/OFL.txt");
  assert.match(licence, /The Merriweather Project Authors/);
  assert.match(licence, /The Noto Project Authors/);
  assert.match(licence, /SIL OPEN FONT LICENSE Version 1\.1/);
});
