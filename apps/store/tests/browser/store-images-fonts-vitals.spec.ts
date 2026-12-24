import { expect, test } from "@playwright/test";

const MOCK_API_BASE = "http://127.0.0.1:3199";
const EXTERNAL_FONT_PATTERN = /fonts\.googleapis\.com|fonts\.gstatic\.com/i;
const GOOGLE_ANALYTICS_PATTERN = /googletagmanager\.com|google-analytics\.com|analytics\.google\.com/i;

test.describe("P3-16 Next Image Optimization, Self-Hosted Fonts, and Real Web Vitals", () => {
  test("BR-SEO-84 & BR-SEO-87: /_next/image returns HTTP 200 WebP/AVIF across Home, Category, PDP, Article with 0 external font requests and 0 CSP violations", async ({
    page
  }) => {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Network.enable");
    await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });

    const nextImageResponses: Array<{ url: string; status: number; contentType: string }> = [];
    const verifiedImageUrls = new Set<string>();
    const externalFontRequests: string[] = [];
    const localWoff2Responses: Array<{ url: string; status: number }> = [];

    page.on("response", (res) => {
      const url = res.url();
      if (url.includes("/_next/image")) {
        nextImageResponses.push({
          url,
          status: res.status(),
          contentType: res.headers()["content-type"] ?? ""
        });
      }
      if (url.includes(".woff2") && url.startsWith("http://127.0.0.1:3102/")) {
        localWoff2Responses.push({ url, status: res.status() });
      }
    });

    page.on("request", (req) => {
      if (EXTERNAL_FONT_PATTERN.test(req.url())) {
        externalFontRequests.push(req.url());
      }
    });

    await page.addInitScript(() => {
      const violations: Array<{ directive: string; blockedURI: string }> = [];
      (window as unknown as { __cspViolations?: typeof violations }).__cspViolations = violations;
      window.addEventListener("securitypolicyviolation", (event) => {
        violations.push({
          directive: event.violatedDirective,
          blockedURI: event.blockedURI
        });
      });
    });

    const pagesToCheck = [
      "/",
      "/danh-muc/am-tu-sa",
      "/san-pham/am-van-lo-chu-ne",
      "/kien-thuc/cach-khai-am-tu-sa"
    ];

    for (const targetPath of pagesToCheck) {
      const beforeCount = nextImageResponses.length;
      const res = await page.goto(targetPath, { waitUntil: "networkidle" });
      expect(res?.status()).toBe(200);
      expect(res?.headers()["content-security-policy"] ?? "").toContain("font-src 'self'");

      // Scroll slightly to ensure all above-the-fold and visible images settle
      await page.evaluate(() => window.scrollBy(0, 300));
      await page.waitForTimeout(200);

      const pageImages = nextImageResponses.slice(beforeCount);
      expect(
        pageImages.length,
        `Expected at least one /_next/image request on ${targetPath}`
      ).toBeGreaterThan(0);

      for (const img of pageImages) {
        if (img.status === 304) {
          expect(
            verifiedImageUrls.has(img.url),
            `Unexpected unverified 304 on ${targetPath}: ${img.url}`
          ).toBe(true);
          continue;
        }
        expect(img.status, `Image failed on ${targetPath}: ${img.url}`).toBe(200);
        expect(img.contentType, `Expected WebP/AVIF on ${targetPath}: ${img.url}`).toMatch(
          /^image\/(webp|avif)/i
        );
        verifiedImageUrls.add(img.url);
      }

      // Every rendered <img> must have naturalWidth > 0 and explicit width/height attributes
      const imgAudit = await page.evaluate(() =>
        Array.from(document.querySelectorAll("img")).map((el) => ({
          src: el.getAttribute("src") ?? "",
          reviewPhoto: el.closest('[data-testid="pdp-review-item"]') !== null,
          complete: el.complete,
          naturalWidth: el.naturalWidth,
          hasWidth: el.hasAttribute("width"),
          hasHeight: el.hasAttribute("height")
        }))
      );
      expect(imgAudit.length).toBeGreaterThan(0);
      for (const item of imgAudit) {
        // GAP-REVIEW-PHOTO-01: customer photos can be erased on request, so only they skip the resized copies.
        expect(item.src.includes("/_next/image"), item.src).toBe(!item.reviewPhoto);
        expect(item.hasWidth).toBe(true);
        expect(item.hasHeight).toBe(true);
        expect(item.complete && item.naturalWidth > 0, `Broken img on ${targetPath}: ${item.src}`).toBe(
          true
        );
      }
    }

    // Self-hosted fonts served from 'self', 0 requests to Google Fonts, 0 CSP violations
    expect(externalFontRequests).toEqual([]);
    expect(localWoff2Responses.length).toBeGreaterThan(0);
    for (const fontRes of localWoff2Responses) {
      expect(fontRes.status).toBe(200);
    }

    const cspViolations = await page.evaluate(
      () => (window as unknown as { __cspViolations?: unknown[] }).__cspViolations ?? []
    );
    expect(cspViolations).toEqual([]);
  });

  test("BR-SEO-88: WebVitalsReporter posts real metrics with credentials omit and 0 PII independently of GA4 consent", async ({
    page,
    context,
    request
  }) => {
    const googleRequests: string[] = [];
    const pageVitalsRequests: Array<{
      method: string;
      contentType: string;
      cookieHeader: string | undefined;
      body: { metric?: string; value?: number; path?: string; device?: string };
      status: number;
    }> = [];

    page.on("request", (req) => {
      if (GOOGLE_ANALYTICS_PATTERN.test(req.url())) {
        googleRequests.push(req.url());
      }
    });

    page.on("response", async (res) => {
      const req = res.request();
      if (req.url().includes("/api/v1/store/vitals") && req.method() === "POST") {
        const headers = req.headers();
        let body: { metric?: string; value?: number; path?: string; device?: string } = {};
        try {
          body = JSON.parse(req.postData() ?? "{}") as typeof body;
        } catch {
          body = {};
        }
        pageVitalsRequests.push({
          method: req.method(),
          contentType: headers["content-type"] ?? "",
          cookieHeader: headers["cookie"],
          body,
          status: res.status()
        });
      }
    });

    // Explicitly deny GA4 analytics consent BEFORE visiting -> GA4 must stay at 0 requests,
    // while Web Vitals MUST still report independently (BR-SEO-88) with 0 cookies sent!
    await context.addCookies([
      {
        name: "tp_consent",
        value: encodeURIComponent(JSON.stringify({ v: 1, analytics: false })),
        url: "http://127.0.0.1:3102",
        sameSite: "Lax"
      }
    ]);

    await page.goto("/san-pham/am-van-lo-chu-ne?email=secret@example.com&phone=0912345678", {
      waitUntil: "networkidle"
    });

    // Trigger visibilitychange/page interaction to flush LCP/CLS/FCP/TTFB reporters promptly
    await page.locator("h1").click();
    await page.evaluate(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });

    await expect.poll(() => pageVitalsRequests.length).toBeGreaterThan(0);

    for (const sample of pageVitalsRequests) {
      expect(sample.status).toBe(204);
      expect(["LCP", "INP", "CLS", "TTFB", "FCP"]).toContain(sample.body.metric);
      expect(sample.body.value).toBeGreaterThanOrEqual(0);
      expect(sample.body.path).toBe("/san-pham/am-van-lo-chu-ne");
      expect(sample.body.path).not.toContain("?");
      expect(sample.body.path).not.toContain("secret@example.com");
      expect(sample.body.path).not.toContain("0912345678");
      expect(["mobile", "desktop"]).toContain(sample.body.device);
      expect(sample.contentType.toLowerCase()).toContain("application/json");
      expect(sample.cookieHeader).toBeUndefined();
    }

    // Also confirm mock upstream recorded the matching PDP sample with hadCookieHeader === false
    const upstreamVitals = (await (await request.get(`${MOCK_API_BASE}/__test/vitals`)).json()) as {
      items: Array<{ path: string; hadCookieHeader: boolean }>;
    };
    const matching = upstreamVitals.items.filter((x) => x.path === "/san-pham/am-van-lo-chu-ne");
    expect(matching.length).toBeGreaterThan(0);
    for (const item of matching) {
      expect(item.hadCookieHeader).toBe(false);
    }

    // GA4 remained completely blocked because tp_consent.analytics === false
    expect(googleRequests).toEqual([]);
  });
});
