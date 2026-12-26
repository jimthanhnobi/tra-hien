import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

test.describe("Storefront cart, checkout, VietQR, order lookup, and customer account", () => {
  test("end-to-end checkout handles 409 price_changed, stores 0-PII snapshot, and renders local VietQR", async ({
    page
  }) => {
    // 1. Add item from PDP
    await page.goto("/san-pham/am-van-lo-chu-ne");
    await page.getByTestId("pdp-add-to-cart").click();
    await expect(page.getByTestId("pdp-cart-feedback")).toBeVisible();

    // 2. Verify cart page and proceed to checkout
    await page.goto("/gio-hang");
    await expect(page.getByTestId("cart-item-ATS-CN-0001-180ML")).toBeVisible();
    await page.getByTestId("cart-proceed-checkout").click();
    await expect(page).toHaveURL(/\/thanh-toan/);

    // 3. Fill checkout form and trigger deterministic 409 price_changed
    await page.fill("#contact-name", "Trần Thị Khách");
    await page.fill("#contact-phone", "0912345678");
    await page.fill("#contact-email", "khach.bi.mat@example.com");
    // Nobody guesses where the parcel goes: both fields start empty and the order needs them.
    await expect(page.locator("#shipping-province")).toHaveValue("");
    await expect(page.locator("#shipping-ward")).toBeDisabled();
    await expect(page.getByTestId("checkout-submit-btn")).toBeDisabled();
    await expect(page.getByTestId("checkout-quote-hint")).toContainText("Chọn Tỉnh/Thành phố");
    await page.selectOption("#shipping-province", "01");
    await expect(page.getByTestId("checkout-submit-btn")).toBeEnabled();
    await expect(page.locator("#shipping-ward")).toHaveValue("");
    await page.locator("#shipping-ward").selectOption({ index: 1 });
    await page.fill("#shipping-address", "88 Phố Huế");
    await page.fill("#customer-note", "SIMULATE_PRICE_CHANGE");
    await page.check("#checkout-accept-terms");

    // Verify marketingConsent defaults unchecked (BR-CRM-09) and links to /tai-khoan?tab=privacy (P5-06 / GAP-P5-05)
    await expect(page.locator("#checkout-marketing-consent")).not.toBeChecked();
    await expect(page.getByTestId("checkout-manage-consents-link")).toHaveAttribute("href", "/tai-khoan?tab=privacy");
    // Reading the terms must not cost the customer what is already typed.
    await expect(page.getByTestId("checkout-manage-consents-link")).toHaveAttribute("target", "_blank");
    for (const name of [/Điều khoản sử dụng \(mở trang mới\)/, /Chính sách đổi trả \(mở trang mới\)/]) {
      const popup = page.waitForEvent("popup");
      await page.locator("form").getByRole("link", { name }).click();
      await (await popup).close();
    }
    await expect(page.locator("#contact-name")).toHaveValue("Trần Thị Khách");
    await expect(page.locator("#checkout-accept-terms")).toBeChecked();

    await page.getByTestId("checkout-submit-btn").click();
    await expect(page.getByTestId("price-changed-banner")).toBeVisible();
    await expect(page.getByTestId("price-changed-new-total")).toContainText("3.600.000");

    // 4. Confirm at the updated quote -> 201 Created -> Confirmation page with local VietQR
    await page.getByTestId("checkout-submit-btn").click();
    await expect(page).toHaveURL(/\/dat-hang-thanh-cong\/TH261205-/);

    const orderCode = (await page.getByTestId("confirm-order-code").textContent())?.trim() ?? "";
    expect(orderCode).toMatch(/^TH261205-\d{4}$/);

    const qrImg = page.getByTestId("vietqr-image");
    await expect(qrImg).toBeVisible();
    const qrSrc = await qrImg.getAttribute("src");
    expect(qrSrc).toMatch(/^data:image\/png;base64,/);

    // Verify sessionStorage snapshot tp_order_confirm:{orderCode} exists and contains ZERO PII
    const rawSnapshot = await page.evaluate(
      (code) => window.sessionStorage.getItem(`tp_order_confirm:${code}`),
      orderCode
    );
    expect(rawSnapshot).toBeTruthy();
    expect(rawSnapshot).not.toContain("Trần Thị Khách");
    expect(rawSnapshot).not.toContain("0912345678");
    expect(rawSnapshot).not.toContain("84912345678");
    expect(rawSnapshot).not.toContain("khach.bi.mat@example.com");
    expect(rawSnapshot).not.toContain("88 Phố Huế");
  });

  test("order lookup displays masked order details and allows cancelling a pending order", async ({
    page
  }) => {
    await page.goto("/tra-cuu-don");
    await page.fill("#lookup-code", "TH261205-0001");
    await page.fill("#lookup-phone", "0912345678");
    await page.getByTestId("lookup-submit-btn").click();

    await expect(page.getByTestId("lookup-order-result")).toBeVisible();
    await expect(page.getByTestId("lookup-status-label")).toHaveText("Chờ thanh toán");
    await expect(page.getByTestId("lookup-order-result")).toContainText("*******678");

    await page.fill("#lookup-cancel-reason", "Đổi mẫu ấm");
    await page.getByTestId("lookup-cancel-btn").click();
    await expect(page.getByTestId("confirm-dialog")).toContainText("Hủy đơn TH261205-0001?");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("confirm-dialog")).toHaveCount(0);
    await expect(page.getByTestId("lookup-status-label")).toHaveText("Chờ thanh toán");
    await expect(page.getByTestId("lookup-cancel-btn")).toBeFocused();
    await page.getByTestId("lookup-cancel-btn").click();
    await page.getByTestId("confirm-dialog-confirm").click();
    await expect(page.getByTestId("lookup-cancel-success")).toBeVisible();
    await expect(page.getByTestId("lookup-status-label")).toHaveText("Đã hủy");
  });

  test("customer account login, history-locked banner, address book, and orders tab", async ({
    page
  }) => {
    await page.goto("/tai-khoan");
    await page.getByTestId("account-goto-login").click();
    await expect(page).toHaveURL(/\/tai-khoan\/dang-nhap/);

    await page.fill("#auth-phone", "0912345678");
    await page.fill("#auth-password", "Secret1234");
    await page.getByTestId("auth-submit-btn").click();

    await expect(page).toHaveURL(/\/tai-khoan$/);
    await expect(page.getByTestId("history-locked-banner")).toBeVisible();

    await page.getByTestId("account-tab-addresses").click();
    await page.fill("#addr-label", "Nhà riêng");
    await page.fill("#addr-line", "45 Phan Đình Phùng");
    await expect(page.locator("#addr-province")).toHaveValue("");
    await page.selectOption("#addr-province", "01");
    await page.locator("#addr-ward").selectOption({ index: 1 });
    await page.getByRole("button", { name: "Lưu địa chỉ" }).click();
    await expect(page.locator("main")).toContainText("45 Phan Đình Phùng");

    await page.getByTestId("account-tab-orders").click();
    await expect(page.getByTestId("account-orders-list")).toBeVisible();

    // P5-06 / GAP-P5-05: Privacy & Marketing Consents tab (4 channels x 2 purposes = 8 toggles)
    await page.getByTestId("account-tab-privacy").click();
    await expect(page.getByTestId("account-consents-form")).toBeVisible();
    await expect(page.locator('[data-testid^="consent-"][type="checkbox"]')).toHaveCount(8);

    await page.getByTestId("consent-zalo_personal-marketing_new_products").check();
    await page.getByTestId("consent-email-marketing_promotions").check();
    await page.getByTestId("save-consents-btn").click();
    await expect(page.getByTestId("consent-status-zalo_personal-marketing_new_products")).toHaveText("Đang nhận");
    await expect(page.getByTestId("consent-status-email-marketing_promotions")).toHaveText("Đang nhận");
    await expect(page.locator("main")).toContainText("Đã lưu tùy chọn nhận tin của bạn.");

    // Direct navigation to /tai-khoan?tab=privacy persists saved consents and supports withdrawal
    await page.goto("/tai-khoan?tab=privacy");
    await expect(page.getByTestId("consent-zalo_personal-marketing_new_products")).toBeChecked();
    await page.getByTestId("consent-zalo_personal-marketing_new_products").uncheck();
    await page.getByTestId("save-consents-btn").click();
    await expect(page.getByTestId("consent-status-zalo_personal-marketing_new_products")).toHaveText("Đã rút đồng ý");
    await expect(page.locator("main")).toContainText("rút lại đồng ý");

    // BR-IAM-04: spendable codes stay hidden until staff verify the phone number.
    await page.getByTestId("account-tab-referral").click();
    await expect(page.getByTestId("phone-verification-notice")).toBeVisible();
    await expect(page.getByTestId("account-referral-code")).toHaveCount(0);
  });

  async function login(page: Page, phone: string) {
    await page.goto("/tai-khoan/dang-nhap");
    await page.fill("#auth-phone", phone);
    await page.fill("#auth-password", "Secret1234");
    await page.getByTestId("auth-submit-btn").click();
    await expect(page).toHaveURL(/\/tai-khoan$/);
  }

  for (const width of [375, 1280]) {
    test(`account on a phone that already has a customer profile hides that profile at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 812 });
      const forbidden: string[] = [];
      page.on("response", (response) => {
        if (response.status() === 403) forbidden.push(response.url());
      });
      await login(page, "0912345670");

      await expect(page.getByTestId("phone-verification-notice")).toBeVisible();
      await expect(page.locator("#profile-fullname")).toHaveCount(0);
      await page.fill("#profile-email", "moi@example.com");
      const patch = page.waitForRequest((request) => request.method() === "PATCH");
      await page.getByRole("button", { name: "Lưu thay đổi" }).click();
      expect((await patch).postDataJSON()).toEqual({ email: "moi@example.com" });
      await expect(page.getByText("Đã cập nhật thông tin hồ sơ.")).toBeVisible();

      for (const tab of ["privacy", "referral"]) {
        await page.getByTestId(`account-tab-${tab}`).click();
        await expect(page.getByTestId("phone-verification-notice")).toBeVisible();
        const results = await new AxeBuilder({ page }).include(`#account-panel-${tab}`).analyze();
        expect(results.violations).toEqual([]);
      }
      await expect(page.getByTestId("account-consents-form")).toHaveCount(0);

      // The rest of the account keeps working, nothing is requested only to be refused, and nothing overflows.
      await page.getByTestId("account-tab-addresses").click();
      await expect(page.locator("#addr-receiver")).toHaveValue("");
      expect(forbidden).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    });
  }

  test("after signing in the customer returns to a page of the shop", async ({ page }) => {
    for (const [returnUrl, destination] of [
      ["/gio-hang", /^\/gio-hang$/],
      ["https://other.example.invalid/x", /^\/tai-khoan$/],
      ["/\\other.example.invalid/x", /^\/tai-khoan$/]
    ] as const) {
      await page.context().clearCookies();
      await page.goto(`/tai-khoan/dang-nhap?returnUrl=${encodeURIComponent(returnUrl)}`);
      const origin = new URL(page.url()).origin;
      await page.fill("#auth-phone", "0912345678");
      await page.fill("#auth-password", "Secret1234");
      await page.getByTestId("auth-submit-btn").click();
      await expect(page).not.toHaveURL(/dang-nhap/);
      const url = new URL(page.url());
      expect(url.origin).toBe(origin);
      expect(url.pathname).toMatch(destination);
    }
  });

  test("verified account sees its referral code and vouchers", async ({ page }) => {
    await login(page, "0912345679");
    await expect(page.getByTestId("history-locked-banner")).toHaveCount(0);

    // P5-05: Referral tab on /tai-khoan displays code, cap stats, bound reward vouchers, and zero-PII history
    await page.getByTestId("account-tab-referral").click();
    await expect(page.getByTestId("account-referral-panel")).toBeVisible();
    await expect(page.getByTestId("account-referral-code")).toHaveText("REF234");
    await expect(page.getByTestId("account-referral-panel")).toContainText("THGT98AB");
    await expect(page.getByTestId("referral-stat-cap")).toHaveText("2 / 20");
  });

  test("Google sign-in is offered only when the shop has configured it", async ({ page, request }) => {
    const setGoogle = async (googleLoginEnabled: boolean) => {
      await request.post("http://127.0.0.1:3199/__test/seo-control", { data: { googleLoginEnabled } });
      await request.post("/api/revalidate", {
        headers: { "X-Revalidate-Secret": "test-revalidate-secret-p308" },
        data: { tags: ["settings"] }
      });
    };
    const google = page.getByRole("link", { name: "Tiếp tục với Google" });
    try {
      for (const width of [390, 1280]) {
        await page.setViewportSize({ width, height: 844 });
        await setGoogle(false);
        await page.goto("/tai-khoan/dang-nhap");
        await expect(page.getByRole("link", { name: "Quên mật khẩu?" })).toBeVisible();
        await expect(google).toHaveCount(0);
        const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
        expect(axe.violations).toEqual([]);

        await setGoogle(true);
        await page.goto("/tai-khoan/dang-nhap");
        await expect(google).toHaveAttribute("href", "/api/v1/account/auth/google/start?returnUrl=%2Ftai-khoan");
      }
    } finally {
      await setGoogle(false);
    }
  });

  test("P5-05: checkout quote applies valid referral code and shows Vietnamese error for invalid code", async ({
    page
  }) => {
    await page.goto("/san-pham/am-van-lo-chu-ne");
    await page.getByTestId("pdp-add-to-cart").click();
    await expect(page.getByTestId("pdp-cart-feedback")).toBeVisible();
    await page.goto("/thanh-toan");
    await page.fill("#checkout-referral-code", "REF234");
    await page.getByTestId("checkout-apply-referral-btn").click();
    await expect(page.locator("main")).toContainText("Vui lòng chọn Tỉnh/Thành phố trước khi áp dụng mã.");
    await page.selectOption("#shipping-province", "01");

    await page.fill("#checkout-referral-code", "REF234");
    await page.getByTestId("checkout-apply-referral-btn").click();
    await expect(page.locator("main")).toContainText("Mã giới thiệu REF234");
    await expect(page.locator("main")).toContainText("100.000");

    await page.fill("#checkout-referral-code", "BADCODE");
    await page.getByTestId("checkout-apply-referral-btn").click();
    await expect(page.locator("main")).toContainText("Mã giới thiệu không tồn tại");
  });

  test("BR-SEO-86: the QR library is fetched only when a QR is shown, and bank details survive losing it", async ({
    page
  }) => {
    // Error text that exists only inside the qrcode package.
    const marker = "The amount of data is too big to be stored in a QR Code";
    let withQrLibrary = 0;
    let blockLibrary = false;
    await page.route("**/_next/static/**/*.js*", async (route) => {
      const response = await route.fetch();
      const hasLibrary = (await response.text()).includes(marker);
      if (hasLibrary) withQrLibrary += 1;
      return hasLibrary && blockLibrary ? route.abort("connectionreset") : route.fulfill({ response });
    });

    const confirmPath = "/dat-hang-thanh-cong/TH261205-7001";
    for (const path of ["/tra-cuu-don", "/tai-khoan", confirmPath]) {
      await page.goto(path, { waitUntil: "networkidle" });
      expect(withQrLibrary, path).toBe(0);
    }

    await page.evaluate(() => {
      window.sessionStorage.setItem(
        "tp_order_confirm:TH261205-7001",
        JSON.stringify({
          orderCode: "TH261205-7001",
          status: "pending",
          totalVnd: 3500000,
          paymentMethod: "bank_transfer",
          createdAtIso: "2026-12-05T15:00:00Z",
          items: [],
          paymentInstructions: {
            bankName: "Vietcombank",
            accountNumber: "0123456789",
            accountName: "TRA HIEN",
            amountVnd: 3500000,
            transferContent: "TH261205-7001",
            vietQrPayload: "00020101021238570010A000000727TH261205-70016304ABCD",
            dueAt: "2026-12-06T15:00:00Z"
          },
          purchaseEventSent: true
        })
      );
    });
    blockLibrary = true;
    await page.reload();
    await expect(page.getByText("Không thể tạo mã QR cục bộ.")).toBeVisible();
    await expect(page.getByTestId("vietqr-transfer-content")).toHaveText("TH261205-7001");
    await expect(page.locator("main")).toContainText("0123456789");

    blockLibrary = false;
    await page.reload();
    await expect(page.getByTestId("vietqr-image")).toHaveAttribute("src", /^data:image\/png;base64,/);
    expect(withQrLibrary).toBeGreaterThan(0);
  });
});
