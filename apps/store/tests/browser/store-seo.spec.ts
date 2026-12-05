import { expect, test } from "@playwright/test";

const MOCK_API_BASE = "http://127.0.0.1:3199";
const REVALIDATE_SECRET = "test-revalidate-secret-p308";

test.describe.serial("P3-09 Technical SEO, JSON-LD, Sitemaps, Robots, Redirects & Tag Cache", () => {
  async function extractJsonLd(page: import("@playwright/test").Page): Promise<Array<Record<string, unknown>>> {
    const scripts = await page.locator('script[type="application/ld+json"]').allTextContents();
    return scripts.map((raw) => JSON.parse(raw) as Record<string, unknown>);
  }

  test("AC-P3-10: 308 URL normalization, 301 redirect, pagination canonical, filter noindex, and UTM canonical strip", async ({
    page,
    request
  }) => {
    // 1. /San-Pham/X/ -> single-hop 308 -> /san-pham/x (BR-SEO-01)
    const normRes = await request.get("/San-Pham/Am-Van-Lo-Chu-Ne/", { maxRedirects: 0 });
    expect(normRes.status()).toBe(308);
    expect(normRes.headers()["location"]).toMatch(/\/san-pham\/am-van-lo-chu-ne$/);

    // 2. 301 redirect via GET /api/v1/store/redirects?path= (BR-SEO-03)
    const redirectRes = await request.get("/san-pham/am-cu-da-doi-slug", { maxRedirects: 0 });
    expect(redirectRes.status()).toBe(301);
    expect(redirectRes.headers()["location"]).toMatch(/\/san-pham\/am-van-lo-chu-ne$/);

    // 3. /danh-muc/am-tu-sa?trang=2 -> self-canonical + index,follow + title has "– Trang 2"
    await page.goto("/danh-muc/am-tu-sa?trang=2");
    expect(await page.title()).toContain("– Trang 2");
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      "href",
      /\/danh-muc\/am-tu-sa\?trang=2$/
    );
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /index,\s*follow/i);

    // Out-of-range page -> true HTTP 404 across category, material, and artisan routes (BR-SEO-10, BR-SEO-14)
    const overPage = await request.get("/danh-muc/am-tu-sa?trang=3");
    expect(overPage.status()).toBe(404);
    const overMaterialPage = await request.get("/chat-lieu/chu-ne?trang=999");
    expect(overMaterialPage.status()).toBe(404);
    const overArtisanPage = await request.get("/nghe-nhan/chu-ban?trang=999");
    expect(overArtisanPage.status()).toBe(404);

    // 4. /danh-muc/am-tu-sa?chat-lieu=chu-ne and ?q=chu-ne -> noindex,follow and NO canonical (BR-SEO-11)
    await page.goto("/danh-muc/am-tu-sa?chat-lieu=chu-ne");
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex,\s*follow/i);
    await expect(page.locator('link[rel="canonical"]')).toHaveCount(0);

    await page.goto("/danh-muc/am-tu-sa?q=chu-ne");
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex,\s*follow/i);
    await expect(page.locator('link[rel="canonical"]')).toHaveCount(0);

    // 5. /san-pham/am-van-lo-chu-ne?utm_source=zalo -> canonical strips UTM + single clean og:type=product (BR-SEO-33)
    await page.goto("/san-pham/am-van-lo-chu-ne?utm_source=zalo");
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      "href",
      /\/san-pham\/am-van-lo-chu-ne$/
    );
    await expect(page.locator('meta[property="og:locale"]')).toHaveAttribute("content", "vi_VN");
    await expect(page.locator('meta[property="og:image"]')).toHaveAttribute("content", /\/og\?/);
    await expect(page.locator('head meta[property="og:type"]')).toHaveCount(1);
    await expect(page.locator('meta[property="og:type"]')).toHaveCount(1);
    await expect(page.locator('meta[property="og:type"]')).toHaveAttribute("content", "product");
    await expect(page.locator('meta[name="og:type"]')).toHaveCount(0);
  });

  test("AC-P3-06 & AC-P3-11: JSON-LD ProductGroup, SoldOut Product, Organization, Breadcrumb, BlogPosting, ProfilePage & BR-SEO-52 embedded card", async ({
    page
  }) => {
    // 1. Home -> Organization + WebSite (no SearchAction) + single og:type=website
    await page.goto("/");
    await expect(page.locator('meta[property="og:type"]')).toHaveCount(1);
    await expect(page.locator('meta[property="og:type"]')).toHaveAttribute("content", "website");
    const homeLd = await extractJsonLd(page);
    expect(homeLd.some((d) => d["@type"] === "Organization")).toBe(true);
    const webSite = homeLd.find((d) => d["@type"] === "WebSite");
    expect(webSite).toBeTruthy();
    expect("potentialAction" in (webSite ?? {})).toBe(false);

    // 2. Multi-variant PDP -> ProductGroup with 2 hasVariant + BreadcrumbList (AC-P3-11)
    await page.goto("/san-pham/am-van-lo-chu-ne");
    const multiLd = await extractJsonLd(page);
    const group = multiLd.find((d) => d["@type"] === "ProductGroup");
    expect(group).toBeTruthy();
    const variants = group?.hasVariant as Array<Record<string, unknown>>;
    expect(variants).toHaveLength(2);
    expect((variants[0].offers as Record<string, unknown>).price).toBe("3500000");
    expect((variants[0].offers as Record<string, unknown>).availability).toBe("https://schema.org/InStock");
    expect((variants[1].offers as Record<string, unknown>).price).toBe("4200000");
    expect(multiLd.some((d) => d["@type"] === "BreadcrumbList")).toBe(true);

    // 3. Sold unique PDP -> Product with SoldOut (AC-P3-06)
    await page.goto("/san-pham/am-doc-ban-chu-ban");
    const soldLd = await extractJsonLd(page);
    const soldProduct = soldLd.find((d) => d["@type"] === "Product");
    expect(soldProduct).toBeTruthy();
    expect((soldProduct?.offers as Record<string, unknown>).availability).toBe("https://schema.org/SoldOut");

    // 4. Article -> BlogPosting + BreadcrumbList + active embedded product card (archived hidden per BR-SEO-52) + og:type=article
    await page.goto("/kien-thuc/cach-khai-am-tu-sa");
    await expect(page.locator('meta[property="og:type"]')).toHaveCount(1);
    await expect(page.locator('meta[property="og:type"]')).toHaveAttribute("content", "article");
    const articleLd = await extractJsonLd(page);
    expect(articleLd.some((d) => d["@type"] === "BlogPosting")).toBe(true);
    expect(articleLd.some((d) => d["@type"] === "BreadcrumbList")).toBe(true);
    await expect(page.getByTestId("embedded-product-am-van-lo-chu-ne")).toBeVisible();

    // 5. Artisan & Author -> ProfilePage
    await page.goto("/nghe-nhan/chu-ban");
    const artisanLd = await extractJsonLd(page);
    expect(artisanLd.some((d) => d["@type"] === "ProfilePage")).toBe(true);

    await page.goto("/tac-gia/minh-tra");
    const authorLd = await extractJsonLd(page);
    expect(authorLd.some((d) => d["@type"] === "ProfilePage")).toBe(true);
  });

  test("BR-SEO-33 & BR-SEO-77: /og returns 1200x630 PNG, robots.txt & sitemap index + 9 child sitemaps work", async ({
    request
  }) => {
    // 1. /og route (outside /api/*) returns valid PNG image
    const ogRes = await request.get("/og?title=Am+Van+Lo+Chu+Ne&price=3.500.000");
    expect(ogRes.status()).toBe(200);
    expect(ogRes.headers()["content-type"]).toContain("image/png");
    const ogBytes = await ogRes.body();
    // PNG magic signature + IHDR width=1200 (0x000004B0) height=630 (0x00000276)
    expect(ogBytes.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
    expect(ogBytes.readUInt32BE(16)).toBe(1200);
    expect(ogBytes.readUInt32BE(20)).toBe(630);

    // 2. robots.txt when indexable
    const robotsRes = await request.get("/robots.txt");
    expect(robotsRes.status()).toBe(200);
    const robotsText = await robotsRes.text();
    expect(robotsText).toContain("Disallow: /gio-hang");
    expect(robotsText).toContain("Disallow: /api/");
    expect(robotsText).not.toContain("Disallow: /tim-kiem");
    expect(robotsText).toContain("/sitemap.xml");

    // 3. /sitemap.xml index points to all 9 child sitemaps
    const indexRes = await request.get("/sitemap.xml");
    expect(indexRes.status()).toBe(200);
    expect(indexRes.headers()["content-type"]).toContain("xml");
    const indexXml = await indexRes.text();
    for (const type of [
      "products",
      "categories",
      "collections",
      "landing",
      "materials",
      "artisans",
      "articles",
      "authors",
      "pages"
    ]) {
      expect(indexXml).toContain(`/sitemap-${type}.xml`);
    }

    // 4. /sitemap-products.xml contains <image:image>
    const prodRes = await request.get("/sitemap-products.xml");
    expect(prodRes.status()).toBe(200);
    const prodXml = await prodRes.text();
    expect(prodXml).toContain("/san-pham/am-van-lo-chu-ne");
    expect(prodXml).toContain("<image:image>");
    expect(prodXml).toContain("<image:loc>");
  });

  test("AC-P3-14: landing page < 4 products is noindex + excluded from BR-SEO-42 & sitemap; >= 4 becomes indexable + visible", async ({
    page,
    request
  }) => {
    try {
      await request.post(`${MOCK_API_BASE}/__test/seo-control`, { data: { topicFourProducts: false } });
      await request.post("/api/revalidate", {
        headers: { "X-Revalidate-Secret": REVALIDATE_SECRET },
        data: { tags: ["landing:am-tu-sa-it-sp", "landing-pages", "category:am-tu-sa", "sitemap", "catalog"] }
      });

      // With 3 products -> noindex, excluded from BR-SEO-42 & sitemap-landing.xml
      await page.goto("/chu-de/am-tu-sa-it-sp");
      await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex,\s*follow/i);
      await page.goto("/danh-muc/am-tu-sa");
      await expect(page.getByTestId("related-landing-links")).not.toContainText("Ấm tử sa sưu tầm giới hạn");
      const sitemapBefore = await (await request.get("/sitemap-landing.xml")).text();
      expect(sitemapBefore).not.toContain("/chu-de/am-tu-sa-it-sp");

      // Add 4th product + revalidate -> index,follow + shown in BR-SEO-42 + included in sitemap-landing.xml
      await request.post(`${MOCK_API_BASE}/__test/seo-control`, { data: { topicFourProducts: true } });
      await request.post("/api/revalidate", {
        headers: { "X-Revalidate-Secret": REVALIDATE_SECRET },
        data: { tags: ["landing:am-tu-sa-it-sp", "landing-pages", "category:am-tu-sa", "sitemap", "catalog"] }
      });

      await page.goto("/chu-de/am-tu-sa-it-sp");
      await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /index,\s*follow/i);
      await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", /\/chu-de\/am-tu-sa-it-sp$/);
      await page.goto("/danh-muc/am-tu-sa");
      await expect(page.getByTestId("related-landing-links")).toContainText("Ấm tử sa sưu tầm giới hạn");
      const sitemapAfter = await (await request.get("/sitemap-landing.xml")).text();
      expect(sitemapAfter).toContain("/chu-de/am-tu-sa-it-sp");
    } finally {
      await request.post(`${MOCK_API_BASE}/__test/seo-control`, { data: { topicFourProducts: false } });
      await request.post("/api/revalidate", {
        headers: { "X-Revalidate-Secret": REVALIDATE_SECRET },
        data: { tags: ["landing:am-tu-sa-it-sp", "landing-pages", "category:am-tu-sa", "sitemap", "catalog"] }
      });
    }
  });

  test("AC-P3-07: PDP serves tag-cached price and updates immediately after /api/revalidate", async ({
    page,
    request
  }) => {
    try {
      // Seed initial price and warm cache
      await request.post(`${MOCK_API_BASE}/__test/seo-control`, { data: { cacheProductPriceVnd: 2500000 } });
      await request.post("/api/revalidate", {
        headers: { "X-Revalidate-Secret": REVALIDATE_SECRET },
        data: { tags: ["product:am-cache-revalidate-test", "catalog"] }
      });

      await page.goto("/san-pham/am-cache-revalidate-test");
      await expect(page.getByTestId("pdp-effective-price")).toContainText("2.500.000");

      // Update mock backend price WITHOUT revalidating yet -> Next Data Cache keeps serving 2.500.000
      await request.post(`${MOCK_API_BASE}/__test/seo-control`, { data: { cacheProductPriceVnd: 2100000 } });
      await page.goto("/san-pham/am-cache-revalidate-test");
      await expect(page.getByTestId("pdp-effective-price")).toContainText("2.500.000");

      // Revalidate tag -> page updates immediately to 2.100.000
      const rev = await request.post("/api/revalidate", {
        headers: { "X-Revalidate-Secret": REVALIDATE_SECRET },
        data: { tags: ["product:am-cache-revalidate-test", "catalog"] }
      });
      expect(rev.status()).toBe(200);

      await page.goto("/san-pham/am-cache-revalidate-test");
      await expect(page.getByTestId("pdp-effective-price")).toContainText("2.100.000");
    } finally {
      await request.post(`${MOCK_API_BASE}/__test/seo-control`, { data: { cacheProductPriceVnd: 2500000 } });
      await request.post("/api/revalidate", {
        headers: { "X-Revalidate-Secret": REVALIDATE_SECRET },
        data: { tags: ["product:am-cache-revalidate-test", "catalog"] }
      });
    }
  });

  test("AC-P3-09: SITE_INDEXABLE=false forces robots Disallow: /, empty sitemap, and noindex,nofollow", async ({
    page,
    request
  }) => {
    try {
      await request.post(`${MOCK_API_BASE}/__test/seo-control`, { data: { siteIndexable: false } });
      await request.post("/api/revalidate", {
        headers: { "X-Revalidate-Secret": REVALIDATE_SECRET },
        data: { tags: ["settings", "sitemap", "catalog", "product:am-van-lo-chu-ne"] }
      });

      const robotsText = await (await request.get("/robots.txt")).text();
      expect(robotsText).toContain("Disallow: /");
      expect(robotsText).not.toContain("/sitemap.xml");

      const indexXml = await (await request.get("/sitemap.xml")).text();
      expect(indexXml).not.toContain("<sitemap>");

      const prodXml = await (await request.get("/sitemap-products.xml")).text();
      expect(prodXml).not.toContain("<url>");

      await page.goto("/san-pham/am-van-lo-chu-ne");
      await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex,\s*nofollow/i);
    } finally {
      await request.post(`${MOCK_API_BASE}/__test/seo-control`, { data: { siteIndexable: true } });
      await request.post("/api/revalidate", {
        headers: { "X-Revalidate-Secret": REVALIDATE_SECRET },
        data: { tags: ["settings", "sitemap", "catalog", "product:am-van-lo-chu-ne"] }
      });
    }
  });

  test("BR-SEO-03 redirect proxy caches lookups and invalidates immediately on POST /api/revalidate tag 'redirects'", async ({
    request
  }) => {
    const testPath = "/san-pham/am-redirect-cache-test";
    const validPath = "/san-pham/am-van-lo-chu-ne";

    try {
      // Reset upstream lookup counter and clear storefront redirect cache
      await request.post(`${MOCK_API_BASE}/__test/seo-control`, {
        data: { resetRedirectLookups: true, setDynamicRedirect: { source: testPath, target: null } }
      });
      await request.post("/api/revalidate", {
        headers: { "X-Revalidate-Secret": REVALIDATE_SECRET },
        data: { tags: ["redirects"] }
      });

      // 1. Repeated requests to a valid public path only query upstream redirects ONCE (cached negative lookup)
      const firstValid = await request.get(validPath, { maxRedirects: 0 });
      expect(firstValid.status()).toBe(200);
      const secondValid = await request.get(validPath, { maxRedirects: 0 });
      expect(secondValid.status()).toBe(200);
      const statsAfterValid = (await (await request.get(`${MOCK_API_BASE}/__test/redirect-stats`)).json()) as {
        lookups: Record<string, number>;
      };
      expect(statsAfterValid.lookups[validPath]).toBe(1);

      // 2. Repeated requests to unmapped path cache the miss (404)
      expect((await request.get(testPath, { maxRedirects: 0 })).status()).toBe(404);
      expect((await request.get(testPath, { maxRedirects: 0 })).status()).toBe(404);
      const statsAfterMiss = (await (await request.get(`${MOCK_API_BASE}/__test/redirect-stats`)).json()) as {
        lookups: Record<string, number>;
      };
      expect(statsAfterMiss.lookups[testPath]).toBe(1);

      // 3. Add redirect upstream WITHOUT revalidating yet -> still served from bounded cache (404, count stays 1)
      await request.post(`${MOCK_API_BASE}/__test/seo-control`, {
        data: { setDynamicRedirect: { source: testPath, target: validPath } }
      });
      expect((await request.get(testPath, { maxRedirects: 0 })).status()).toBe(404);
      const statsBeforeRevalidate = (await (await request.get(`${MOCK_API_BASE}/__test/redirect-stats`)).json()) as {
        lookups: Record<string, number>;
      };
      expect(statsBeforeRevalidate.lookups[testPath]).toBe(1);

      // 4. Revalidate tag "redirects" -> new 301 takes effect immediately AND subsequent hits stay cached
      const rev = await request.post("/api/revalidate", {
        headers: { "X-Revalidate-Secret": REVALIDATE_SECRET },
        data: { tags: ["redirects"] }
      });
      expect(rev.status()).toBe(200);

      const redirected = await request.get(testPath, { maxRedirects: 0 });
      expect(redirected.status()).toBe(301);
      expect(redirected.headers()["location"]).toMatch(/\/san-pham\/am-van-lo-chu-ne$/);

      const redirectedCached = await request.get(testPath, { maxRedirects: 0 });
      expect(redirectedCached.status()).toBe(301);
      const statsAfterRevalidate = (await (await request.get(`${MOCK_API_BASE}/__test/redirect-stats`)).json()) as {
        lookups: Record<string, number>;
      };
      expect(statsAfterRevalidate.lookups[testPath]).toBe(2);
    } finally {
      await request.post(`${MOCK_API_BASE}/__test/seo-control`, {
        data: { setDynamicRedirect: { source: testPath, target: null } }
      });
      await request.post("/api/revalidate", {
        headers: { "X-Revalidate-Secret": REVALIDATE_SECRET },
        data: { tags: ["redirects"] }
      });
    }
  });

  test("AC-P3-12 & AC-P3-13: sold unique piece serves 200 (SoldOut + similar works with fallback), then 301 -> 200 after archive; never-published archived returns 404", async ({
    page,
    request
  }) => {
    const lifecycleSlug = "am-doc-ban-vong-doi";
    const lifecyclePath = `/san-pham/${lifecycleSlug}`;

    try {
      // Reset lifecycle state and caches
      await request.post(`${MOCK_API_BASE}/__test/seo-control`, {
        data: { soldUniqueLifecycleArchived: false }
      });
      await request.post("/api/revalidate", {
        headers: { "X-Revalidate-Secret": REVALIDATE_SECRET },
        data: { tags: ["redirects", `product:${lifecycleSlug}`, "catalog", "sitemap"] }
      });

      // 1. Before 180 days: HTTP 200, "Đã bán" badge, JSON-LD SoldOut, and "Tác phẩm tương tự còn hàng" right below hero
      const soldRes = await page.goto(lifecyclePath);
      expect(soldRes?.status()).toBe(200);
      await expect(page.getByTestId("pdp-availability")).toHaveText("Đã bán");
      await expect(page.getByTestId("pdp-sold-unique-notice")).toBeVisible();
      await expect(page.getByTestId("sold-similar-works")).toBeVisible();
      await expect(page.getByTestId("sold-similar-works")).toContainText("Ấm Văn Lộ Chu Nê");
      await expect(page.getByTestId("sold-similar-works")).not.toContainText("Ấm Thạch Biều Độc Bản Chu Bân");

      const soldLd = await extractJsonLd(page);
      const soldProduct = soldLd.find((d) => d["@type"] === "Product");
      expect(soldProduct).toBeTruthy();
      expect((soldProduct?.offers as Record<string, unknown>).availability).toBe("https://schema.org/SoldOut");

      // 1b. When artisan has 0 other in-stock works, similar works seamlessly falls back to same material (BR-SEO-21)
      const fallbackRes = await page.goto("/san-pham/am-doc-ban-fallback-chat-lieu");
      expect(fallbackRes?.status()).toBe(200);
      await expect(page.getByTestId("sold-similar-works")).toBeVisible();
      await expect(page.getByTestId("sold-similar-works")).toContainText("Ấm Văn Lộ Chu Nê");

      // 2. Simulate ArchiveSoldUniqueProductsJob after 180 days + StorefrontInvalidate ("redirects", "product:...")
      await request.post(`${MOCK_API_BASE}/__test/seo-control`, {
        data: { soldUniqueLifecycleArchived: true }
      });
      const rev = await request.post("/api/revalidate", {
        headers: { "X-Revalidate-Secret": REVALIDATE_SECRET },
        data: { tags: ["redirects", `product:${lifecycleSlug}`, "artisan:chu-ban", "catalog", "sitemap", "feed"] }
      });
      expect(rev.status()).toBe(200);

      // Single-hop 301 to artisan page (/nghe-nhan/chu-ban), and following redirect lands on HTTP 200
      const archivedHop = await request.get(lifecyclePath, { maxRedirects: 0 });
      expect(archivedHop.status()).toBe(301);
      expect(archivedHop.headers()["location"]).toMatch(/\/nghe-nhan\/chu-ban$/);

      const finalResponse = await page.goto(lifecyclePath);
      expect(finalResponse?.status()).toBe(200);
      await expect(page).toHaveURL(/\/nghe-nhan\/chu-ban$/);
      await expect(page.locator("h1")).toContainText("Chu Bân");

      // 3. AC-P3-13: Never-published archived product has no redirect and returns true HTTP 404
      const neverPublishedRes = await request.get("/san-pham/san-pham-nhap-chua-tung-publish", { maxRedirects: 0 });
      expect(neverPublishedRes.status()).toBe(404);
    } finally {
      await request.post(`${MOCK_API_BASE}/__test/seo-control`, {
        data: { soldUniqueLifecycleArchived: false }
      });
      await request.post("/api/revalidate", {
        headers: { "X-Revalidate-Secret": REVALIDATE_SECRET },
        data: { tags: ["redirects", `product:${lifecycleSlug}`, "catalog", "sitemap"] }
      });
    }
  });
});
