import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import {
  detectBotUserAgent,
  extractReferrerHost,
  normalizeNotFoundPath,
  reportStoreNotFound,
  shouldIgnoreNotFoundPath,
  STORE_INTERNAL_SECRET_HEADER,
  STORE_REQUEST_PATH_HEADER
} from "../src/lib/seo/not-found";
import { buildUpstreamUrl } from "../src/app/api/v1/[...path]/route";
import { config as proxyConfig, proxy } from "../src/proxy";

test("BR-SEO-96: normalizeNotFoundPath normalizes casing/slashes and rejects query/fragment/traversal", () => {
  assert.equal(normalizeNotFoundPath("/San-Pham/Am-Cu/"), "/san-pham/am-cu");
  assert.equal(normalizeNotFoundPath("//san-pham//am-cu///"), "/san-pham/am-cu");
  assert.equal(normalizeNotFoundPath("/"), "/");

  assert.equal(normalizeNotFoundPath("/san-pham/x?email=a@b.com"), null);
  assert.equal(normalizeNotFoundPath("/san-pham/x#section"), null);
  assert.equal(normalizeNotFoundPath("no-leading-slash"), null);
  assert.equal(normalizeNotFoundPath("/san-pham/../etc/passwd"), null);
  assert.equal(normalizeNotFoundPath("/san-pham/with space"), null);
  assert.equal(normalizeNotFoundPath("/" + "a".repeat(250)), null);
});

test("BR-SEO-96: shouldIgnoreNotFoundPath filters static assets, scanner probes, internal prefixes and root", () => {
  for (const ignored of [
    "/",
    "/favicon.ico",
    "/images/photo.webp",
    "/static/main.js",
    "/styles/app.css",
    "/robots.txt",
    "/sitemap.xml",
    "/manifest.json",
    "/wp-login.php",
    "/wp-admin/setup.php",
    "/wp-content/uploads/a",
    "/.env",
    "/.git/config",
    "/phpmyadmin/index.php",
    "/cgi-bin/test",
    "/.well-known/security",
    "/_next/data/123",
    "/api/v1/store/products",
    "/health/live",
    "/admin/orders"
  ]) {
    assert.equal(shouldIgnoreNotFoundPath(ignored), true, `Expected ignored: ${ignored}`);
  }

  for (const kept of ["/san-pham/am-cu-khong-ton-tai", "/danh-muc/cu", "/kien-thuc/bai-da-xoa"]) {
    assert.equal(shouldIgnoreNotFoundPath(kept), false, `Expected logged: ${kept}`);
  }
});

test("BR-SEO-96: extractReferrerHost strips path/query/self-host/invalid schemes and detectBotUserAgent classifies bots", () => {
  assert.equal(
    extractReferrerHost("https://www.google.com/search?q=am+tu+sa&user=pii", "shop.trahien.vn"),
    "www.google.com"
  );
  assert.equal(extractReferrerHost("https://shop.trahien.vn/danh-muc/am-tu-sa", "shop.trahien.vn:443"), null);
  assert.equal(extractReferrerHost("javascript:alert(1)", "shop.trahien.vn"), null);
  assert.equal(extractReferrerHost("http://localhost:3000/test", "shop.trahien.vn"), null);
  assert.equal(extractReferrerHost("not-a-url", "shop.trahien.vn"), null);

  assert.equal(detectBotUserAgent("Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)"), true);
  assert.equal(detectBotUserAgent("facebookexternalhit/1.1"), true);
  assert.equal(detectBotUserAgent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0.0.0"), false);
});

test("GAP-P317-01: reportStoreNotFound sends internal secret + zero PII and fails open on error/timeout", async () => {
  const captured: Array<{ url: string; headers: Record<string, string>; body: Record<string, unknown> }> = [];
  const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const headers = Object.fromEntries(new Headers(init?.headers).entries());
    const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
    captured.push({ url: String(input), headers, body });
    return new Response(null, { status: 204 });
  }) as typeof fetch;

  await reportStoreNotFound({
    path: "/San-Pham/Khong-Ton-Tai/",
    referer: "https://l.facebook.com/l.php?u=secret-pii",
    host: "shop.trahien.vn",
    userAgent: "Googlebot/2.1",
    apiBaseUrl: "http://api:8080",
    internalSecret: "synthetic-internal-secret",
    fetchImpl: mockFetch
  });

  assert.equal(captured.length, 1);
  assert.equal(captured[0].url, "http://api:8080/api/v1/store/not-found");
  assert.equal(captured[0].headers[STORE_INTERNAL_SECRET_HEADER.toLowerCase()], "synthetic-internal-secret");
  assert.deepEqual(captured[0].body, {
    path: "/san-pham/khong-ton-tai",
    referrerHost: "l.facebook.com",
    isBot: true
  });

  // Fail-open when fetch rejects (network failure or 800ms abort timeout)
  const failingFetch = (async () => {
    throw new DOMException("The operation was aborted.", "TimeoutError");
  }) as typeof fetch;

  await assert.doesNotReject(() =>
    reportStoreNotFound({
      path: "/san-pham/timeout-test",
      referer: null,
      host: "shop.trahien.vn",
      userAgent: "Mozilla/5.0",
      apiBaseUrl: "http://api:8080",
      internalSecret: "synthetic-internal-secret",
      timeoutMs: 50,
      fetchImpl: failingFetch
    })
  );

  // Skips completely when secret is unconfigured
  let called = false;
  await reportStoreNotFound({
    path: "/san-pham/no-secret",
    referer: null,
    host: "shop.trahien.vn",
    userAgent: null,
    apiBaseUrl: "http://api:8080",
    internalSecret: "",
    fetchImpl: (async () => {
      called = true;
      return new Response(null, { status: 204 });
    }) as typeof fetch
  });
  assert.equal(called, false);
});

test("GAP-P317-01: public /api/v1/[...path] proxy blocks store/not-found explicitly", () => {
  assert.equal(buildUpstreamUrl("http://api:8080", ["store", "not-found"], ""), null);
  assert.equal(buildUpstreamUrl("http://api:8080", ["store", "Not-Found"], ""), null);
  assert.equal(buildUpstreamUrl("http://api:8080", ["store", "not-found", "extra"], ""), null);
  assert.equal(buildUpstreamUrl("http://api:8080", ["admin", "seo", "audit"], ""), null);
  assert.equal(
    buildUpstreamUrl("http://api:8080", ["store", "products"], "?page=1"),
    "http://api:8080/api/v1/store/products?page=1"
  );
});

test("GAP-P317-01: proxy strips spoofed x-tp-request-path on every branch and sets normalized path only on GET/HEAD", async () => {
  // 1. POST branch -> strips spoofed header, does NOT set x-tp-request-path
  const postReq = new NextRequest("https://shop.trahien.vn/gio-hang", {
    method: "POST",
    headers: { [STORE_REQUEST_PATH_HEADER]: "/spoofed-post-path" }
  });
  const postRes = await proxy(postReq);
  assert.equal(postRes.headers.get("x-middleware-request-" + STORE_REQUEST_PATH_HEADER), null);

  // 2. Skipped prefix (/api/...) -> strips spoofed header
  const apiReq = new NextRequest("https://shop.trahien.vn/api/health", {
    method: "GET",
    headers: { [STORE_REQUEST_PATH_HEADER]: "/spoofed-api-path" }
  });
  const apiRes = await proxy(apiReq);
  assert.equal(apiRes.headers.get("x-middleware-request-" + STORE_REQUEST_PATH_HEADER), null);

  // 3. /favicon.ico and static PNG icons MUST match proxy config and strip client-spoofed x-tp-request-path (no bypass)
  assert.equal(proxyConfig.matcher.some((m) => m.includes("favicon")), false);
  for (const iconPath of ["/favicon.ico", "/icon-96.png", "/icon-192.png", "/apple-touch-icon.png"]) {
    const iconReq = new NextRequest(`https://shop.trahien.vn${iconPath}`, {
      method: "GET",
      headers: { [STORE_REQUEST_PATH_HEADER]: "/spoofed-via-icon" }
    });
    const iconRes = await proxy(iconReq);
    assert.equal(iconRes.headers.get("x-middleware-request-" + STORE_REQUEST_PATH_HEADER), null);
    assert.equal(shouldIgnoreNotFoundPath(iconPath), true);
  }

  // 4. Normal GET pass-through -> overwrites spoofed header with normalized pathname (0 query/PII)
  const getReq = new NextRequest("https://shop.trahien.vn/san-pham/khong-ton-tai?email=pii@example.com&phone=0909", {
    method: "GET",
    headers: { [STORE_REQUEST_PATH_HEADER]: "/spoofed-get-path" }
  });
  const getRes = await proxy(getReq);
  assert.equal(
    getRes.headers.get("x-middleware-request-" + STORE_REQUEST_PATH_HEADER),
    "/san-pham/khong-ton-tai"
  );
});
