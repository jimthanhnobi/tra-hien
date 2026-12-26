import { expect, test } from "@playwright/test";

test.describe("Storefront catalog, PDP, content, and internal endpoints", () => {
  test("home page renders collections, newest products, taxonomy highlights, and cookie settings slot", async ({
    page
  }) => {
    await page.goto("/");
    await expect(page.locator("h1")).toContainText("Trà Tâm Giao");
    const logoLink = page.getByTestId("site-header-top-band").getByRole("link", { name: "Trang chủ Trà Tâm Giao" });
    await expect(logoLink).toContainText("TÂM GIAO");
    await expect(logoLink.locator("img").first()).toHaveAttribute("src", /logo-tam-giao-mark/);
    await expect(page.getByRole("link", { name: "Quà tặng cao cấp" }).first()).toBeVisible();
    await expect(page.getByRole("link", { name: "Ấm Văn Lộ Chu Nê" }).first()).toBeVisible();
    await expect(page.getByTestId("footer-cookie-settings")).toContainText("Cài đặt cookie");
  });

  test("category page renders filters, hides redundant category facet, and shows BR-SEO-42 topic links", async ({
    page
  }) => {
    await page.goto("/danh-muc/am-tu-sa");
    await expect(page.locator("h1")).toHaveText("Ấm tử sa");
    await expect(page.getByTestId("related-landing-links")).toContainText(
      "Ấm tử sa chu nê nguyên khoáng"
    );
    await expect(page.getByTestId("related-articles")).toContainText(
      "Cách khai ấm tử sa đúng chuẩn cho người mới"
    );
    await expect(page.getByTestId("facet-category-am-tu-sa")).toHaveCount(0);

    await page.getByTestId("filter-in-stock").click();
    await expect(page).toHaveURL(/con-hang=1/);
    await expect(page.getByTestId("catalog-product-grid")).not.toContainText(
      "Ấm Tây Thi Độc Bản Chu Bân"
    );
  });

  for (const [path, alt] of [
    ["/danh-muc/am-tu-sa", "Ấm tử sa Chu Nê trên bàn trà"],
    ["/bo-suu-tap/qua-tang-cao-cap", "Hộp quà ấm tử sa"]
  ] as const) {
    test(`${path} shows its picture beside the title on phone and desktop`, async ({ page }) => {
      await page.goto(path);
      const cover = page.getByRole("img", { name: alt });
      for (const [width, side] of [[390, 104], [1280, 270]] as const) {
        await page.setViewportSize({ width, height: 800 });
        await expect.poll(async () => Math.round((await cover.boundingBox())?.width ?? 0)).toBeGreaterThan(side - 4);
        const box = (await cover.boundingBox())!;
        const title = (await page.locator("h1").boundingBox())!;
        expect(Math.abs(box.width - box.height)).toBeLessThanOrEqual(1);
        expect(box.x).toBeGreaterThan(title.x);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      }
    });
  }

  test("shop page replaces the keyword-less search page", async ({ page }) => {
    await page.goto("/cua-hang");
    await expect(page.locator("h1")).toHaveText("Cửa hàng");
    const robots = page.locator('meta[name="robots"]');
    const canonical = page.locator('link[rel="canonical"]');
    await expect(robots).toHaveAttribute("content", /^index, follow/);
    await expect(canonical).toHaveAttribute("href", /\/cua-hang$/);
    await expect(page.getByTestId("desktop-filter-sidebar")).not.toContainText("capacity_ml");

    await page.goto("/tim-kiem?chat-lieu=chu-ne");
    await expect(page).toHaveURL(/\/cua-hang\?chat-lieu=chu-ne$/);
    await expect(robots).toHaveAttribute("content", "noindex, follow");
    await expect(canonical).toHaveCount(0);

    await page.goto("/san-pham?chat-lieu=chu-ne");
    await expect(page).toHaveURL(/\/cua-hang\?chat-lieu=chu-ne$/);

    const res = await page.goto("/cua-hang?trang=99");
    expect(res?.status()).toBe(404);
  });

  test("waiting effects stand still for visitors who asked for less motion", async ({ page }) => {
    const animations = () =>
      page.evaluate(() => {
        const main = document.querySelector("main")!;
        const mark = document.createElement("div");
        mark.dataset.navLoading = "grid";
        mark.className = "store-nav-bar";
        mark.append(document.createElement("span"));
        main.before(mark);
        const skeleton = document.createElement("div");
        skeleton.className = "store-skeleton";
        main.append(skeleton);
        document.documentElement.dataset.imageWait = "on";
        const image = main.querySelector("img")!;
        image.removeAttribute("data-loaded");
        const grid = main.querySelector('[data-testid="catalog-product-grid"]')!;
        const names = [skeleton, mark.firstElementChild!, grid, image].map((el) => getComputedStyle(el).animationName);
        mark.remove();
        skeleton.remove();
        return names;
      });
    await page.goto("/cua-hang");
    expect(await animations()).toEqual(["store-wait-pulse", "store-nav-slide", "store-wait-pulse", "store-image-wait"]);
    await page.emulateMedia({ reducedMotion: "reduce" });
    expect(await animations()).toEqual(["none", "none", "none", "none"]);
  });

  test("shop page supports category/collection facets and numeric attr range with type disambiguation", async ({
    page
  }) => {
    await page.goto("/cua-hang");
    await expect(page.getByRole("heading", { name: "Danh mục", exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Bộ sưu tập", exact: true })).toBeVisible();

    await page.getByTestId("facet-category-chen-tra").click();
    await expect(page).toHaveURL(/danh-muc=chen-tra/);
    await expect(page.getByTestId("catalog-product-grid")).toContainText("Chén Khải Tử Nê 120ml");
    await expect(page.getByTestId("catalog-product-grid")).not.toContainText("Ấm Văn Lộ Chu Nê");

    await page.goto("/cua-hang");
    await page.getByTestId("facet-attr.capacity_ml-am_tu_sa-180").click();
    await expect(page).toHaveURL(/loai=am_tu_sa/);
    await expect(page).toHaveURL(/attr\.capacity_ml=180-180/);
    await expect(page.getByTestId("catalog-product-grid")).toContainText("Ấm Văn Lộ Chu Nê");
    await expect(page.getByTestId("catalog-product-grid")).not.toContainText("Chén Khải Tử Nê 120ml");
  });

  test("PDP switches variants, updates URL and price, and adds additively to cart across repeat clicks", async ({
    page
  }) => {
    await page.goto("/san-pham/am-van-lo-chu-ne");
    await expect(page.locator("h1")).toHaveText("Ấm Văn Lộ Chu Nê");
    await expect(page.getByTestId("pdp-material-summary")).toContainText("Về chất liệu Chu Nê");
    await expect(page.getByTestId("pdp-artisan-summary")).toContainText("Về nghệ nhân Chu Bân");
    await expect(page.getByTestId("related-articles")).toContainText(
      "Cách khai ấm tử sa đúng chuẩn cho người mới"
    );
    // BR-SEO-51: the related block shows full cards of other products, never the product itself.
    const related = page.getByTestId("pdp-related-works");
    await expect(related.locator("article")).toHaveCount(1);
    await expect(related).toContainText("Chén Khải Tử Nê 120ml");
    await expect(related).toContainText("950.000");
    await expect(related.locator("img").first()).toBeAttached();
    await expect(related.locator('a[href="/san-pham/am-van-lo-chu-ne"]')).toHaveCount(0);
    await expect(page.getByTestId("pdp-selected-sku")).toContainText("ATS-CN-0001-180ML");
    await expect(page.getByTestId("pdp-effective-price")).toContainText("3.500.000");

    await page.getByTestId("variant-option-ATS-CN-0001-245ML").click();
    await expect(page).toHaveURL(/bien-the=ATS-CN-0001-245ML/);
    await expect(page.getByTestId("pdp-effective-price")).toContainText("4.200.000");

    // Add 2 items first
    await page.getByRole("button", { name: "Tăng số lượng" }).click();
    await expect(page.getByTestId("pdp-qty")).toHaveText("2");
    await page.getByTestId("pdp-add-to-cart").click();
    await expect(page.getByTestId("pdp-cart-feedback")).toContainText("Đã thêm");
    await expect(page.getByTestId("header-cart-badge")).toHaveText("2");

    // Reload PDP (qty resets to 1) and add 1 more -> must accumulate to 3, NOT overwrite down to 1!
    await page.goto("/san-pham/am-van-lo-chu-ne?bien-the=ATS-CN-0001-245ML");
    await expect(page.getByTestId("pdp-qty")).toHaveText("1");
    await page.getByTestId("pdp-add-to-cart").click();
    await expect(page.getByTestId("header-cart-badge")).toHaveText("3");
  });

  test("upstream 503 outage renders error boundary instead of false HTTP 404", async ({ page }) => {
    const res = await page.goto("/san-pham/upstream-503-test");
    expect(res?.status()).not.toBe(404);
    await expect(page.locator("h1")).toContainText("Không thể tải nội dung lúc này");
  });

  test("sold unique PDP displays Sold label and similar in-stock works block", async ({ page }) => {
    await page.goto("/san-pham/am-doc-ban-chu-ban");
    await expect(page.getByTestId("pdp-availability")).toHaveText("Đã bán");
    await expect(page.getByTestId("pdp-sold-unique-notice")).toBeVisible();
    await expect(page.getByTestId("sold-similar-works")).toContainText("Ấm Văn Lộ Chu Nê");
  });

  test("search, collection, material, artisan, landing, article, author, policy, and 404 routes work", async ({
    page
  }) => {
    await page.goto("/tim-kiem?q=chu+ban");
    await expect(page.locator("h1")).toContainText("chu ban");
    await expect(page.getByTestId("catalog-product-grid")).toContainText("Ấm Văn Lộ Chu Nê");

    await page.goto("/bo-suu-tap/qua-tang-cao-cap");
    await expect(page.locator("h1")).toHaveText("Quà tặng cao cấp");

    await page.goto("/chat-lieu");
    await expect(page.locator("h1")).toContainText("Chất liệu");
    await page.goto("/chat-lieu/chu-ne");
    await expect(page.locator("h1")).toHaveText("Chu Nê");
    await expect(page.getByTestId("related-articles")).toContainText(
      "Cách khai ấm tử sa đúng chuẩn cho người mới"
    );

    await page.goto("/nghe-nhan");
    await expect(page.locator("h1")).toContainText("Nghệ nhân");
    await page.goto("/nghe-nhan/chu-ban");
    await expect(page.locator("h1")).toHaveText("Chu Bân");
    await expect(page.getByTestId("related-articles")).toContainText(
      "Cách khai ấm tử sa đúng chuẩn cho người mới"
    );

    await page.goto("/chu-de/am-tu-sa-chu-ne");
    await expect(page.locator("h1")).toHaveText("Ấm tử sa chu nê nguyên khoáng");

    await page.goto("/kien-thuc");
    await expect(page.locator("h1")).toContainText("Kiến thức");
    await page.goto("/kien-thuc/cach-khai-am-tu-sa");
    await expect(page.locator("h1")).toContainText("Cách khai ấm tử sa");

    await page.goto("/tac-gia/minh-tra");
    await expect(page.locator("h1")).toHaveText("Minh Trà");

    await page.goto("/trang/chinh-sach-doi-tra");
    await expect(page.locator("h1")).toContainText("Chính sách đổi trả");

    await page.goto("/trang/cau-hoi-thuong-gap");
    await expect(page.locator("h1")).toHaveText("Câu hỏi thường gặp");
    const answer = page.getByText("Đơn từ 1.000.000 đồng: miễn phí.");
    await expect(answer).toBeHidden();
    await page.getByRole("heading", { name: "Phí giao hàng bao nhiêu?" }).click();
    await expect(answer).toBeVisible();

    const notFoundRes = await page.goto("/san-pham/khong-ton-tai-404");
    expect(notFoundRes?.status()).toBe(404);
    await expect(page.locator("h1")).toContainText("Không tìm thấy");
  });

  test("internal /api/revalidate enforces secret and tag validation, and /api/v1 proxy blocks admin paths", async ({
    request
  }) => {
    const badSecret = await request.post("/api/revalidate", {
      headers: { "X-Revalidate-Secret": "wrong-secret" },
      data: { tags: ["catalog"] }
    });
    expect(badSecret.status()).toBe(401);

    const badBody = await request.post("/api/revalidate", {
      headers: { "X-Revalidate-Secret": "test-revalidate-secret-p308" },
      data: { tags: [] }
    });
    expect(badBody.status()).toBe(400);

    const ok = await request.post("/api/revalidate", {
      headers: { "X-Revalidate-Secret": "test-revalidate-secret-p308" },
      data: { tags: ["catalog", "product:am-van-lo-chu-ne", "catalog"] }
    });
    expect(ok.status()).toBe(200);
    const json = await ok.json();
    expect(json.revalidated).toBe(2);

    const blockedAdmin = await request.get("/api/v1/admin/orders");
    expect(blockedAdmin.status()).toBe(404);
  });
});
