import AxeBuilder from "@axe-core/playwright";
import { test, expect } from "@playwright/test";

test.describe("P5-07 Verified buyer reviews & JSON-LD parity", () => {
  test("PDP renders server-side approved reviews, verified badge, the original photo, and matching JSON-LD aggregateRating", async ({
    page
  }) => {
    await page.goto("/san-pham/am-van-lo-chu-ne");

    const section = page.getByTestId("pdp-reviews-section");
    await expect(section).toBeVisible();
    await expect(page.getByTestId("pdp-reviews-summary")).toContainText("5.0/5");
    await expect(page.getByTestId("pdp-reviews-summary")).toContainText("(1 đánh giá)");

    const reviewItem = page.getByTestId("pdp-review-item").first();
    await expect(reviewItem).toContainText("Anh T.");
    await expect(reviewItem).toContainText("Đã mua hàng");
    await expect(reviewItem).toContainText("Ấm tử sa đất chu nê hoàn thiện rất tinh xảo");

    const reviewImg = reviewItem.locator("img").first();
    await expect(reviewImg).toBeVisible();
    // A photo erased on request must not survive as a resized copy (NFR-12).
    expect(await reviewImg.getAttribute("src")).toBe(await reviewItem.locator("a").first().getAttribute("href"));
    expect(await reviewItem.innerHTML()).not.toContain("/_next/image");

    const productJsonLdRaw = await page.locator("script#jsonld-product").textContent();
    expect(productJsonLdRaw).toBeTruthy();
    const jsonLd = JSON.parse(productJsonLdRaw!);
    expect(jsonLd.aggregateRating).toEqual({
      "@type": "AggregateRating",
      ratingValue: "5",
      reviewCount: "1",
      bestRating: "5",
      worstRating: "1"
    });
    expect(jsonLd.review).toHaveLength(1);
    expect(jsonLd.review[0].author.name).toBe("Anh T.");
  });

  test("PDP with 0 approved reviews omits JSON-LD aggregateRating and review", async ({ page }) => {
    await page.goto("/san-pham/am-doc-ban-chu-ban");
    await expect(page.getByTestId("pdp-reviews-empty")).toBeVisible();
    const productJsonLdRaw = await page.locator("script#jsonld-product").textContent();
    expect(productJsonLdRaw).toBeTruthy();
    const jsonLd = JSON.parse(productJsonLdRaw!);
    expect(jsonLd.aggregateRating).toBeUndefined();
    expect(jsonLd.review).toBeUndefined();
  });

  test("review link that cannot be checked offers a retry instead of saying it expired", async ({ page, request }) => {
    const outages = ["OutageReviewTok-1"];
    const control = (data: object) => request.post("http://127.0.0.1:3199/__test/seo-control", { data });
    try {
      await control({ startOutages: outages });
      for (const width of [390, 1280]) {
        await page.setViewportSize({ width, height: 844 });
        await page.goto("/danh-gia/OutageReviewTok-1");
        await expect(page.getByTestId("review-check-failed")).toBeVisible();
        await expect(page.getByTestId("review-token-error")).toHaveCount(0);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        expect(overflow).toBeLessThanOrEqual(0);
        const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
        expect(axe.violations).toEqual([]);
      }
      await control({ endOutages: outages });
      const retry = page.getByRole("link", { name: "Thử lại" });
      await retry.focus();
      await page.keyboard.press("Enter");
      await expect(page.getByTestId("review-star-4")).toBeVisible();
    } finally {
      await control({ endOutages: outages });
    }
  });

  test("Review form /danh-gia/[token] preserves case-sensitive token, sets noindex, blocks invalid tokens, and submits cleanly", async ({
    page
  }) => {
    await page.goto("/danh-gia/ValidReviewTok-CaseSensitive-1");
    expect(page.url()).toContain("/danh-gia/ValidReviewTok-CaseSensitive-1");

    const robotsMeta = await page.locator('meta[name="robots"]').getAttribute("content");
    expect(robotsMeta).toContain("noindex");
    expect(robotsMeta).toContain("nofollow");

    await page.getByTestId("review-star-4").click();
    await page
      .locator("#review-content")
      .fill("Ấm tử sa giữ nhiệt lâu, cầm đầm tay và dòng nước rót đều mượt khi pha trà.");
    await page.getByTestId("review-submit-btn").click();
    await expect(page.getByTestId("review-submit-success")).toBeVisible();

    await page.goto("/danh-gia/InvalidTokenExpired");
    await expect(page.getByTestId("review-token-error")).toBeVisible();
  });

  test("a customer photo reaches the R2 address despite the page's content policy", async ({ page }) => {
    // The same address as MEDIA_UPLOAD_ORIGIN in playwright.config.ts; no request leaves this machine.
    const r2 = `https://${"0a".repeat(16)}.r2.cloudflarestorage.com`;
    const uploaded: string[] = [];
    await page.route(`${r2}/**`, async (route) => {
      uploaded.push(route.request().method());
      await route.fulfill({
        status: 200,
        headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "PUT", "Access-Control-Allow-Headers": "*" }
      });
    });
    await page.route("**/api/v1/store/reviews/upload-intents", async (route) => {
      const intent = await (await route.fetch()).json();
      await route.fulfill({ json: { ...intent, putUrl: `${r2}/private/staging/photo` } });
    });

    await page.goto("/danh-gia/ValidReviewTok-CaseSensitive-1");
    await page
      .locator('input[type="file"]')
      .setInputFiles({ name: "am.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgo=", "base64") });
    await expect(page.locator("main img[src*='teapot-3']")).toBeVisible();
    expect(uploaded).toContain("PUT");
  });
});
