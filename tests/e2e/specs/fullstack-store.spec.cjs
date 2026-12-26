const crypto = require("node:crypto");
const { test, expect } = require("@playwright/test");
const {
  runtime,
  execPsql,
  waitForEmail,
  actAsNewVisitor,
  loginAdminOverHttps,
  openAdminOrderByCode,
  adminOrderHeader,
  confirmAndShip,
  recordStep
} = require("../lib/spec-helpers.cjs");

const shop = runtime.shopOrigin;
const goods = runtime.storeProducts;
const orderUrl = /\/dat-hang-thanh-cong\/TP[0-9]{6}[A-Z0-9]{4}$/;

function stock(variantId) {
  return execPsql("SELECT on_hand || '/' || reserved FROM inventory.stock_levels WHERE variant_id = :'v'::uuid", { v: variantId });
}

function orderCount(phone) {
  return Number(execPsql("SELECT count(*) FROM sales.orders WHERE contact_phone = :'p'", { p: phone.replace(/^0/, "+84") }));
}

async function addToCart(page, product, times = 1) {
  await page.goto(`${shop}/san-pham/${product.slug}`, { waitUntil: "networkidle" });
  for (let i = 1; i < times; i += 1) await page.getByRole("button", { name: "Tăng số lượng" }).click();
  await page.getByTestId("pdp-add-to-cart").click();
}

async function fillCheckout(page, { name, phone, email = "", payment = "cod" }) {
  await page.goto(`${shop}/thanh-toan`, { waitUntil: "networkidle" });
  await page.locator("#shipping-province").selectOption({ index: 1 });
  await expect(page.getByTestId("checkout-total-vnd")).toBeVisible();
  await page.locator("#shipping-ward").selectOption({ index: 1 });
  await page.locator("#contact-name").fill(name);
  await page.locator("#contact-phone").fill(phone);
  await page.locator("#contact-email").fill(email);
  await page.locator("#shipping-address").fill("12 Lê Lợi");
  await page.locator(`input[name="paymentMethod"][value="${payment}"]`).check();
  await page.locator("#checkout-accept-terms").check();
}

async function lookup(page, code, phone) {
  await page.goto(`${shop}/tra-cuu-don`, { waitUntil: "networkidle" });
  await page.locator("#lookup-code").fill(code);
  await page.locator("#lookup-phone").fill(phone);
  await page.getByTestId("lookup-submit-btn").click();
}

test.describe.serial("Storefront on the real system: cart, checkout, order lookup and customer account", () => {
  let contexts = [];
  async function visitor(browser) {
    const context = await browser.newContext();
    contexts.push(context);
    await actAsNewVisitor(context);
    return context.newPage();
  }

  test.afterEach(async () => {
    await Promise.all(contexts.map((context) => context.close()));
    contexts = [];
  });

  test("Cart: quantities change the total, survive a reload, and never pass what the shop can sell", async ({ browser }) => {
    const page = await visitor(browser);
    await addToCart(page, goods.cart, 2);
    await expect(page.getByTestId("pdp-cart-feedback")).toContainText("Đã thêm");
    await page.goto(`${shop}/gio-hang`, { waitUntil: "networkidle" });
    const line = page.getByTestId(`cart-item-${goods.cart.sku}`);
    const total = page.getByTestId("cart-merchandise-total");
    await expect(total).toHaveText(/600\.000/);

    await line.getByRole("button", { name: /Tăng số lượng/ }).click();
    await expect(total).toHaveText(/900\.000/);
    await page.reload({ waitUntil: "networkidle" });
    await expect(total).toHaveText(/900\.000/);

    // Six pieces are in stock: the seventh is held at six and the customer is told (BR-CRT-02).
    for (const expected of [/1\.200\.000/, /1\.500\.000/, /1\.800\.000/]) {
      await line.getByRole("button", { name: /Tăng số lượng/ }).click();
      await expect(total).toHaveText(expected);
    }
    await line.getByRole("button", { name: /Tăng số lượng/ }).click();
    await expect(page.getByText("Số lượng đã được điều chỉnh về mức tối đa có thể mua.")).toBeVisible();
    await expect(total).toHaveText(/1\.800\.000/);

    await line.getByRole("button", { name: /khỏi giỏ/ }).click();
    await expect(line).toHaveCount(0);
    await expect(page.getByTestId("cart-proceed-checkout")).toHaveCount(0);
  });

  test("Checkout: wrong details are refused, and two quick clicks place one order", async ({ browser }) => {
    const page = await visitor(browser);
    const phone = "0901234581";
    const before = stock(goods.cart.variantId);
    await addToCart(page, goods.cart, 2);
    await expect(page.getByTestId("pdp-cart-feedback")).toContainText("Đã thêm");
    await fillCheckout(page, { name: "Khách Bấm Nhanh", phone: "12345" });
    await page.getByTestId("checkout-submit-btn").click();
    await expect(page.getByTestId("checkout-error-banner")).toBeVisible();
    await expect(page).toHaveURL(/\/thanh-toan$/);

    await page.locator("#contact-phone").fill(phone);
    await page.getByTestId("checkout-submit-btn").dblclick();
    await expect(page).toHaveURL(orderUrl);
    expect(orderCount(phone)).toBe(1);
    const [onHand, reserved] = before.split("/").map(Number);
    expect(stock(goods.cart.variantId)).toBe(`${onHand}/${reserved + 2}`);
    await page.goto(`${shop}/gio-hang`, { waitUntil: "networkidle" });
    await expect(page.getByTestId("cart-items-list")).toHaveCount(0);
  });

  test("Two customers want the only piece: one gets it, the other is told", async ({ browser }) => {
    const [first, second] = [await visitor(browser), await visitor(browser)];
    for (const [page, phone] of [[first, "0901234582"], [second, "0901234583"]]) {
      await addToCart(page, goods.unique);
      await expect(page.getByTestId("pdp-cart-feedback")).toContainText("Đã thêm");
      await fillCheckout(page, { name: "Khách Tranh Mua", phone });
    }
    await Promise.all([first, second].map((page) => page.getByTestId("checkout-submit-btn").click()));
    await expect.poll(() => [first, second].filter((page) => orderUrl.test(page.url())).length).toBe(1);
    const loser = orderUrl.test(first.url()) ? second : first;
    await expect(loser.locator("main").getByRole("alert").first()).toBeVisible();
    expect(orderCount("0901234582") + orderCount("0901234583")).toBe(1);
    expect(stock(goods.unique.variantId)).toBe("1/1");
  });

  test("A price that rises during checkout is shown before any order exists", async ({ browser }) => {
    const page = await visitor(browser);
    const phone = "0901234584";
    await addToCart(page, goods.price);
    await expect(page.getByTestId("pdp-cart-feedback")).toContainText("Đã thêm");
    await fillCheckout(page, { name: "Khách Gặp Đổi Giá", phone });
    execPsql("UPDATE catalog.variants SET price_vnd = 350000 WHERE id = :'v'::uuid", { v: goods.price.variantId });
    await page.getByTestId("checkout-submit-btn").click();
    await expect(page.getByTestId("price-changed-new-total")).toHaveText(/380\.000/);
    expect(orderCount(phone)).toBe(0);
    await page.getByTestId("checkout-submit-btn").click();
    await expect(page).toHaveURL(orderUrl);
    expect(orderCount(phone)).toBe(1);
  });

  test("Account: register, confirm the email, order, cancel, and get back in with a new password", async ({ browser }) => {
    const page = await visitor(browser);
    const phone = "0901234585";
    const email = "web-account@teapremium.local";
    const [password, renewed] = [crypto.randomBytes(12).toString("hex"), crypto.randomBytes(12).toString("hex")];
    const link = (message, path) => {
      const found = new RegExp(`${path}\\?token=([^\\s"<]+)`).exec(message.textBody);
      expect(found, path).not.toBeNull();
      return `${shop}/tai-khoan/${path}?token=${found[1]}`;
    };
    const signIn = async (secret) => {
      await page.goto(`${shop}/tai-khoan/dang-nhap`, { waitUntil: "networkidle" });
      await page.locator("#auth-phone").fill(phone);
      await page.locator("#auth-password").fill(secret);
      await page.getByTestId("auth-submit-btn").click();
    };

    await page.goto(`${shop}/tai-khoan/dang-nhap`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Đăng ký mới" }).click();
    await page.locator("#auth-fullname").fill("Khách Có Tài Khoản");
    await page.locator("#auth-phone").fill(phone);
    await page.locator("#auth-password").fill(password);
    await page.locator("#auth-email").fill(email);
    await page.getByTestId("auth-submit-btn").click();
    await expect(page).toHaveURL(/\/tai-khoan$/);
    await page.goto(link(await waitForEmail(email, (m) => m.textBody.includes("xac-minh-email"), "email confirmation"), "xac-minh-email"));
    await expect(page.locator("main")).toContainText(/thành công/i);

    const before = stock(goods.cart.variantId);
    await addToCart(page, goods.cart);
    await expect(page.getByTestId("pdp-cart-feedback")).toContainText("Đã thêm");
    await fillCheckout(page, { name: "Khách Có Tài Khoản", phone, email });
    await page.getByTestId("checkout-submit-btn").click();
    await expect(page).toHaveURL(orderUrl);
    const code = page.url().split("/").pop();
    expect(stock(goods.cart.variantId)).not.toBe(before);

    await page.goto(`${shop}/tai-khoan`, { waitUntil: "networkidle" });
    await page.getByTestId("account-tab-orders").click();
    await page.getByTestId("account-orders-list").getByRole("button", { name: "Chi tiết" }).click();
    await page.getByRole("button", { name: "Hủy đơn hàng này" }).click();
    await page.getByRole("button", { name: "Hủy đơn", exact: true }).click();
    await expect(page.getByTestId("account-orders-list")).toContainText("Đã hủy");
    expect(stock(goods.cart.variantId)).toBe(before);
    expect(execPsql("SELECT status FROM sales.orders WHERE code = :'c'", { c: code })).toBe("cancelled");

    await page.getByRole("button", { name: "Đăng xuất" }).click();
    await signIn("sai-mat-khau-roi");
    await expect(page.getByTestId("auth-error")).toBeVisible();

    await page.goto(`${shop}/tai-khoan/quen-mat-khau`, { waitUntil: "networkidle" });
    await page.locator("#fp-email").fill(email);
    await page.locator("main form").getByRole("button").click();
    const reset = link(await waitForEmail(email, (m) => m.textBody.includes("dat-lai-mat-khau"), "password reset"), "dat-lai-mat-khau");
    await page.goto(reset, { waitUntil: "networkidle" });
    await page.locator("#rp-password").fill(renewed);
    await page.locator("main form").getByRole("button").click();
    await expect(page.locator("main")).toContainText("Đặt lại mật khẩu thành công");

    // The link works once, the old password is gone, and the new one opens the account.
    await page.goto(reset, { waitUntil: "networkidle" });
    await page.locator("#rp-password").fill(password);
    await page.locator("main form").getByRole("button").click();
    await expect(page.locator("main").getByRole("alert")).toBeVisible();
    await signIn(password);
    await expect(page.getByTestId("auth-error")).toBeVisible();
    // Goods picked before signing in follow the customer into the account (BR-CRT-04).
    await addToCart(page, goods.cart);
    await expect(page.getByTestId("pdp-cart-feedback")).toContainText("Đã thêm");
    await signIn(renewed);
    await expect(page).toHaveURL(/\/tai-khoan$/);
    await page.goto(`${shop}/gio-hang`, { waitUntil: "networkidle" });
    await expect(page.getByTestId(`cart-item-${goods.cart.sku}`)).toBeVisible();
  });

  test("Order lookup: a stranger learns nothing, the customer sees a masked order and cancels it", async ({ browser }) => {
    const page = await visitor(browser);
    const phone = "0901234586";
    await addToCart(page, goods.price);
    await expect(page.getByTestId("pdp-cart-feedback")).toContainText("Đã thêm");
    await fillCheckout(page, { name: "Khách Tra Cứu", phone });
    await page.getByTestId("checkout-submit-btn").click();
    await expect(page).toHaveURL(orderUrl);
    const code = page.url().split("/").pop();

    const stranger = await visitor(browser);
    await lookup(stranger, code, "0909999999");
    await expect(stranger.getByTestId("lookup-error")).toBeVisible();
    const wrongPhone = await stranger.getByTestId("lookup-error").textContent();
    await lookup(stranger, "TP010101ZZZZ", phone);
    await expect(stranger.getByTestId("lookup-error")).toHaveText(wrongPhone);

    await lookup(stranger, code.toLowerCase(), phone);
    const result = stranger.getByTestId("lookup-order-result");
    await expect(result).toBeVisible();
    await expect(result).not.toContainText(phone);
    await expect(result).not.toContainText("12 Lê Lợi");
    await stranger.getByTestId("lookup-cancel-btn").click();
    await stranger.getByRole("button", { name: "Hủy đơn", exact: true }).click();
    await expect(stranger.getByTestId("lookup-cancel-success")).toBeVisible();
    await expect(stranger.getByTestId("lookup-status-label")).toContainText("Đã hủy");

    const admin = await visitor(browser);
    await loginAdminOverHttps(admin);
    await openAdminOrderByCode(admin, code);
    await expect(adminOrderHeader(admin, code)).toContainText("Đã hủy");
  });

  test("Discount code, delivery and review: the whole life of one order", async ({ browser }) => {
    const admin = await visitor(browser);
    await loginAdminOverHttps(admin);
    await admin.goto(`${runtime.adminOrigin}/marketing`, { waitUntil: "networkidle" });
    await admin.getByRole("tab", { name: "Mã giảm giá (Voucher)" }).click();
    await admin.getByRole("button", { name: "Tạo voucher mới" }).click();
    const form = admin.getByRole("dialog");
    await form.getByLabel("Mã voucher").fill("WEBE2E50");
    await form.locator("#voucher-discount-value").fill("50000");
    await form.getByLabel("Giá trị đơn tối thiểu (VND)").fill("350000");
    await form.getByLabel("Số lượt dùng mỗi khách").fill("1");
    await form.getByRole("button", { name: "Tạo voucher" }).click();
    await expect(admin.getByRole("dialog")).toHaveCount(0);

    const page = await visitor(browser);
    const phone = "0901234587";
    const apply = async (code) => {
      await page.getByPlaceholder("Nhập mã giảm giá").fill(code);
      await page.getByRole("button", { name: "Áp dụng" }).first().click();
    };
    await addToCart(page, goods.price);
    await expect(page.getByTestId("pdp-cart-feedback")).toContainText("Đã thêm");
    await fillCheckout(page, { name: "Khách Đánh Giá", phone });
    await apply("KHONGCO");
    await expect(page.getByText(/^Mã .*không/)).toBeVisible();
    await expect(page.getByTestId("checkout-total-vnd")).toHaveText(/380\.000/);
    await apply("webe2e50");
    await expect(page.getByTestId("checkout-total-vnd")).toHaveText(/330\.000/);
    await page.getByTestId("checkout-submit-btn").click();
    await expect(page).toHaveURL(orderUrl);
    const code = page.url().split("/").pop();
    expect(execPsql("SELECT total_vnd FROM sales.orders WHERE code = :'c'", { c: code })).toBe("330000");

    // The same customer cannot use the code twice.
    await addToCart(page, goods.price);
    await expect(page.getByTestId("pdp-cart-feedback")).toContainText("Đã thêm");
    await fillCheckout(page, { name: "Khách Đánh Giá", phone });
    await apply("WEBE2E50");
    await page.getByTestId("checkout-submit-btn").click();
    await expect(page.locator("main").getByRole("alert").first()).toBeVisible();
    expect(orderCount(phone)).toBe(1);

    await confirmAndShip(admin, code);
    await recordStep(admin, "Đã lấy hàng", "Lưu trạng thái vận đơn");
    await recordStep(admin, "Đã giao", "Lưu trạng thái vận đơn");
    await expect(adminOrderHeader(admin, code)).toContainText("Đã giao");
    await admin.getByRole("button", { name: "Lấy link đánh giá" }).click();
    const reviewUrl = await admin.getByLabel(/^Link đánh giá/).inputValue();

    await page.goto(new URL(new URL(reviewUrl).pathname, shop).href, { waitUntil: "networkidle" });
    await page.getByTestId("review-star-5").click();
    await page.locator("#review-content").fill("Chén mỏng, giữ nhiệt tốt, đóng gói rất cẩn thận.");
    await page.getByTestId("review-submit-btn").click();
    await expect(page.getByTestId("review-submit-success")).toBeVisible();
    await page.goto(`${shop}/san-pham/${goods.price.slug}`, { waitUntil: "networkidle" });
    await expect(page.getByTestId("pdp-review-item")).toHaveCount(0);

    await admin.goto(`${runtime.adminOrigin}/content`, { waitUntil: "networkidle" });
    await admin.getByRole("tab", { name: "Đánh giá" }).click();
    await admin.getByRole("button", { name: "Duyệt hiển thị" }).first().click();
    await expect(admin.getByText("Đã duyệt đánh giá và gửi yêu cầu làm mới trang sản phẩm.")).toBeVisible();
    await expect(async () => {
      await page.reload({ waitUntil: "networkidle" });
      await expect(page.getByTestId("pdp-review-item")).toContainText("Chén mỏng, giữ nhiệt tốt", { timeout: 1_000 });
    }).toPass({ timeout: 20_000 });
    await expect(page.getByTestId("pdp-review-item")).not.toContainText(phone);
  });
});
