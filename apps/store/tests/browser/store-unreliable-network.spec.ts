import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page, type Request } from "@playwright/test";

const ORDERS = "**/api/v1/store/checkout/orders";

async function openCheckout(page: Page) {
  await page.goto("/san-pham/am-van-lo-chu-ne");
  await page.getByTestId("pdp-add-to-cart").click();
  await expect(page.getByTestId("pdp-cart-feedback")).toBeVisible();
  await page.goto("/thanh-toan");
  await page.fill("#contact-name", "Trần Thị Khách");
  await page.fill("#contact-phone", "0912345678");
  await page.selectOption("#shipping-province", "01");
  await page.locator("#shipping-ward").selectOption({ index: 1 });
  await page.fill("#shipping-address", "88 Phố Huế");
  await page.check("#checkout-accept-terms");
}

async function login(page: Page, phone = "0912345679") {
  await page.goto("/tai-khoan/dang-nhap");
  await page.fill("#auth-phone", phone);
  await page.fill("#auth-password", "Secret1234");
  await page.getByTestId("auth-submit-btn").click();
  await expect(page).toHaveURL(/\/tai-khoan$/);
}

const sentOrder = (request: Request) => ({
  key: request.headers()["idempotency-key"],
  mode: request.headers()["idempotency-mode"],
  address: request.postDataJSON().shipping.addressLine
});

test.describe("Đặt hàng và tài khoản khi mạng chập chờn", () => {
  test("mất mạng trước khi đơn tới máy chủ: khách tự xác nhận chưa có đơn rồi đặt lại được", async ({ page }) => {
    await openCheckout(page);
    const sent: ReturnType<typeof sentOrder>[] = [];
    await page.route(ORDERS, async (route) => {
      sent.push(sentOrder(route.request()));
      return sent.length === 1 ? route.abort("connectionreset") : route.continue();
    });

    await page.getByTestId("checkout-submit-btn").click();
    await expect(page.getByTestId("checkout-error-banner")).toContainText("không tạo đơn trùng");

    await page.getByTestId("checkout-submit-btn").click();
    await expect(page.getByTestId("checkout-confirm-no-order")).toBeVisible();
    expect(sent[1]).toEqual({ ...sent[0], mode: "replay-only" });
    expect((await new AxeBuilder({ page }).include('[data-testid="checkout-error-banner"]').analyze()).violations).toEqual([]);

    // Without an answer nothing more can be sent or edited.
    await expect(page.getByTestId("checkout-submit-btn")).toBeDisabled();
    await expect(page.locator("#shipping-address")).toBeDisabled();

    await page.getByTestId("checkout-confirm-no-order").click();
    await expect(page.locator("#shipping-address")).toHaveValue("88 Phố Huế");
    await page.getByTestId("checkout-submit-btn").click();
    await expect(page).toHaveURL(/\/dat-hang-thanh-cong\/TH261205-/);
    expect(sent).toHaveLength(3);
    expect(sent[2].mode).toBeUndefined();
    expect(sent[2].key).not.toBe(sent[0].key);
  });

  test("mất mạng sau khi đơn đã tạo: form khóa lại và khách nhận đúng đơn đó", async ({ page }) => {
    await openCheckout(page);
    const sent: ReturnType<typeof sentOrder>[] = [];
    let orderCode = "";
    await page.route(ORDERS, async (route) => {
      sent.push(sentOrder(route.request()));
      if (sent.length > 1) return route.continue();
      const created = await route.fetch(); // The server creates the order, the answer never arrives.
      orderCode = ((await created.json()) as { orderCode: string }).orderCode;
      return route.abort("connectionreset");
    });

    await page.getByTestId("checkout-submit-btn").click();
    await expect(page.getByTestId("checkout-error-banner")).toContainText("có thể đã được tạo");
    for (const field of ["#shipping-province", "#shipping-address", "#checkout-discount-code"]) {
      await expect(page.locator(field)).toBeDisabled();
    }
    await expect(page.getByRole("button", { name: "Cập nhật" })).toBeDisabled();
    await expect(page.getByTestId("checkout-submit-btn")).toHaveText("Kiểm tra đơn vừa gửi");
    expect((await new AxeBuilder({ page }).include("main").analyze()).violations).toEqual([]);

    await page.getByTestId("checkout-submit-btn").click();
    await expect(page).toHaveURL(new RegExp(`/dat-hang-thanh-cong/${orderCode}$`));
    await expect(page.getByTestId("confirm-order-code")).toHaveText(orderCode);
    await expect(page.locator("main")).toContainText("Ấm Văn Lộ Chu Nê");
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual({ ...sent[0], mode: "replay-only" });
  });

  for (const [name, part] of [["bị cắt giữa chừng", 0.5], ["bị rỗng", 0]] as const) {
    test(`câu trả lời tạo đơn ${name}: hỏi lại đúng đơn đó, không gửi đơn thứ hai`, async ({ page }) => {
      await openCheckout(page);
      const sent: ReturnType<typeof sentOrder>[] = [];
      let orderCode = "";
      await page.route(ORDERS, async (route) => {
        sent.push(sentOrder(route.request()));
        if (sent.length > 1) return route.continue();
        const answer = await (await route.fetch()).text();
        orderCode = (JSON.parse(answer) as { orderCode: string }).orderCode;
        return route.fulfill({ status: 201, contentType: "application/json", body: answer.slice(0, answer.length * part) });
      });

      await page.getByTestId("checkout-submit-btn").click();
      await expect(page.getByTestId("checkout-error-banner")).toContainText("không tạo đơn trùng");
      await page.getByTestId("checkout-submit-btn").click();
      await expect(page).toHaveURL(new RegExp(`/dat-hang-thanh-cong/${orderCode}$`));
      expect(sent).toEqual([sent[0], { ...sent[0], mode: "replay-only" }]);
    });
  }

  test("hết phiên khi hỏi lại đơn: khách vẫn có lối đi tiếp, không kẹt ở báo mất mạng", async ({ page }) => {
    await openCheckout(page);
    let sent = 0;
    await page.route(ORDERS, (route) => {
      sent += 1;
      if (sent === 1) return route.abort("connectionreset");
      const status = sent === 2 ? 429 : 403;
      return route.fulfill({ status, contentType: "application/problem+json", body: JSON.stringify({ status }) });
    });
    await page.getByTestId("checkout-submit-btn").click();
    await page.getByTestId("checkout-submit-btn").click();
    await expect(page.getByTestId("checkout-error-banner")).toContainText("vẫn đang chờ kiểm tra");
    await page.getByTestId("checkout-submit-btn").click();
    await expect(page.getByTestId("checkout-confirm-no-order")).toBeVisible();
  });

  test("tải lại trang khi chưa có kết quả: vẫn báo đơn có thể đã tạo và chặn đặt trùng", async ({ page }) => {
    await openCheckout(page);
    let sent = 0;
    await page.route(ORDERS, async (route) => {
      sent += 1;
      if (sent > 1) return route.continue();
      await route.fetch();
      return route.abort("connectionreset");
    });
    await page.getByTestId("checkout-submit-btn").click();
    await expect(page.getByTestId("checkout-error-banner")).toBeVisible();

    await page.reload();
    await expect(page.locator("main")).toContainText("Giỏ hàng của bạn đang trống");
    await expect(page.getByTestId("checkout-earlier-order")).toContainText("đơn có thể đã được tạo");
    expect((await new AxeBuilder({ page }).include("main").analyze()).violations).toEqual([]);

    await openCheckout(page);
    await expect(page.getByTestId("checkout-total-vnd")).toBeVisible();
    await expect(page.getByTestId("checkout-submit-btn")).toBeDisabled();
    await page.getByTestId("checkout-confirm-no-order").click();
    await expect(page.getByTestId("checkout-earlier-order")).toHaveCount(0);
    await page.getByTestId("checkout-submit-btn").click();
    await expect(page).toHaveURL(/\/dat-hang-thanh-cong\/TH261205-/);
    expect(sent).toBe(2);

    // A settled order leaves nothing to warn about.
    await page.goto("/thanh-toan");
    await expect(page.locator("main")).toContainText("Giỏ hàng của bạn đang trống");
    await expect(page.getByTestId("checkout-earlier-order")).toHaveCount(0);
  });

  test("giá đổi rồi mất mạng: không báo 'chưa có đơn'; đặt xong thì nút không bấm lại được", async ({ page }) => {
    await openCheckout(page);
    let sent = 0;
    await page.route(ORDERS, async (route) => {
      sent += 1;
      if (sent === 1) {
        // The server answers with its own total when the customer saw another one.
        return route.continue({ postData: { ...route.request().postDataJSON(), expectedTotalVnd: 1 } });
      }
      return sent === 2 ? route.abort("connectionreset") : route.continue();
    });
    await page.getByTestId("checkout-submit-btn").click();
    await expect(page.getByTestId("price-changed-banner")).toBeVisible();
    await page.getByTestId("checkout-submit-btn").click();
    await expect(page.getByTestId("checkout-error-banner")).toContainText("có thể đã được tạo");
    await expect(page.getByTestId("price-changed-banner")).toHaveCount(0);
    await page.getByTestId("checkout-submit-btn").click();
    await page.getByTestId("checkout-confirm-no-order").click();

    let openPage = () => {};
    const held = new Promise<void>((resolve) => (openPage = resolve));
    await page.route("**/dat-hang-thanh-cong/**", async (route) => {
      await held;
      await route.continue();
    });
    const answered = page.waitForResponse((r) => r.url().endsWith("/checkout/orders") && r.status() === 201);
    await page.getByTestId("checkout-submit-btn").click();
    await (await answered).finished();
    await page.waitForTimeout(300);
    await expect(page.getByTestId("checkout-submit-btn")).toBeDisabled();
    openPage();
    await expect(page).toHaveURL(/\/dat-hang-thanh-cong\/TH261205-/);
    expect(sent).toBe(4);
  });

  test("trình duyệt cũ không có crypto.randomUUID vẫn đặt được đơn", async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(Crypto.prototype, "randomUUID", { value: undefined });
    });
    await openCheckout(page);
    await page.getByTestId("checkout-submit-btn").click();
    await expect(page).toHaveURL(/\/dat-hang-thanh-cong\/TH261205-/);
  });

  test("không tải được giỏ hàng thì báo lỗi và cho tải lại, không nói giỏ trống", async ({ page }) => {
    await openCheckout(page);
    const cart = "**/api/v1/store/cart";
    for (const path of ["/thanh-toan", "/gio-hang"]) {
      await page.route(cart, (route) => route.fulfill({ status: 503, body: "" }));
      await page.goto(path);
      await expect(page.getByTestId("load-error-panel")).toBeVisible();
      await expect(page.getByText("Giỏ hàng của bạn đang trống")).toHaveCount(0);
      await page.unroute(cart);
      await page.getByTestId("load-error-panel").getByRole("button", { name: "Tải lại" }).click();
      await expect(page.getByTestId("load-error-panel")).toHaveCount(0);
      await expect(page.locator("main")).toContainText("Ấm");
    }
  });

  test("đổi tỉnh nhanh không giữ phường của tỉnh cũ; lỗi tải phường thử lại được", async ({ page }) => {
    await openCheckout(page);
    let releaseSlow = () => {};
    const slow = new Promise<void>((resolve) => (releaseSlow = resolve));
    const hanoi = "**/api/v1/store/provinces/01/wards";
    const wardsOf = (code: string) => page.waitForResponse((r) => r.url().endsWith(`/provinces/${code}/wards`));
    const hcm = wardsOf("79");
    await page.selectOption("#shipping-province", "79");
    const hcmWards = ((await (await hcm).json()) as { items: Array<{ code: string }> }).items.map((w) => w.code);

    await page.route(hanoi, async (route) => {
      await slow;
      await route.continue();
    });
    await page.selectOption("#shipping-province", "01");
    await page.selectOption("#shipping-province", "79");
    await expect(page.locator("#shipping-ward option")).toHaveCount(hcmWards.length + 1);
    await page.fill("#checkout-discount-code", "MA-MOI");
    const applied = page.waitForResponse(
      (r) => r.url().endsWith("/checkout/quote") && r.request().postDataJSON().discountCode === "MA-MOI"
    );
    await page.getByRole("button", { name: "Áp dụng" }).first().click();
    await applied;
    const quotes: Array<{ provinceCode: string }> = [];
    page.on("request", (request) => {
      if (request.url().endsWith("/checkout/quote")) quotes.push(request.postDataJSON());
    });
    const late = wardsOf("01");
    releaseSlow();
    await late;
    await page.waitForTimeout(300); // A late ward list must not quote the old province again.
    expect(quotes).toEqual([]);
    await page.locator("#shipping-ward").selectOption(hcmWards[0]);
    await expect(page.locator("#shipping-ward option")).toHaveCount(hcmWards.length + 1);
    await page.unroute(hanoi);

    await page.route(hanoi, (route) => route.abort());
    await page.selectOption("#shipping-province", "01");
    await expect(page.locator("#shipping-ward-error")).toBeVisible();
    await page.unroute(hanoi);
    await page.locator("#shipping-ward-error").getByRole("button", { name: "Thử lại" }).click();
    await expect(page.locator("#shipping-ward-error")).toHaveCount(0);
    await expect(page.locator("#shipping-ward option")).not.toHaveCount(1);
  });

  test("một phần tài khoản tải lỗi: không báo 0 đơn, không cho lưu đè tùy chọn nhận tin", async ({ page }) => {
    await login(page);
    await page.route("**/api/v1/account/{orders,consents,addresses,referral}*", (route) =>
      route.request().method() === "GET" ? route.fulfill({ status: 503, body: "" }) : route.continue()
    );
    await page.goto("/tai-khoan");
    await expect(page.locator("#profile-fullname")).toHaveValue("Nguyễn Minh Trà");
    await expect(page.getByTestId("account-tab-orders")).toHaveText("Đơn hàng");
    for (const tab of ["orders", "addresses", "privacy", "referral"]) {
      await page.getByTestId(`account-tab-${tab}`).click();
      await expect(page.getByTestId("load-error-panel")).toBeVisible();
    }
    await page.getByTestId("account-tab-profile").click();
    await page.fill("#profile-fullname", "Tên đang sửa");
    await page.getByTestId("account-tab-privacy").click();
    await expect(page.getByTestId("account-consents-form")).toHaveCount(0);

    // Trying one part again leaves what is typed in another part alone.
    await page.unrouteAll();
    let reads = 0;
    await page.route("**/api/v1/account/consents", async (route) => {
      reads += 1;
      await new Promise((resolve) => setTimeout(resolve, 500));
      await route.continue();
    });
    await page.getByTestId("load-error-panel").getByRole("button", { name: "Tải lại" }).dblclick();
    await expect(page.getByTestId("account-consents-form")).toBeVisible();
    expect(reads).toBe(1);
    await page.getByTestId("account-tab-orders").click();
    await page.getByTestId("load-error-panel").getByRole("button", { name: "Tải lại" }).click();
    await expect(page.getByTestId("account-tab-orders")).toHaveText(/Đơn hàng \(\d+\)/);
    await page.getByTestId("account-tab-profile").click();
    await expect(page.locator("#profile-fullname")).toHaveValue("Tên đang sửa");
  });

  test("đăng xuất lỗi thì nói rõ là vẫn đang đăng nhập", async ({ page }) => {
    await login(page);
    await page.route("**/api/v1/account/auth/logout", (route) => route.abort());
    await page.getByRole("button", { name: "Đăng xuất" }).click();
    await expect(page.locator("main")).toContainText("Chưa đăng xuất được");
    await expect(page.getByTestId("account-tab-profile")).toBeVisible();

    await page.unrouteAll();
    await page.getByRole("button", { name: "Đăng xuất" }).click();
    await expect(page.getByTestId("account-goto-login")).toBeVisible();
  });

  for (const width of [375, 1280]) {
    test(`hủy đơn trong tài khoản phải xác nhận ở ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 760 });
      await openCheckout(page);
      await page.getByTestId("checkout-submit-btn").click();
      await expect(page).toHaveURL(/\/dat-hang-thanh-cong\/TH261205-/);
      const orderCode = new URL(page.url()).pathname.split("/").pop()!;
      await login(page);
      await page.getByTestId("account-tab-orders").click();
      const row = page.getByTestId("account-orders-list").locator(":scope > div").filter({ hasText: orderCode });
      await row.getByRole("button", { name: "Chi tiết" }).click();
      const cancels: string[] = [];
      page.on("request", (request) => {
        if (request.url().endsWith("/cancel")) cancels.push(request.url());
      });
      await page.getByRole("button", { name: "Hủy đơn hàng này" }).click();
      const dialog = page.getByTestId("confirm-dialog");
      await expect(dialog).toBeVisible();
      await expect(page.getByTestId("confirm-dialog-cancel")).toBeFocused();
      expect((await new AxeBuilder({ page }).include('[data-testid="confirm-dialog"]').analyze()).violations).toEqual([]);
      const box = (await dialog.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);

      await page.getByTestId("confirm-dialog-cancel").click();
      await expect(dialog).toHaveCount(0);
      expect(cancels).toEqual([]);

      await page.getByRole("button", { name: "Hủy đơn hàng này" }).click();
      await page.getByTestId("confirm-dialog-confirm").click();
      await expect(page.locator("main")).toContainText(`Đã hủy đơn hàng ${orderCode}`);
      await expect(row).toContainText("Đã hủy");
      await expect(page.getByRole("button", { name: "Hủy đơn hàng này" })).toHaveCount(0);
      expect(cancels).toHaveLength(1);
    });
  }

  test("nhập thiếu hoặc sai thì con trỏ tới đúng ô, kể cả lỗi do máy chủ trả về", async ({ page }) => {
    await openCheckout(page);
    const submit = page.getByTestId("checkout-submit-btn");
    for (const [field, purpose] of [
      ["#contact-name", "name"],
      ["#contact-phone", "tel"],
      ["#contact-email", "email"],
      ["#shipping-address", "shipping address-line1"]
    ]) {
      await expect(page.locator(field)).toHaveAttribute("autocomplete", purpose);
    }

    const phone = page.locator("#contact-phone");
    await phone.fill("0123");
    for (let attempt = 0; attempt < 2; attempt += 1) {
      await submit.click();
      await expect(phone).toBeFocused();
      await expect(phone).toHaveAttribute("aria-invalid", "true");
      await expect(page.locator("#contact-phone-invalid")).toContainText("chưa đúng định dạng");
    }
    expect((await new AxeBuilder({ page }).include("form").analyze()).violations).toEqual([]);
    await phone.fill("0912345678");
    await expect(page.locator("#contact-phone-invalid")).toHaveCount(0);

    await page.fill("#shipping-address", "88");
    await submit.click();
    await expect(page.locator("#shipping-address")).toBeFocused();
    await page.fill("#shipping-address", "88 Phố Huế");

    await page.uncheck("#checkout-accept-terms");
    await submit.click();
    await expect(page.locator("#checkout-accept-terms")).toBeFocused();
    await page.check("#checkout-accept-terms");

    await page.route(ORDERS, (route) =>
      route.fulfill({
        status: 400,
        json: { code: "validation_failed", status: 400, errors: { "contact.email": ["invalid_email"] } }
      })
    );
    await page.fill("#contact-email", "khong-phai-email");
    await submit.click();
    await expect(page.locator("#contact-email")).toBeFocused();
    await expect(page.locator("#contact-email")).toHaveAttribute("aria-invalid", "true");
  });
});
