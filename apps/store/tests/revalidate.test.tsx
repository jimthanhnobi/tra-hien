import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import ArticleDetailPage from "../src/app/kien-thuc/[slug]/page";
import {
  MAX_REVALIDATE_TAG_LENGTH,
  MAX_REVALIDATE_TAGS,
  validateRevalidateTags,
  verifyRevalidateSecret
} from "../src/lib/revalidate";
import * as serverApi from "../src/lib/server-api";

test("verifyRevalidateSecret fails closed when secret env is missing", () => {
  const res = verifyRevalidateSecret("any-secret", undefined);
  assert.equal(res.ok, false);
  if (!res.ok) {
    assert.equal(res.status, 503);
    assert.equal(res.code, "revalidate_not_configured");
  }
});

test("verifyRevalidateSecret rejects empty, mismatched, and different-length secrets", () => {
  for (const provided of ["", "short", "a-much-longer-secret-value-that-differs", "wrong-secret-01"]) {
    const res = verifyRevalidateSecret(provided, "exact-secret-01");
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.status, 401);
      assert.equal(res.code, "unauthorized");
    }
  }
  const ok = verifyRevalidateSecret("exact-secret-01", "exact-secret-01");
  assert.equal(ok.ok, true);
});

test("validateRevalidateTags enforces count (1..200), length (<=200), non-control chars, and deduplication", () => {
  assert.equal(validateRevalidateTags(null).ok, false);
  assert.equal(validateRevalidateTags({ tags: [] }).ok, false);
  assert.equal(
    validateRevalidateTags({
      tags: Array.from({ length: MAX_REVALIDATE_TAGS + 1 }, (_, i) => `tag-${i}`)
    }).ok,
    false
  );
  assert.equal(validateRevalidateTags({ tags: ["   "] }).ok, false);
  assert.equal(validateRevalidateTags({ tags: ["a".repeat(MAX_REVALIDATE_TAG_LENGTH + 1)] }).ok, false);
  assert.equal(validateRevalidateTags({ tags: ["product:am-1\r\n"] }).ok, false);
  assert.equal(validateRevalidateTags({ tags: ["product:am-1\u0000"] }).ok, false);

  const valid = validateRevalidateTags({
    tags: ["catalog", "product:am-chu-ne", "catalog", "a".repeat(MAX_REVALIDATE_TAG_LENGTH)]
  });
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.deepEqual(valid.tags, [
      "catalog",
      "product:am-chu-ne",
      "a".repeat(MAX_REVALIDATE_TAG_LENGTH)
    ]);
  }
});

/** Runs `run` against a fake API and returns the cache tags of every read, by path. */
async function readTags(run: () => Promise<unknown>, answer: (path: string) => unknown = () => ({})) {
  const previousFetch = globalThis.fetch;
  const previousUrl = process.env.API_INTERNAL_URL;
  process.env.API_INTERNAL_URL = "http://api.invalid";
  const tags = new Map<string, string[]>();
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit & { next?: { tags?: string[] } }) => {
    const { pathname } = new URL(String(input));
    tags.set(pathname, init?.next?.tags ?? []);
    return Response.json(answer(pathname));
  }) as typeof fetch;
  try {
    await run();
  } finally {
    globalThis.fetch = previousFetch;
    if (previousUrl === undefined) delete process.env.API_INTERNAL_URL;
    else process.env.API_INTERNAL_URL = previousUrl;
  }
  return tags;
}

test("a sale (product, stock, sitemap, feed) refreshes that product and stock-based lists, not menu, taxonomy or articles", async () => {
  // What the API sends when a unique piece is sold (EfInventoryReservationService, EfProductSoldOutSync).
  const sale = ["product:am-da-ban", "stock", "sitemap", "feed"];
  const refreshed = async (run: () => Promise<unknown>) =>
    [...(await readTags(run)).values()].flat().some((tag) => sale.includes(tag));

  assert.equal(await refreshed(() => serverApi.getStoreProductDetail("am-da-ban")), true);
  assert.equal(await refreshed(() => serverApi.getStoreProducts(new URLSearchParams({ category: "am-tu-sa" }))), true);
  assert.equal(await refreshed(() => serverApi.getStoreProducts(new URLSearchParams({ page: "1" }))), true, "/cua-hang");
  assert.equal(await refreshed(() => serverApi.getStoreLandingPage("am-duoi-5-trieu")), true);
  assert.equal(await refreshed(() => serverApi.getStoreLandingPages({ category: "am-tu-sa" })), true);
  assert.equal(await refreshed(() => serverApi.getStoreGoogleMerchantFeed()), true);
  assert.equal(await refreshed(() => serverApi.getStoreSitemapData("products")), true);

  const kept: Array<() => Promise<unknown>> = [
    () => serverApi.getStoreProductDetail("am-khac"),
    () => serverApi.getStoreNavigation(),
    () => serverApi.getStoreCategory("am-tu-sa"),
    () => serverApi.getStoreCollection("qua-tang"),
    () => serverApi.getStoreMaterials(),
    () => serverApi.getStoreMaterial("chu-ne"),
    () => serverApi.getStoreArtisans(),
    () => serverApi.getStoreArtisan("chu-ban"),
    () => serverApi.getStoreArticles(),
    () => serverApi.getStoreArticle("khai-am"),
    () => serverApi.getPublicSettings()
  ];
  for (const read of kept) assert.equal(await refreshed(read), false, String(read));
});

test("a product card inside an article shows the product's own current stock and price", async () => {
  const card = { productId: "p1", slug: "am-the", name: "Ấm thẻ", price: { effectivePriceVnd: 900000, originalPriceVnd: null }, availability: "in_stock", lowStock: false };
  const article = {
    article: { slug: "bai", title: "Bài", excerpt: null, publishedAt: "2026-12-01T08:00:00Z", category: null, author: { name: "A", slug: "a" } },
    parts: [{ html: null, productId: "p1" }],
    embeddedProducts: [card]
  };
  const variant = (availability: string, effectivePriceVnd: number) => ({
    availability,
    lowStock: false,
    price: { effectivePriceVnd, originalPriceVnd: null }
  });
  const page = async (variants: unknown[]) => {
    let html = "";
    const tags = await readTags(
      async () => {
        html = renderToStaticMarkup(await ArticleDetailPage({ params: Promise.resolve({ slug: "bai" }) }));
      },
      (path) => (path.endsWith("/articles/bai") ? article : path.endsWith("/products/am-the") ? { variants } : {})
    );
    assert.ok(tags.get("/api/v1/store/products/am-the")?.includes("product:am-the"));
    return html.replaceAll(/<[^>]+>/g, " ");
  };

  assert.match(await page([variant("sold", 900000)]), /Đã bán/);
  // BR-CAT-11: the lowest price among variants still in stock.
  const mixed = await page([variant("out_of_stock", 500000), variant("in_stock", 1200000), variant("in_stock", 1100000)]);
  assert.match(mixed, /1\.100\.000/);
  assert.match(mixed, /Còn hàng/);
  assert.match(await page([]), /900\.000/);
});
