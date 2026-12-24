import assert from "node:assert/strict";
import test from "node:test";
import { loadRelatedWorks } from "../src/lib/related-works";
import type { StoreProductCard, StoreProductDetail } from "../src/lib/server-api";

function detail(slug: string, picked: string[] = [], effectivePriceVnd = 500_000): StoreProductDetail {
  return {
    slug,
    name: `Tên ${slug}`,
    subtitle: null,
    shortDescription: null,
    images: [],
    variants: [
      {
        id: `${slug}-1`,
        sku: slug,
        name: null,
        availability: "out_of_stock",
        lowStock: false,
        attributes: [],
        price: { effectivePriceVnd: 100_000, originalPriceVnd: null }
      },
      {
        id: `${slug}-2`,
        sku: `${slug}-B`,
        name: null,
        availability: "in_stock",
        lowStock: true,
        attributes: [],
        price: { effectivePriceVnd, originalPriceVnd: 900_000 }
      }
    ],
    relatedProducts: picked.map((item) => ({ slug: item, name: `Tên ${item}` })),
    artisan: { slug: "chu-ban", name: "Chu Bân" },
    material: { slug: "chu-ne", name: "Chu Nê" },
    type: { slug: "am-tu-sa", name: "Ấm tử sa" }
  } as unknown as StoreProductDetail;
}

const cards = (...slugs: string[]) => slugs.map((slug) => ({ slug, name: slug }) as StoreProductCard);
const range = (prefix: string, count: number) => Array.from({ length: count }, (_, i) => `${prefix}-${i + 1}`);

/** `lists` maps "artisan=chu-ban" to the slugs the API returns, or to an HTTP status. */
async function withLists<T>(
  lists: Record<string, string[] | number>,
  run: () => Promise<T>
): Promise<{ result: T; asked: string[] }> {
  const previousFetch = globalThis.fetch;
  const previousUrl = process.env.API_INTERNAL_URL;
  process.env.API_INTERNAL_URL = "http://api.invalid";
  const asked: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    if (url.pathname !== "/api/v1/store/products") {
      const slug = decodeURIComponent(url.pathname.split("/").at(-1)!);
      return slug === "da-go" ? new Response(null, { status: 404 }) : Response.json(detail(slug));
    }
    const key = ["artisan", "material", "type"].find((name) => url.searchParams.has(name))!;
    const filter = `${key}=${url.searchParams.get(key)}`;
    asked.push(filter);
    assert.equal(url.searchParams.get("inStock"), "true");
    const answer = lists[filter] ?? [];
    if (typeof answer === "number") return new Response(null, { status: answer });
    return Response.json({ items: cards(...answer.slice(0, Number(url.searchParams.get("pageSize")))) });
  }) as typeof fetch;
  try {
    return { result: await run(), asked };
  } finally {
    globalThis.fetch = previousFetch;
    if (previousUrl === undefined) delete process.env.API_INTERNAL_URL;
    else process.env.API_INTERNAL_URL = previousUrl;
  }
}

test("BR-SEO-51: without picked works the block still has 8, without itself or duplicates", async () => {
  const { result, asked } = await withLists(
    {
      "artisan=chu-ban": ["am-goc", "a-1", "a-2"],
      "material=chu-ne": ["a-1", "am-goc", "a-2", ...range("m", 9)]
    },
    () => loadRelatedWorks(detail("am-goc"), false)
  );
  assert.deepEqual(result.relatedWorks.map((item) => item.slug), ["a-1", "a-2", ...range("m", 6)]);
  assert.deepEqual(result.similarWorks, []);
  assert.deepEqual(asked, ["artisan=chu-ban", "material=chu-ne"]);
});

test("BR-SEO-51: picked works come first with price and stock, and are never repeated", async () => {
  const { result } = await withLists({ "artisan=chu-ban": ["tay-2", ...range("a", 9)] }, () =>
    loadRelatedWorks(detail("am-goc", ["tay-1", "da-go", "tay-2", "am-goc"]), false)
  );
  assert.deepEqual(result.relatedWorks.map((item) => item.slug), ["tay-1", "tay-2", ...range("a", 6)]);
  const [first] = result.relatedWorks;
  assert.equal(first?.price.effectivePriceVnd, 500_000);
  assert.equal(first?.availability, "in_stock");
  assert.equal(first?.representativeVariantId, "tay-1-2");
});

test("BR-SEO-51: more than 8 picked works are cut to 8 and no list is read", async () => {
  const { result, asked } = await withLists({}, () => loadRelatedWorks(detail("am-goc", range("tay", 12)), false));
  assert.deepEqual(result.relatedWorks.map((item) => item.slug), range("tay", 8));
  assert.deepEqual(asked, []);
});

test("BR-SEO-21: a sold piece does not repeat its similar works in the lower block", async () => {
  const { result } = await withLists({ "artisan=chu-ban": ["tay-1", ...range("a", 9)] }, () =>
    loadRelatedWorks(detail("am-goc", ["tay-1", "tay-2"]), true)
  );
  assert.deepEqual(result.similarWorks.map((item) => item.slug), ["tay-1", ...range("a", 7)]);
  assert.deepEqual(result.relatedWorks.map((item) => item.slug), ["tay-2"]);
});

test("related works never break the product page when the list read is down", async () => {
  const { result, asked } = await withLists({ "artisan=chu-ban": 503 }, () => loadRelatedWorks(detail("am-goc", ["tay-1"]), false));
  assert.deepEqual(result.relatedWorks.map((item) => item.slug), ["tay-1"]);
  assert.deepEqual(asked, ["artisan=chu-ban"]);
});
