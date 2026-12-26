import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import MaterialsListPage from "../src/app/chat-lieu/page";
import ShopPage, { generateMetadata as shopMetadata } from "../src/app/cua-hang/page";
import CategoryPage, { generateMetadata as categoryMetadata } from "../src/app/danh-muc/[slug]/page";
import ReviewSubmissionPage from "../src/app/danh-gia/[token]/page";
import ArticleCategoryPage, { generateMetadata as articleCategoryMetadata } from "../src/app/kien-thuc/chuyen-muc/[slug]/page";
import ArticlesListPage from "../src/app/kien-thuc/page";
import ArtisansListPage from "../src/app/nghe-nhan/page";
import HomePage from "../src/app/page";
import AuthorPage, { generateMetadata as authorMetadata } from "../src/app/tac-gia/[slug]/page";
import ProductsAliasRedirect from "../src/app/san-pham/page";
import SearchPage from "../src/app/tim-kiem/page";
import { copyTrackingParams } from "../src/lib/seo/config";
import { renderGoogleMerchantFeedResponse } from "../src/lib/seo/merchant-feed-xml";
import { clearRedirectCache, getCachedRedirect } from "../src/lib/seo/redirect-cache";
import { renderChildSitemapResponse, renderSitemapIndexResponse } from "../src/lib/seo/sitemap-xml";
import {
  getStoreCategory,
  getStoreGoogleMerchantFeed,
  getStoreSitemapData,
  STORE_READ_TIMEOUT_MS,
  UpstreamUnavailableError
} from "../src/lib/server-api";
import { isOutageSuspected, resetOutageState } from "../src/lib/upstream-outage";
import { proxy } from "../src/proxy";
import { renderToStaticMarkup } from "react-dom/server";

type Answer = { status: number; body?: unknown } | "down";

/** Runs `run` with a fake API: `answer` decides per pathname, or `respond` handles the whole request. */
async function withApi<T>(
  answer: (path: string) => Answer,
  run: () => Promise<T>,
  respond?: (url: URL, signal: AbortSignal | null | undefined) => Promise<Response>
): Promise<T> {
  const previousFetch = globalThis.fetch;
  const previousEnv = { ...process.env };
  process.env.API_INTERNAL_URL = "http://api.invalid";
  delete process.env.SITE_INDEXABLE;
  clearRedirectCache();
  resetOutageState();
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (respond) return respond(new URL(String(input)), init?.signal);
    const result = answer(new URL(String(input)).pathname);
    if (result === "down") throw new TypeError("fetch failed");
    return new Response(JSON.stringify(result.body ?? null), { status: result.status });
  }) as typeof fetch;
  try {
    return await run();
  } finally {
    globalThis.fetch = previousFetch;
    process.env = previousEnv;
    clearRedirectCache();
    resetOutageState();
  }
}

const noSearch = Promise.resolve({});
const teaSearch = Promise.resolve({ q: "am" });
const category = {
  slug: "am-tu-sa",
  name: "Ấm tử sa",
  summary: null,
  descriptionHtml: null,
  bodyHtml: null,
  ancestors: [],
  relatedArticles: [],
  seo: { title: null, description: null, indexable: true }
};

test("lists raise an outage instead of looking empty when only the product or list read fails", async () => {
  const productsDown = (path: string): Answer =>
    path.startsWith("/api/v1/store/categories/")
      ? { status: 200, body: category }
      : path === "/api/v1/store/products"
        ? { status: 503 }
        : { status: 200, body: { items: [], totalItems: 0 } };
  await withApi(productsDown, async () => {
    const params = Promise.resolve({ slug: "am-tu-sa" });
    for (const search of [noSearch, Promise.resolve({ trang: "2", page: "2" })]) {
      await assert.rejects(CategoryPage({ params, searchParams: search }), UpstreamUnavailableError);
    }
    await assert.rejects(SearchPage({ searchParams: teaSearch }), UpstreamUnavailableError);
    // The shop page fails the same way with and without a filter.
    for (const search of [noSearch, Promise.resolve({ "chat-lieu": "chu-ne" })]) {
      await assert.rejects(ShopPage({ searchParams: search }), UpstreamUnavailableError);
    }
    await assert.rejects(HomePage(), UpstreamUnavailableError);
  });
  await withApi(() => "down", async () => {
    await assert.rejects(MaterialsListPage(), UpstreamUnavailableError);
    await assert.rejects(ArtisansListPage(), UpstreamUnavailableError);
    await assert.rejects(ArticlesListPage({ searchParams: noSearch }), UpstreamUnavailableError);
  });
});

test("only a real 404 is described as missing", async () => {
  const params = Promise.resolve({ slug: "am-tu-sa" });
  const missing = await withApi(() => ({ status: 404 }), () => categoryMetadata({ params, searchParams: noSearch }));
  assert.equal(missing.title, "Danh mục không tồn tại");
  await withApi(() => ({ status: 404 }), async () => {
    await assert.rejects(CategoryPage({ params, searchParams: noSearch }), (error: Error & { digest?: string }) =>
      String(error.digest).includes("404"));
  });
  const outage = await withApi(() => "down", () => categoryMetadata({ params, searchParams: noSearch }));
  assert.equal(outage.title, "Không thể tải nội dung lúc này");
});

test("the shop page is indexed with products, not while empty, and never dropped by an outage", async () => {
  const settings = { site: {}, seo: { siteIndexable: true } };
  const shop = (products: Answer) => (path: string): Answer =>
    path === "/api/v1/store/settings" ? { status: 200, body: settings }
      : path === "/api/v1/store/sitemap-data" ? { status: 200, body: [] } : products;
  const read = (products: Answer) => withApi(shop(products), async () => ({
    robots: JSON.stringify((await shopMetadata({ searchParams: noSearch })).robots),
    sitemap: await (await renderChildSitemapResponse("pages")).text()
  }));
  for (const products of [{ status: 200, body: { items: [], totalItems: 3 } }, { status: 500 }] as Answer[]) {
    const page = await read(products);
    assert.match(page.robots, /"index":true/);
    assert.match(page.sitemap, /\/cua-hang<\/loc>/);
  }
  const empty = await read({ status: 200, body: { items: [], totalItems: 0 } });
  assert.match(empty.robots, /"index":false/);
  assert.doesNotMatch(empty.sitemap, /cua-hang/);
});

test("sitemaps and the merchant feed answer 503 with Retry-After instead of an empty 200", async () => {
  const settings = { site: {}, seo: { siteIndexable: true } };
  const dataDown = (path: string): Answer =>
    path === "/api/v1/store/settings" ? { status: 200, body: settings } : { status: 500 };
  await withApi(dataDown, async () => {
    for (const res of [await renderChildSitemapResponse("products"), await renderChildSitemapResponse("pages"), await renderGoogleMerchantFeedResponse()]) {
      assert.equal(res.status, 503);
      assert.equal(res.headers.get("retry-after"), "120");
      assert.equal(res.headers.get("cache-control"), "no-store");
    }
    assert.equal((await renderSitemapIndexResponse()).status, 200);
  });
  await withApi(() => "down", async () => {
    assert.equal((await renderSitemapIndexResponse()).status, 503);
    assert.equal((await renderChildSitemapResponse("categories")).status, 503);
    assert.equal((await renderGoogleMerchantFeedResponse()).status, 503);
    process.env.SITE_INDEXABLE = "false";
    assert.equal((await renderSitemapIndexResponse()).status, 200);
  });
});

test("review link says it could not be checked in an outage and expired only on a real refusal", async () => {
  const page = async () =>
    renderToStaticMarkup(await ReviewSubmissionPage({ params: Promise.resolve({ token: "abc" }) }));
  const outage = await withApi(() => "down", page);
  assert.match(outage, /data-testid="review-check-failed"/);
  assert.match(outage, /<a href="\/danh-gia\/abc"[^>]*>Thử lại<\/a>/);
  assert.doesNotMatch(outage, /hết hạn/);
  const expired = await withApi(() => ({ status: 404 }), page);
  assert.match(expired, /data-testid="review-token-error"/);
  assert.doesNotMatch(expired, /review-check-failed/);
});

test("301 keeps campaign parameters only and stays on the same origin", async () => {
  const from = new URLSearchParams("utm_source=zalo&gclid=G1&page=9&next=https://evil.example&zarsrc=1");
  const to = new URLSearchParams();
  copyTrackingParams(from, to);
  assert.equal(to.toString(), "utm_source=zalo&gclid=G1&zarsrc=1");

  await withApi(() => ({ status: 200, body: { targetPath: "/danh-muc/moi" } }), async () => {
    // The second request is served by the redirect cache.
    for (let i = 0; i < 2; i++) {
      const res = await proxy(new NextRequest("https://shop.test/danh-muc/cu?utm_source=zalo&page=9&utm_campaign=t%C3%A9t"));
      assert.equal(res.status, 301);
      assert.equal(res.headers.get("location"), "https://shop.test/danh-muc/moi?utm_source=zalo&utm_campaign=t%C3%A9t");
    }
    clearRedirectCache();
    const plain = await proxy(new NextRequest("https://shop.test/danh-muc/cu?page=2"));
    assert.equal(plain.headers.get("location"), "https://shop.test/danh-muc/moi");
  });
});

test("BR-MKT-09 pages that send the visitor to the shop keep the filter and the visitor's source", async () => {
  const searchParams = Promise.resolve({
    utm_source: "facebook",
    utm_medium: "cpc",
    gclid: ["G1"],
    "chat-lieu": "chu-ne",
    next: "https://evil.example"
  });
  for (const page of [SearchPage, ProductsAliasRedirect]) {
    await assert.rejects(page({ searchParams }), (error: { digest?: string }) => {
      assert.equal(
        error.digest?.split(";")[2],
        "/cua-hang?chat-lieu=chu-ne&utm_source=facebook&utm_medium=cpc&gclid=G1"
      );
      return true;
    });
  }
  await assert.rejects(SearchPage({ searchParams: Promise.resolve({ utm_source: "zalo" }) }), (error: { digest?: string }) =>
    error.digest?.split(";")[2] === "/cua-hang?utm_source=zalo"
  );
});

test("proxy turns a failed page into 503 only while the API is down", async () => {
  const run = (pageStatus: number, init?: { method?: string; headers?: Record<string, string> }) =>
    withApi((path) => (path === "/api/v1/store/redirects" ? { status: 502 } : { status: pageStatus, body: "x" }), async () => {
      process.env.PORT = "3102";
      return proxy(new NextRequest("https://shop.test/danh-muc/am", init));
    });
  const failed = await run(500);
  assert.equal(failed.status, 503);
  assert.equal(failed.headers.get("retry-after"), "120");
  const head = await run(500, { method: "HEAD" });
  assert.equal(head.status, 503);
  assert.equal(await head.text(), "");
  // A cached copy or a real 404 passes through to the normal render.
  for (const status of [200, 404]) assert.equal((await run(status)).headers.get("x-middleware-next"), "1");
  // Client-side navigation keeps its own error handling.
  assert.equal((await run(500, { headers: { "sec-fetch-dest": "empty" } })).headers.get("x-middleware-next"), "1");
});

const REDIRECTS = "/api/v1/store/redirects";
const visit = (path: string) => proxy(new NextRequest(`https://shop.test${path}`));
const passed = (res: Response) => res.headers.get("x-middleware-next") === "1";
const json = (status: number, body: unknown = null) => new Response(JSON.stringify(body), { status });

test("a healthy redirect lookup does not hide that product reads fail", async () => {
  const productsDown = (path: string): Answer => {
    if (path === REDIRECTS) return { status: 404 };
    if (path.startsWith("/api/v1/store/categories/")) return { status: 200, body: category };
    return { status: 500 };
  };
  const params = Promise.resolve({ slug: "am-tu-sa" });
  const pages: Array<[string, () => Promise<unknown>]> = [
    ["/danh-muc/am-tu-sa", () => CategoryPage({ params, searchParams: noSearch })],
    ["/tim-kiem?q=am", () => SearchPage({ searchParams: teaSearch })],
    ["/cua-hang", () => ShopPage({ searchParams: noSearch })],
    ["/cua-hang?con-hang=1", () => ShopPage({ searchParams: Promise.resolve({ "con-hang": "1" }) })],
    ["/", () => HomePage()]
  ];
  for (const [path, render] of pages) {
    await withApi(productsDown, async () => {
      process.env.PORT = "3102";
      // Known limit: the outage is learned from the first page that fails.
      assert.equal(passed(await visit(path)), true, path);
      await assert.rejects(render(), UpstreamUnavailableError);
      for (let i = 0; i < 2; i++) {
        clearRedirectCache();
        const res = await visit(path);
        assert.equal(res.status, 503, path);
        assert.equal(res.headers.get("retry-after"), "120");
      }
    });
  }
});

test("one slow lookup checks only its own page, two in a row put every page under the check", async () => {
  let lookupsDown = 1;
  let pageRenders = 0;
  const respond = async (url: URL) => {
    if (url.hostname === "127.0.0.1") {
      pageRenders += 1;
      return new Response("ok");
    }
    if (lookupsDown > 0) {
      lookupsDown -= 1;
      throw new TypeError("fetch failed");
    }
    return json(404);
  };
  await withApi(() => "down", async () => {
    process.env.PORT = "3102";
    assert.equal(passed(await visit("/danh-muc/a")), true);
    assert.equal(pageRenders, 1);
    assert.equal(isOutageSuspected(), false);
    for (const path of ["/danh-muc/b", "/", "/tim-kiem"]) assert.equal(passed(await visit(path)), true);
    assert.equal(pageRenders, 1);

    lookupsDown = 2;
    await visit("/danh-muc/c");
    await visit("/danh-muc/d");
    assert.equal(isOutageSuspected(), true);
    // The next lookup that works ends it.
    await visit("/danh-muc/e");
    assert.equal(isOutageSuspected(), false);
  }, respond);
});

/** Shortens every timeout 100 times and records the real values. */
async function withFastTimeouts<T>(run: (seen: number[]) => Promise<T>): Promise<T> {
  const original = AbortSignal.timeout;
  const seen: number[] = [];
  AbortSignal.timeout = (ms) => {
    seen.push(ms);
    return original.call(AbortSignal, ms / 100);
  };
  // Those timers do not keep the process alive by themselves.
  const keepAlive = setInterval(() => {}, 1000);
  try {
    return await run(seen);
  } finally {
    clearInterval(keepAlive);
    AbortSignal.timeout = original;
  }
}

const hang = (signal: AbortSignal | null | undefined) =>
  new Promise<Response>((_, reject) => {
    signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
  });

test("an API that accepts requests but never answers gives a static 503", async () => {
  await withFastTimeouts(async (seen) => {
    await withApi(() => "down", async () => {
      process.env.PORT = "3102";
      assert.deepEqual(await getStoreCategory("am-tu-sa"), { status: 503, data: null, unreachable: true });
      assert.deepEqual(seen, [STORE_READ_TIMEOUT_MS]);
      const res = await visit("/danh-muc/am-tu-sa");
      assert.equal(res.status, 503);
      assert.equal(res.headers.get("retry-after"), "120");
      assert.match(await res.text(), /<html lang="vi">[\s\S]*Vui lòng thử lại sau ít phút/);
      // Two reads in a row still end before the check gives up on the page.
      assert.ok(Math.max(...seen) > 2 * STORE_READ_TIMEOUT_MS);
    }, (_, signal) => hang(signal));
  });
});

test("the sitemap and merchant feed reads get more time than a page read", async () => {
  await withFastTimeouts(async (seen) => {
    await withApi(() => ({ status: 200, body: [] }), async () => {
      await getStoreSitemapData("products");
      assert.deepEqual(seen, [30_000]);
      await getStoreGoogleMerchantFeed();
      assert.deepEqual(seen, [30_000, 30_000]);
    });
  });
});

test("metadata of a paged list asks for the same data as the page", async () => {
  const routes = [
    { text: "/authors/minh-tra?", metadata: authorMetadata, page: AuthorPage },
    { text: "/articles?category=minh-tra", metadata: articleCategoryMetadata, page: ArticleCategoryPage }
  ];
  for (const { text, metadata, page } of routes) {
    for (const trang of ["1", "2"]) {
      const urls: string[] = [];
      await withApi(() => "down", async () => {
        const props = { params: Promise.resolve({ slug: "minh-tra" }), searchParams: Promise.resolve({ trang }) };
        await metadata(props);
        await assert.rejects(page(props), UpstreamUnavailableError);
      }, async (url) => {
        const read = `${url.pathname}${url.search}`;
        if (read.includes(text)) urls.push(read);
        return json(503);
      });
      assert.equal(urls.length, 2, text);
      assert.equal(urls[0], urls[1]);
    }
  }
});

test("a slow page on an API that answers is never a 503", async () => {
  await withFastTimeouts(async () => {
    let lookups = 0;
    await withApi(() => "down", async () => {
      process.env.PORT = "3102";
      assert.equal(passed(await visit("/danh-muc/am-tu-sa")), true);
      assert.equal(lookups, 2);
    }, async (url, signal) => {
      if (url.hostname === "127.0.0.1") return hang(signal);
      lookups += 1;
      return lookups === 1 ? hang(signal) : json(404);
    });
  });
});

test("visitors share one check per address and checks are capped", async () => {
  for (const apiDown of [true, false]) {
    let running = 0;
    let most = 0;
    let renders = 0;
    await withApi(() => "down", async () => {
      process.env.PORT = "3102";
      await assert.rejects(MaterialsListPage());
      if (apiDown) await Promise.all([visit("/nghe-nhan/a"), visit("/nghe-nhan/b")]);
      renders = 0;
      const same = await Promise.all(Array.from({ length: 5 }, () => visit("/chat-lieu/chung")));
      assert.equal(renders, 1);
      for (const res of same) {
        assert.equal(res.status, 503);
        assert.equal(await res.text(), "failed page");
      }

      const many = await Promise.all(Array.from({ length: 20 }, (_, i) => visit(`/chat-lieu/so-${i}`)));
      assert.equal(most, 8);
      // A page that was not checked may have a good cached copy, so it is rendered even with the API down.
      assert.equal(many.filter((res) => res.status === 503).length, 8);
      assert.equal(many.filter(passed).length, 12);
    }, async (url) => {
      if (url.hostname !== "127.0.0.1") {
        return url.pathname === REDIRECTS && !apiDown ? json(404) : json(502);
      }
      renders += 1;
      running += 1;
      most = Math.max(most, running);
      await new Promise((resolve) => setTimeout(resolve, 20));
      running -= 1;
      return new Response("failed page", { status: 500 });
    });
  }
});

test("a redirect lookup that began before the cache was cleared does not bring the old answer back", async () => {
  const path = "/danh-muc/cu";
  for (const [answer, stored] of [
    [{ status: 200, body: { targetPath: "/danh-muc/moi" } }, "/danh-muc/moi"],
    [{ status: 404 }, null]
  ] as const) {
    let clearMeanwhile = true;
    const lookUp = () => {
      if (clearMeanwhile) clearRedirectCache();
      return answer;
    };
    await withApi(lookUp, async () => {
      await proxy(new NextRequest(`https://shop.test${path}`));
      assert.deepEqual(getCachedRedirect(path), { hit: false });
      clearMeanwhile = false;
      await proxy(new NextRequest(`https://shop.test${path}`));
      assert.deepEqual(getCachedRedirect(path), { hit: true, targetPath: stored });
    });
  }
});
