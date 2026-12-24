import assert from "node:assert/strict";
import test from "node:test";
import { getPathMatch } from "next/dist/shared/lib/router/utils/path-match";
import nextConfig from "../next.config";

async function headersFor(path: string) {
  const result = new Map<string, string>();
  for (const rule of await nextConfig.headers!())
    if (getPathMatch(rule.source, { strict: true, removeUnnamedParams: true })(path))
      for (const header of rule.headers) result.set(header.key, header.value);
  return result;
}

test("admin pages, API answers and page data are never stored", async () => {
  for (const path of ["/", "/login", "/orders/123", "/api/health", "/_next/data/build/orders.json", "/_next/image", "/_next/static-other/x.js"])
    assert.equal((await headersFor(path)).get("Cache-Control"), "private, no-store, max-age=0", path);
});

test("hashed admin files keep the immutable cache of Next.js and the security headers", async () => {
  const headers = await headersFor("/_next/static/chunks/0a1b2c3d.js");
  assert.equal(headers.has("Cache-Control"), false);
  assert.equal(headers.get("X-Content-Type-Options"), "nosniff");
  assert.equal(headers.get("X-Robots-Tag"), "noindex, nofollow");
});
