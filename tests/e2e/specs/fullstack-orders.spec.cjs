const { test, expect } = require("@playwright/test");
const {
  runtime,
  execPsql,
  waitForEmail,
  loginAdminOverHttps,
  openAdminOrderByCode,
  adminOrderHeader,
  placeStoreOrder
} = require("../lib/spec-helpers.cjs");

test.describe.serial("P3-11 Full-Stack E2E (COD, QR -> auto-confirm, QR expiry)", () => {
  /** @type {import('@playwright/test').BrowserContext} */
  let adminContext;
  /** @type {import('@playwright/test').Page} */
  let adminPage;

  test.beforeAll(async ({ browser }) => {
    adminContext = await browser.newContext();
    adminPage = await adminContext.newPage();
    await loginAdminOverHttps(adminPage);
  });

  test.afterAll(async () => {
    if (adminContext) {
      await adminContext.close();
    }
  });

  test("Flow 1: Customer places COD order -> confirmation email captured -> visible in Admin as pending COD", async ({
    browser
  }) => {
    const shopContext = await browser.newContext();
    const page = await shopContext.newPage();
    const buyerEmail = "cod-buyer@teapremium.local";
    try {
      const orderCode = await placeStoreOrder(page, {
        productSlug: runtime.products.cod.slug,
        contactName: "Nguyễn Văn COD",
        contactPhone: "0901234561",
        contactEmail: buyerEmail,
        addressLine: "12 Lê Lợi, Quận 1",
        paymentMethod: "cod"
      });

      // COD order should NOT render a VietQR card.
      await expect(page.getByTestId("vietqr-image")).toHaveCount(0);

      // Fake SMTP must receive the customer order-placed email containing the order code.
      const email = await waitForEmail(
        buyerEmail,
        (m) =>
          (m.subject.includes(orderCode) || m.textBody.includes(orderCode) || m.htmlBody.includes(orderCode)),
        `COD order confirmation for ${orderCode}`
      );
      expect(email.rcptTo).toContain(buyerEmail);
      expect(`${email.subject}\n${email.textBody}`).toContain(orderCode);

      // Admin verifies the COD order over HTTPS + TOTP session.
      await openAdminOrderByCode(adminPage, orderCode);
      const orderHeader = adminOrderHeader(adminPage, orderCode);
      await expect(orderHeader).toContainText("Chờ xác nhận");
      await expect(orderHeader).toContainText("Chưa thanh toán");
      await expect(adminPage.locator("#order-payments")).toContainText("Thu hộ COD");
    } finally {
      await shopContext.close();
    }
  });

  test("Flow 2 (AC-P3-03): Customer places VietQR order -> Admin records full payment -> auto-confirmed + email + customer lookup", async ({
    browser
  }) => {
    const shopContext = await browser.newContext();
    const page = await shopContext.newPage();
    const buyerEmail = "qr-buyer@teapremium.local";
    const buyerPhone = "0901234562";
    try {
      const orderCode = await placeStoreOrder(page, {
        productSlug: runtime.products.qr.slug,
        contactName: "Trần Thị VietQR",
        contactPhone: buyerPhone,
        contactEmail: buyerEmail,
        addressLine: "45 Đồng Khởi, Quận 1",
        paymentMethod: "bank_transfer"
      });

      // Confirmation page must render local VietQR PNG data URL & exact transfer content.
      const qrImg = page.getByTestId("vietqr-image");
      await expect(qrImg).toBeVisible();
      const qrSrc = await qrImg.getAttribute("src");
      expect(qrSrc).toMatch(/^data:image\/png;base64,/);
      await expect(page.getByTestId("vietqr-transfer-content")).toHaveText(orderCode);

      const placedEmail = await waitForEmail(
        buyerEmail,
        (m) =>
          (m.subject.includes(orderCode) || m.textBody.includes(orderCode) || m.htmlBody.includes(orderCode)),
        `QR order placed email for ${orderCode}`
      );

      // Admin records full bank_transfer payment -> order auto-transitions to confirmed + paid.
      await openAdminOrderByCode(adminPage, orderCode);
      const orderHeader = adminOrderHeader(adminPage, orderCode);
      const paymentSection = adminPage.locator("#order-payments");
      await expect(paymentSection).toContainText("Chuyển khoản");
      await paymentSection.getByRole("button", { name: "Ghi nhận thanh toán" }).click();
      const paymentModal = adminPage.getByRole("dialog", { name: "Ghi nhận thanh toán" });
      await expect(paymentModal).toBeVisible();
      const methodTrigger = paymentModal.getByRole("combobox", { name: "Cách giao dịch" });
      await methodTrigger.click();
      const methodListboxId = await methodTrigger.getAttribute("aria-controls");
      const methodListbox = methodListboxId
        ? adminPage.locator(`[id="${methodListboxId}"]`)
        : adminPage.locator('[data-ui-select-content="true"] [role="listbox"]').last();
      await methodListbox.locator('[role="option"][data-value="bank_transfer"]').click();
      await expect(methodTrigger).toHaveAttribute("aria-expanded", "false");
      await paymentModal.locator('input[name="bankReference"]').fill(`VCB-E2E-${orderCode}`);
      await paymentModal.getByRole("button", { name: "Ghi nhận khoản thu" }).click();

      await expect(paymentModal).toBeHidden({ timeout: 15_000 });
      await expect(adminPage.getByText("Đã ghi nhận khoản thu.")).toBeVisible({ timeout: 15_000 });
      await expect(orderHeader).toContainText("Đã xác nhận", { timeout: 15_000 });
      await expect(orderHeader).toContainText("Đã thanh toán", { timeout: 15_000 });

      // Fake SMTP must receive a second distinct email for payment received / auto-confirmation.
      const paymentEmail = await waitForEmail(
        buyerEmail,
        (m) =>
          m.id !== placedEmail.id &&
          m.subject !== placedEmail.subject &&
          (m.subject.includes(orderCode) || m.textBody.includes(orderCode) || m.htmlBody.includes(orderCode)),
        `payment-received auto-confirm email for ${orderCode}`
      );
      expect(paymentEmail.rcptTo).toContain(buyerEmail);
      expect(paymentEmail.subject).not.toBe(placedEmail.subject);

      // Customer checks /tra-cuu-don with orderCode + phone and sees confirmed & paid.
      await page.goto(`${runtime.shopOrigin}/tra-cuu-don`, { waitUntil: "networkidle" });
      await page.locator("#lookup-code").fill(orderCode);
      await page.locator("#lookup-phone").fill(buyerPhone);
      await page.getByTestId("lookup-submit-btn").click();
      await expect(page.getByTestId("lookup-order-result")).toBeVisible();
      await expect(page.getByTestId("lookup-status-label")).toContainText("Đã xác nhận");
      await expect(page.getByTestId("lookup-order-result")).toContainText("Đã thanh toán");
    } finally {
      await shopContext.close();
    }
  });

  test("Flow 3 (AC-P3-02): Overdue unpaid VietQR order auto-cancels -> releases stock -> product back in stock -> cancellation email sent", async ({
    browser
  }) => {
    const shopContext = await browser.newContext();
    const page = await shopContext.newPage();
    const buyerEmail = "expire-buyer@teapremium.local";
    const expireProduct = runtime.products.expire;
    try {
      const orderCode = await placeStoreOrder(page, {
        productSlug: expireProduct.slug,
        contactName: "Lê Văn Quá Hạn",
        contactPhone: "0901234563",
        contactEmail: buyerEmail,
        addressLine: "88 Hai Bà Trưng, Quận 1",
        paymentMethod: "bank_transfer"
      });

      await expect(page.getByTestId("vietqr-image")).toBeVisible();

      const placedEmail = await waitForEmail(
        buyerEmail,
        (m) =>
          (m.subject.includes(orderCode) || m.textBody.includes(orderCode) || m.htmlBody.includes(orderCode)),
        `initial order email for ${orderCode}`
      );

      // Verify stock reservation is active and available stock is 0 (on_hand=1, reserved=1).
      const stockBeforeExpiry = execPsql(
        `SELECT on_hand || ':' || reserved FROM inventory.stock_levels WHERE variant_id = :'variant_id'::uuid;`,
        { variant_id: expireProduct.variantId }
      );
      expect(stockBeforeExpiry).toBe("1:1");

      // Wait for Storefront revalidateTag outbox delivery so product page reflects out_of_stock.
      await expect
        .poll(
          async () => {
            await page.goto(`${runtime.shopOrigin}/san-pham/${expireProduct.slug}`, { waitUntil: "networkidle" });
            return (await page.getByTestId("pdp-availability").textContent())?.trim() || "";
          },
          { timeout: 15_000, intervals: [500, 1000] }
        )
        .toContain("Hết hàng");
      await expect(page.getByTestId("pdp-add-to-cart")).toHaveCount(0);

      // Backdate payment_due_at directly on ephemeral PG17 (NO HTTP fake-clock endpoint).
      const updatedCount = execPsql(
        `WITH u AS (
           UPDATE sales.orders
           SET payment_due_at = now() - interval '5 minutes'
           WHERE code = :'order_code'
           RETURNING 1
         ) SELECT count(*) FROM u;`,
        { order_code: orderCode }
      );
      expect(updatedCount).toBe("1");

      // Wait for real ExpireUnpaidOrdersJob (poll interval 2s in CI) to cancel the overdue order.
      await expect
        .poll(
          () =>
            execPsql(
              `SELECT status || ':' || coalesce(status_reason, '') FROM sales.orders WHERE code = :'order_code';`,
              { order_code: orderCode }
            ),
          { timeout: 20_000, intervals: [500, 1000] }
        )
        .toBe("cancelled:payment_expired");

      // Verify reservation released & stock_levels.reserved back to 0.
      const resState = execPsql(
        `SELECT r.status || ':' || coalesce(r.close_reason, '')
         FROM inventory.reservations r
         JOIN sales.order_lines ol ON ol.id = r.order_line_id
         JOIN sales.orders o ON o.id = ol.order_id
         WHERE o.code = :'order_code';`,
        { order_code: orderCode }
      );
      expect(resState).toBe("released:payment_expired");

      const stockAfterExpiry = execPsql(
        `SELECT on_hand || ':' || reserved FROM inventory.stock_levels WHERE variant_id = :'variant_id'::uuid;`,
        { variant_id: expireProduct.variantId }
      );
      expect(stockAfterExpiry).toBe("1:0");

      // Verify cancellation is visible in Admin UI with payment_expired reason.
      await openAdminOrderByCode(adminPage, orderCode);
      await expect(adminOrderHeader(adminPage, orderCode)).toContainText("Đã hủy");
      await expect(adminPage.locator("#order-history")).toContainText("payment_expired");

      // Verify cancellation email delivered to customer via fake SMTP.
      const cancelEmail = await waitForEmail(
        buyerEmail,
        (m) =>
          m.id !== placedEmail.id &&
          m.subject !== placedEmail.subject &&
          (m.subject.includes(orderCode) || m.textBody.includes(orderCode) || m.htmlBody.includes(orderCode)),
        `cancellation email for expired order ${orderCode}`
      );
      expect(cancelEmail.rcptTo).toContain(buyerEmail);
      expect(cancelEmail.subject).not.toBe(placedEmail.subject);

      // Verify Storefront product returns to in_stock and can be added to cart again!
      await expect
        .poll(
          async () => {
            await page.goto(`${runtime.shopOrigin}/san-pham/${expireProduct.slug}`, { waitUntil: "networkidle" });
            return (await page.getByTestId("pdp-availability").textContent())?.trim() || "";
          },
          { timeout: 15_000, intervals: [500, 1000] }
        )
        .toContain("Còn hàng");

      await page.getByTestId("pdp-add-to-cart").click();
      await expect(page.getByTestId("pdp-cart-feedback")).toContainText("Đã thêm");
    } finally {
      await shopContext.close();
    }
  });
});
