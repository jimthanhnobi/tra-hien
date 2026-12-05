import { expect, test } from "@playwright/test";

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
    await page.fill("#shipping-address", "88 Phố Huế");
    await page.fill("#customer-note", "SIMULATE_PRICE_CHANGE");
    await page.check("#checkout-accept-terms");

    // Verify marketingConsent defaults unchecked (BR-CRM-09)
    await expect(page.locator("#checkout-marketing-consent")).not.toBeChecked();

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
    await page.getByRole("button", { name: "Lưu địa chỉ" }).click();
    await expect(page.locator("main")).toContainText("45 Phan Đình Phùng");

    await page.getByTestId("account-tab-orders").click();
    await expect(page.getByTestId("account-orders-list")).toBeVisible();
  });
});
