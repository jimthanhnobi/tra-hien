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
    expect(redirectRes.headers()["cache-control"]).toBe("private, max-age=300");
    expect(redirectRes.headers()["location"]).toMatch(/\/san-pham\/am-van-lo-chu-ne$/);

    // Campaign parameters survive the 301 (first from the lookup, then from its cache); the rest is dropped.
    for (let i = 0; i < 2; i++) {
      const tracked = await request.get("/san-pham/am-cu-da-doi-slug?utm_source=zalo&gclid=G1&trang=9", { maxRedirects: 0 });
      expect(tracked.status()).toBe(301);
      expect(tracked.headers()["location"]).toMatch(/\/san-pham\/am-van-lo-chu-ne\?utm_source=zalo&gclid=G1$/);
    }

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

    // 5. /san-pham/am-van-lo-chu-ne?utm_source=zalo -> canonical strips UTM, og:image falls back to cover image, single clean og:type=product (BR-SEO-33)
    await page.goto("/san-pham/am-van-lo-chu-ne?utm_source=zalo");
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      "href",
      /\/san-pham\/am-van-lo-chu-ne$/
    );
    await expect(page.locator('meta[property="og:locale"]')).toHaveAttribute("content", "vi_VN");
    await expect(page.locator('meta[property="og:image"]')).toHaveAttribute("content", /teapot-1\.webp$/);
    await expect(page.locator('head meta[property="og:type"]')).toHaveCount(1);
    await expect(page.locator('meta[property="og:type"]')).toHaveCount(1);
    await expect(page.locator('meta[property="og:type"]')).toHaveAttribute("content", "product");
    await expect(page.locator('meta[name="og:type"]')).toHaveCount(0);

    // 5b. Product without explicit ogImage and without cover image falls back to dynamic /og?
    await page.goto("/san-pham/am-khong-anh-og-test");
    await expect(page.locator('meta[property="og:image"]')).toHaveAttribute("content", /\/og\?/);

    // 6. Article category soft-404 guard: unknown & malformed slugs return 404 (noindex, no canonical); valid empty category returns 200 with real name
    const missingCatRes = await page.goto("/kien-thuc/chuyen-muc/khong-ton-tai");
    expect(missingCatRes?.status()).toBe(404);
    await expect(page.locator('meta[name="robots"]').first()).toHaveAttribute("content", /noindex,\s*nofollow/i);
    await expect(page.locator('link[rel="canonical"]')).toHaveCount(0);

    const malformedCatRes = await request.get("/kien-thuc/chuyen-muc/bad--slug");
    expect(malformedCatRes.status()).toBe(404);

    const emptyCatRes = await page.goto("/kien-thuc/chuyen-muc/chuyen-muc-trong");
    expect(emptyCatRes?.status()).toBe(200);
    await expect(page.locator("h1")).toHaveText("Chuyên mục trống");
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", /\/kien-thuc\/chuyen-muc\/chuyen-muc-trong$/);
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

    // 2. Multi-variant PDP -> ProductGroup with 2 hasVariant (size + Decision 1 MerchantReturnPolicy) + BreadcrumbList (AC-P3-11)
    await page.goto("/san-pham/am-van-lo-chu-ne");
    const multiLd = await extractJsonLd(page);
    const group = multiLd.find((d) => d["@type"] === "ProductGroup");
    expect(group).toBeTruthy();
    expect(group?.variesBy).toBe("https://schema.org/size");
    const variants = group?.hasVariant as Array<Record<string, unknown>>;
    expect(variants).toHaveLength(2);
    expect(variants[0].size).toBe("180ml");
    expect(variants[1].size).toBe("245ml");
    const offer0 = variants[0].offers as Record<string, unknown>;
    expect(offer0.price).toBe("3500000");
    expect(offer0.availability).toBe("https://schema.org/InStock");
    const returnPolicy0 = offer0.hasMerchantReturnPolicy as Record<string, unknown>;
    expect(returnPolicy0.returnPolicyCategory).toBe("https://schema.org/MerchantReturnNotPermitted");
    expect(String(returnPolicy0.merchantReturnLink)).toMatch(/^https?:\/\/.+\/trang\/chinh-sach-doi-tra$/);
    expect("merchantReturnDays" in returnPolicy0).toBe(false);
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
    expect(robotsText).toContain("Disallow: /q/");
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

    // 4. /sitemap-products.xml contains <image:image> and /sitemap-pages.xml contains static hubs + DB pages
    const prodRes = await request.get("/sitemap-products.xml");
    expect(prodRes.status()).toBe(200);
    const prodXml = await prodRes.text();
    expect(prodXml).toContain("/san-pham/am-van-lo-chu-ne");
    expect(prodXml).toContain("<image:image>");
    expect(prodXml).toContain("<image:loc>");

    const pagesRes = await request.get("/sitemap-pages.xml");
    expect(pagesRes.status()).toBe(200);
    const pagesXml = await pagesRes.text();
    expect(pagesXml).toContain("<loc>https://tratamgiao.vn/</loc></url>");
    expect(pagesXml).toContain("<loc>https://tratamgiao.vn/chat-lieu</loc></url>");
    expect(pagesXml).toContain("<loc>https://tratamgiao.vn/nghe-nhan</loc></url>");
    expect(pagesXml).toContain("<loc>https://tratamgiao.vn/kien-thuc</loc></url>");
    expect(pagesXml).toContain("<loc>https://tratamgiao.vn/cua-hang</loc></url>");
    expect(pagesXml).toContain("/trang/chinh-sach-doi-tra");

    // 5. Static brand site icons (>= 48x48) return HTTP 200 with valid binary headers & exact dimensions
    const icoRes = await request.get("/favicon.ico");
    expect(icoRes.status()).toBe(200);
    const icoBytes = await icoRes.body();
    expect(icoBytes.subarray(0, 4).toString("hex")).toBe("00000100");
    expect(icoBytes[6]).toBe(48);
    expect(icoBytes[7]).toBe(48);
    expect(icoBytes.subarray(22, 30).toString("hex")).toBe("89504e470d0a1a0a");

    for (const [iconPath, size] of [
      ["/icon-96.png", 96],
      ["/icon-192.png", 192],
      ["/apple-touch-icon.png", 180]
    ] as const) {
      const iconRes = await request.get(iconPath);
      expect(iconRes.status()).toBe(200);
      const pngBytes = await iconRes.body();
      expect(pngBytes.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
      expect(pngBytes.readUInt32BE(16)).toBe(size);
      expect(pngBytes.readUInt32BE(20)).toBe(size);
    }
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

  test("product cards inside articles follow a price change announced for the product", async ({ page, request }) => {
    const setPrice = (value: number) =>
      request.post(`${MOCK_API_BASE}/__test/seo-control`, { data: { embeddedCardPriceVnd: value } });
    // Exactly the tags the backend sends when a price changes.
    const announce = () =>
      request.post("/api/revalidate", {
        headers: { "X-Revalidate-Secret": REVALIDATE_SECRET },
        data: { tags: ["catalog", "product:am-gia-ton-thu"] }
      });
    const card = page.getByTestId("embedded-product-am-gia-ton-thu");
    try {
      await setPrice(3500000);
      await page.goto("/kien-thuc/gia-trong-the-nhung");
      await expect(card).toContainText("3.500.000");
      await setPrice(2900000);
      await page.goto("/kien-thuc/gia-trong-the-nhung");
      await expect(card).toContainText("3.500.000");
      expect((await announce()).status()).toBe(200);
      await page.goto("/kien-thuc/gia-trong-the-nhung");
      await expect(card).toContainText("2.900.000");
    } finally {
      await setPrice(3500000);
      await announce();
    }
  });

  test("a sale updates the product page and its card inside an article without a catalogue-wide refresh", async ({
    page,
    request
  }) => {
    const setStock = (value: string) =>
      request.post(`${MOCK_API_BASE}/__test/seo-control`, { data: { stockTestAvailability: value } });
    // Exactly the tags the backend sends when a unique piece is sold.
    const announce = () =>
      request.post("/api/revalidate", {
        headers: { "X-Revalidate-Secret": REVALIDATE_SECRET },
        data: { tags: ["product:am-gia-ton-thu", "stock", "sitemap", "feed"] }
      });
    const card = page.getByTestId("embedded-product-am-gia-ton-thu");
    try {
      await setStock("in_stock");
      await announce();
      await page.goto("/kien-thuc/gia-trong-the-nhung");
      await expect(card).toContainText("Còn hàng");
      await setStock("sold");
      expect((await announce()).status()).toBe(200);
      await page.goto("/kien-thuc/gia-trong-the-nhung");
      await expect(card).toContainText("Đã bán");
      await page.goto("/san-pham/am-gia-ton-thu");
      await expect(page.getByTestId("pdp-availability").first()).toContainText("Đã bán");
    } finally {
      await setStock("in_stock");
      await announce();
    }
  });

  test("API outage keeps the cached copy, answers 503 with Retry-After without one, and leaves real 404 alone", async ({
    page,
    request
  }) => {
    const outages = ["gian-doan", "khong-co-that", "sitemap-data?type=collections"];
    const control = (data: object) => request.post(`${MOCK_API_BASE}/__test/seo-control`, { data });
    // Without cached lookups every visit asks the API again, so the check in the proxy really runs.
    const dropCaches = () =>
      request.post("/api/revalidate", {
        headers: { "X-Revalidate-Secret": REVALIDATE_SECRET },
        data: { tags: ["sitemap", "redirects"] }
      });
    try {
      expect((await request.get("/danh-muc/gian-doan-da-mo")).status()).toBe(200);
      await control({ startOutages: outages });
      await dropCaches();

      const kept = await request.get("/danh-muc/gian-doan-da-mo");
      expect(kept.status()).toBe(200);
      expect(await kept.text()).toContain("Danh mục thử gián đoạn");

      for (const path of ["/danh-muc/gian-doan-chua-mo", "/danh-muc/gian-doan-chua-mo?trang=2"]) {
        const res = await request.get(path);
        expect(res.status(), path).toBe(503);
        expect(res.headers()["retry-after"]).toBe("120");
        expect(res.headers()["cache-control"]).toContain("no-store");
        expect(res.headers()["content-security-policy"]).toContain("default-src 'self'");
      }
      const sitemap = await request.get("/sitemap-collections.xml");
      expect(sitemap.status()).toBe(503);
      expect(sitemap.headers()["retry-after"]).toBe("120");

      for (const width of [390, 1280]) {
        await page.setViewportSize({ width, height: 844 });
        await page.goto("/danh-muc/gian-doan-chua-mo");
        await expect(page.getByRole("heading", { level: 1 })).toHaveText("Không thể tải nội dung lúc này");
      }

      await control({ endOutages: outages });
      expect((await request.get("/danh-muc/khong-co-that")).status()).toBe(404);
      expect((await request.get("/danh-muc/gian-doan-chua-mo")).status()).toBe(200);
      expect((await request.get("/danh-muc/gian-doan-chua-mo?trang=2")).status()).toBe(404);
      expect((await request.get("/sitemap-collections.xml")).status()).toBe(200);
    } finally {
      await control({ endOutages: outages });
      await dropCaches();
    }
  });

  test("failing product reads answer 503 on every visit after the first while redirects still work", async ({ request }) => {
    const outages = ["category=hang-tam-loi", "q=hang-tam-loi"];
    const control = (data: object) => request.post(`${MOCK_API_BASE}/__test/seo-control`, { data });
    const dropRedirects = () =>
      request.post("/api/revalidate", {
        headers: { "X-Revalidate-Secret": REVALIDATE_SECRET },
        data: { tags: ["redirects"] }
      });
    try {
      await control({ startOutages: outages });
      for (const path of ["/danh-muc/hang-tam-loi", "/tim-kiem?q=hang-tam-loi"]) {
        // Known limit: the first failing page teaches the store about the outage and may answer 500 itself.
        expect((await request.get(path)).status(), path).toBeGreaterThanOrEqual(500);
        for (let i = 0; i < 2; i++) {
          await dropRedirects();
          const res = await request.get(path);
          expect(res.status(), path).toBe(503);
          expect(res.headers()["retry-after"]).toBe("120");
        }
      }
      // Pages that do not need those reads are served as usual.
      expect((await request.get("/danh-muc/gian-doan-da-mo")).status()).toBe(200);
      await control({ endOutages: outages });
      expect((await request.get("/danh-muc/hang-tam-loi")).status()).toBe(200);
      expect((await request.get("/tim-kiem?q=hang-tam-loi")).status()).toBe(200);
    } finally {
      await control({ endOutages: outages });
    }
  });

  test("a detail read that fails once never gives a 200 page with noindex", async ({ request }) => {
    // [page, tag prefix, slug, the detail read that fails]
    const pages = [
      ["san-pham", "product", "am-van-lo-chu-ne", "/products/SLUG$"],
      ["danh-muc", "category", "am-tu-sa", "/categories/SLUG$"],
      ["bo-suu-tap", "collection", "qua-tang-cao-cap", "/collections/SLUG$"],
      ["chat-lieu", "material", "chu-ne", "/materials/SLUG$"],
      ["nghe-nhan", "artisan", "chu-ban", "/artisans/SLUG$"],
      ["chu-de", "landing", "am-tu-sa-chu-ne", "/landing-pages/SLUG$"],
      ["kien-thuc", "article", "cach-khai-am-tu-sa", "/articles/SLUG$"],
      ["kien-thuc/chuyen-muc", "article-category", "kinh-nghiem-dung-am", "/articles\\?category=SLUG(&|$)"],
      ["tac-gia", "author", "minh-tra", "/authors/SLUG(\\?|$)"],
      ["trang", "page", "chinh-sach-doi-tra", "/pages/SLUG$"]
    ] as const;
    const noindex = /<meta name="robots" content="[^"]*noindex/i;
    for (const [route, tag, name, read] of pages) {
      const slug = `${name}-loi-mot-lan`;
      const path = `/${route}/${slug}`;
      // No cached copy from an earlier run.
      const dropped = await request.post("/api/revalidate", {
        headers: { "X-Revalidate-Secret": REVALIDATE_SECRET },
        data: { tags: [`${tag}:${slug}`] }
      });
      expect(dropped.status(), path).toBe(200);
      await request.post(`${MOCK_API_BASE}/__test/seo-control`, { data: { failOnce: read.replace("SLUG", slug) } });

      // Metadata and page share the one failed read, so the page fails too. Without cache() in server-api.ts this
      // depends on timing: it only turns into a 200 when the page reads later than the metadata.
      expect((await request.get(path)).status(), path).toBeGreaterThanOrEqual(500);

      const recovered = await request.get(path);
      expect(recovered.status(), path).toBe(200);
      expect(await recovered.text(), path).not.toMatch(noindex);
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

      const pagesXmlBlocked = await (await request.get("/sitemap-pages.xml")).text();
      expect(pagesXmlBlocked).not.toContain("<url>");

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
    const targetPath = "/san-pham/am-van-lo-chu-ne";
    // Counted below, so it must be a page no spec running in parallel visits.
    const validPath = "/san-pham/am-khong-anh-og-test";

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
        data: { setDynamicRedirect: { source: testPath, target: targetPath } }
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

  test("BR-SEO-80, BR-SEO-81, AC-P3-11: /feeds/google-merchant.xml matches SSR JSON-LD prices/availability/shipping, honors SITE_INDEXABLE=false, and revalidates on tag 'feed'", async ({
    page,
    request
  }) => {
    const parseFeedItems = async (xmlText: string) =>
      page.evaluate((raw) => {
        const doc = new DOMParser().parseFromString(raw, "application/xml");
        const parseError = doc.querySelector("parsererror");
        if (parseError) {
          return { parseError: parseError.textContent ?? "XML parse error", items: [] as Array<Record<string, string | null>> };
        }
        const gNs = "http://base.google.com/ns/1.0";
        const gText = (el: Element, local: string) =>
          el.getElementsByTagNameNS(gNs, local)[0]?.textContent?.trim() ?? null;
        const items = Array.from(doc.getElementsByTagName("item")).map((item) => {
          const shipping = item.getElementsByTagNameNS(gNs, "shipping")[0];
          const shippingPrice = shipping?.getElementsByTagNameNS(gNs, "price")[0]?.textContent?.trim() ?? null;
          return {
            id: gText(item, "id"),
            itemGroupId: gText(item, "item_group_id"),
            title: item.getElementsByTagName("title")[0]?.textContent?.trim() ?? null,
            link: item.getElementsByTagName("link")[0]?.textContent?.trim() ?? null,
            availability: gText(item, "availability"),
            price: gText(item, "price"),
            salePrice: gText(item, "sale_price"),
            salePriceEffectiveDate: gText(item, "sale_price_effective_date"),
            condition: gText(item, "condition"),
            brand: gText(item, "brand"),
            identifierExists: gText(item, "identifier_exists"),
            googleProductCategory: gText(item, "google_product_category"),
            shippingPrice,
            shippingWeight: gText(item, "shipping_weight")
          };
        });
        return { parseError: null as string | null, items };
      }, xmlText);

    try {
      await request.post(`${MOCK_API_BASE}/__test/seo-control`, {
        data: { siteIndexable: true, cacheProductPriceVnd: 2500000 }
      });
      await request.post("/api/revalidate", {
        headers: { "X-Revalidate-Secret": REVALIDATE_SECRET },
        data: { tags: ["feed", "catalog", "settings"] }
      });

      // 1. Fetch /feeds/google-merchant.xml -> HTTP 200, application/xml, well-formed RSS 2.0
      const feedRes = await request.get("/feeds/google-merchant.xml");
      expect(feedRes.status()).toBe(200);
      expect(feedRes.headers()["content-type"]).toContain("application/xml");
      const feedXml = await feedRes.text();

      await page.goto("/san-pham/am-van-lo-chu-ne");
      const parsed = await parseFeedItems(feedXml);
      expect(parsed.parseError).toBeNull();
      expect(parsed.items.length).toBeGreaterThanOrEqual(4);

      // 2. Parity with multi-variant ProductGroup JSON-LD on /san-pham/am-van-lo-chu-ne (AC-P3-11, BR-SEO-81)
      const multiLd = await extractJsonLd(page);
      const group = multiLd.find((d) => d["@type"] === "ProductGroup")!;
      expect(group).toBeTruthy();
      expect("brand" in group).toBe(false); // GAP-P315-02: never add fake brand to JSON-LD
      const ldVariants = group.hasVariant as Array<Record<string, unknown>>;
      expect(ldVariants).toHaveLength(2);

      for (const ldVar of ldVariants) {
        expect("brand" in ldVar).toBe(false);
        const sku = String(ldVar.sku);
        const feedItem = parsed.items.find((i) => i.id === sku)!;
        expect(feedItem).toBeTruthy();
        expect(feedItem.itemGroupId).toBeTruthy();
        expect(feedItem.brand).toBeNull();
        expect(feedItem.identifierExists).toBe("no");
        expect(feedItem.condition).toBe("new");

        const offer = ldVar.offers as Record<string, unknown>;
        const effectiveFeedPrice = (feedItem.salePrice ?? feedItem.price)!.replace(" VND", "");
        expect(effectiveFeedPrice).toBe(String(offer.price));
        const expectedFeedAvail = offer.availability === "https://schema.org/InStock" ? "in_stock" : "out_of_stock";
        expect(feedItem.availability).toBe(expectedFeedAvail);
        const ldShipping = (offer.shippingDetails as { shippingRate: { value: string } }).shippingRate.value;
        expect(feedItem.shippingPrice).toBe(`${ldShipping} VND`);
      }

      // 3. Parity with sold unique piece on /san-pham/am-doc-ban-chu-ban (SoldOut -> out_of_stock)
      await page.goto("/san-pham/am-doc-ban-chu-ban");
      const soldLd = await extractJsonLd(page);
      const soldProduct = soldLd.find((d) => d["@type"] === "Product")!;
      expect("brand" in soldProduct).toBe(false);
      const soldOffer = soldProduct.offers as Record<string, unknown>;
      expect(soldOffer.availability).toBe("https://schema.org/SoldOut");
      const soldFeedItem = parsed.items.find((i) => i.id === "ATS-CN-0002")!;
      expect(soldFeedItem).toBeTruthy();
      expect(soldFeedItem.itemGroupId).toBeNull();
      expect(soldFeedItem.availability).toBe("out_of_stock");
      expect(soldFeedItem.price).toBe(`${soldOffer.price} VND`);

      // 4. GAP-P315-01: optional google_product_category & shipping_weight omitted when null, item kept with flat shipping
      const optionalItem = parsed.items.find((i) => i.id === "CTT-TN-0003")!;
      expect(optionalItem).toBeTruthy();
      expect(optionalItem.googleProductCategory).toBeNull();
      expect(optionalItem.shippingWeight).toBeNull();
      expect(optionalItem.shippingPrice).toBe("35000 VND");

      // 5. Cache + /api/revalidate tag "feed" updates feed price immediately
      const cachedBefore = parsed.items.find((i) => i.id === "ATS-CACHE-01")!;
      expect(cachedBefore.salePrice).toBe("2500000 VND");

      await request.post(`${MOCK_API_BASE}/__test/seo-control`, { data: { cacheProductPriceVnd: 2200000 } });
      const stillCachedXml = await (await request.get("/feeds/google-merchant.xml")).text();
      const stillCached = (await parseFeedItems(stillCachedXml)).items.find((i) => i.id === "ATS-CACHE-01")!;
      expect(stillCached.salePrice).toBe("2500000 VND");

      const revFeed = await request.post("/api/revalidate", {
        headers: { "X-Revalidate-Secret": REVALIDATE_SECRET },
        data: { tags: ["feed"] }
      });
      expect(revFeed.status()).toBe(200);
      const refreshedXml = await (await request.get("/feeds/google-merchant.xml")).text();
      const refreshed = (await parseFeedItems(refreshedXml)).items.find((i) => i.id === "ATS-CACHE-01")!;
      expect(refreshed.salePrice).toBe("2200000 VND");

      // 6. AC-P3-09: SITE_INDEXABLE=false returns valid empty RSS 2.0 with 0 <item>
      await request.post(`${MOCK_API_BASE}/__test/seo-control`, { data: { siteIndexable: false } });
      await request.post("/api/revalidate", {
        headers: { "X-Revalidate-Secret": REVALIDATE_SECRET },
        data: { tags: ["settings", "feed"] }
      });
      const blockedRes = await request.get("/feeds/google-merchant.xml");
      expect(blockedRes.status()).toBe(200);
      expect(blockedRes.headers()["content-type"]).toContain("application/xml");
      const blockedParsed = await parseFeedItems(await blockedRes.text());
      expect(blockedParsed.parseError).toBeNull();
      expect(blockedParsed.items).toHaveLength(0);
    } finally {
      await request.post(`${MOCK_API_BASE}/__test/seo-control`, {
        data: { siteIndexable: true, cacheProductPriceVnd: 2500000 }
      });
      await request.post("/api/revalidate", {
        headers: { "X-Revalidate-Secret": REVALIDATE_SECRET },
        data: { tags: ["settings", "feed", "catalog"] }
      });
    }
  });

  test("AC-P3-16 / GAP-P317-01: 404 returns real HTTP 404, reports internally with secret (0 PII), fails open, and blocks public proxy", async ({
    page,
    request
  }) => {
    try {
      await request.post(`${MOCK_API_BASE}/__test/not-found/reset`, { data: { delayMs: 0 } });

      // 1. Public proxy MUST block POST /api/v1/store/not-found with 404 (never forward secret)
      const proxyRes = await request.post("/api/v1/store/not-found", {
        headers: {
          "Content-Type": "application/json",
          "X-Store-Internal-Secret": "attacker-forged-secret"
        },
        data: { path: "/forged-via-proxy", isBot: false }
      });
      expect(proxyRes.status()).toBe(404);

      // 2. Real nonexistent storefront page returns HTTP 404, strips client spoofed x-tp-request-path & query PII,
      //    and reports normalized pathname with X-Store-Internal-Secret.
      await page.setExtraHTTPHeaders({
        "x-tp-request-path": "/spoofed-by-client",
        referer: "https://www.google.com/search?q=secret-pii-query"
      });
      const res = await page.goto("/trang-khong-ton-tai-p317?email=secret@example.com&phone=0909123456");
      expect(res?.status()).toBe(404);
      await expect(page.getByRole("heading", { name: /Không tìm thấy trang/i })).toBeVisible();

      const recorded = (await (await request.get(`${MOCK_API_BASE}/__test/not-found`)).json()) as {
        items: Array<{ path: string; referrerHost: string | null; isBot: boolean; secret: string | null }>;
      };
      const hit = recorded.items.find((x) => x.path === "/trang-khong-ton-tai-p317");
      expect(hit).toBeTruthy();
      expect(hit?.secret).toBe("test-store-internal-secret-p317");
      expect(hit?.referrerHost).toBe("www.google.com");
      expect(recorded.items.some((x) => x.path.includes("spoofed") || x.path.includes("secret@"))).toBe(false);

      // 3. Regression: GET /favicon.ico with spoofed x-tp-request-path MUST NOT bypass proxy header strip
      await request.post(`${MOCK_API_BASE}/__test/not-found/reset`, { data: { delayMs: 0 } });
      await request.get("/favicon.ico", {
        headers: { "x-tp-request-path": "/spoofed-via-favicon" }
      });
      const afterFavicon = (await (await request.get(`${MOCK_API_BASE}/__test/not-found`)).json()) as {
        items: Array<{ path: string }>;
      };
      expect(afterFavicon.items.some((x) => x.path.includes("spoofed-via-favicon"))).toBe(false);
      expect(afterFavicon.items).toHaveLength(0);

      // 4. Fail-open when backend not-found endpoint exceeds 800ms timeout: page STILL renders HTTP 404 cleanly!
      await request.post(`${MOCK_API_BASE}/__test/not-found/reset`, { data: { delayMs: 1200 } });
      const slowRes = await page.goto("/trang-khong-ton-tai-cham-p317");
      expect(slowRes?.status()).toBe(404);
      await expect(page.getByRole("heading", { name: /Không tìm thấy trang/i })).toBeVisible();
    } finally {
      await request.post(`${MOCK_API_BASE}/__test/not-found/reset`, { data: { delayMs: 0 } });
    }
  });
});
