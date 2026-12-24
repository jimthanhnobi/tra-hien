import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const MOCK_API = "http://127.0.0.1:3199";
const ORDERS = "**/api/v1/store/checkout/orders";
const POT = "11111111-1111-4111-8111-111111111101";

/** Sets what is left of the pot for this page's own cart only. */
async function leaveInStock(page: Page, available: number) {
  const cartId = (await page.context().cookies()).find((cookie) => cookie.name === "tp_cart")?.value;
  expect(cartId).toBeTruthy();
  await page.request.post(`${MOCK_API}/__test/stock-cap`, { data: { cartId, variantId: POT, available } });
}

async function addPots(page: Page, quantity: number) {
  await page.goto("/san-pham/am-van-lo-chu-ne");
  for (let i = 1; i < quantity; i += 1) await page.getByRole("button", { name: "Tăng số lượng" }).click();
  await page.getByTestId("pdp-add-to-cart").click();
  await expect(page.getByTestId("header-cart-badge")).toHaveText(String(quantity));
}

async function fillCheckout(page: Page) {
  await page.goto("/thanh-toan");
  await page.fill("#contact-name", "Trần Thị Khách");
  await page.fill("#contact-phone", "0912345678");
  await page.selectOption("#shipping-province", "01");
  await page.locator("#shipping-ward").selectOption({ index: 1 });
  await page.fill("#shipping-address", "88 Phố Huế");
  await page.check("#checkout-accept-terms");
  await expect(page.getByTestId("checkout-submit-btn")).toBeEnabled();
}

test.describe("Tồn kho đổi khi đang mua, trên điện thoại", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("tồn giảm trước khi mở trang thanh toán: báo số mới, lưu vào giỏ và đặt được ngay", async ({ page }) => {
    await addPots(page, 5);
    await leaveInStock(page, 3);
    await fillCheckout(page);

    await expect(page.getByTestId("checkout-quantity-adjusted")).toContainText("Ấm Văn Lộ Chu Nê (180ml): số lượng mới là 3");
    await expect(page.getByTestId("checkout-total-vnd")).toContainText("10.500.000");
    expect((await new AxeBuilder({ page }).include("form").analyze()).violations).toEqual([]);
    await page.getByTestId("checkout-submit-btn").click();
    await expect(page).toHaveURL(/\/dat-hang-thanh-cong\/TH261205-/);
  });

  test("không lưu được số mới thì chưa mở nút đặt; bấm Cập nhật để thử lại", async ({ page }) => {
    await addPots(page, 5);
    await leaveInStock(page, 3);
    const items = "**/api/v1/store/cart/items/**";
    await page.route(items, (route) => route.fulfill({ status: 503, body: "" }));
    await page.goto("/thanh-toan");
    await page.selectOption("#shipping-province", "01");
    await expect(page.getByText("chưa cập nhật được giỏ hàng")).toBeVisible();
    await expect(page.getByTestId("checkout-submit-btn")).toBeDisabled();
    await page.unroute(items);
    await page.getByRole("button", { name: "Cập nhật" }).click();
    await expect(page.getByTestId("checkout-submit-btn")).toBeEnabled();
    await expect(page.getByTestId("checkout-quantity-adjusted")).toBeVisible();
  });

  test("tồn giảm lúc bấm đặt: nêu tên món ngay chỗ nút, bấm lại là đặt được", async ({ page }) => {
    await addPots(page, 5);
    await fillCheckout(page);
    await leaveInStock(page, 3);
    await page.getByTestId("checkout-submit-btn").click();

    const banner = page.getByTestId("checkout-error-banner");
    await expect(banner).toContainText("Ấm Văn Lộ Chu Nê (180ml) chỉ còn 3");
    await expect(banner).toBeInViewport();
    await expect(page.getByTestId("checkout-total-vnd")).toContainText("10.500.000");
    await expect(page.locator("#shipping-address")).toHaveValue("88 Phố Huế");
    await page.getByTestId("checkout-submit-btn").click();
    await expect(page).toHaveURL(/\/dat-hang-thanh-cong\/TH261205-/);
  });

  test("hết sạch lúc bấm đặt: nêu tên món cần bỏ khỏi giỏ", async ({ page }) => {
    await addPots(page, 1);
    await fillCheckout(page);
    await leaveInStock(page, 0);
    await page.getByTestId("checkout-submit-btn").click();
    const panel = page.getByTestId("checkout-unavailable-items");
    await expect(panel).toContainText("Ấm Văn Lộ Chu Nê (180ml)");
    await expect(panel).toBeInViewport();
  });

  test("giá đổi và mất kết nối: thông báo nằm trong màn hình", async ({ page }) => {
    await addPots(page, 1);
    await fillCheckout(page);
    let sent = 0;
    await page.route(ORDERS, (route) => {
      sent += 1;
      return sent === 1
        ? route.continue({ postData: { ...route.request().postDataJSON(), expectedTotalVnd: 1 } })
        : route.abort("connectionreset");
    });
    await page.getByTestId("checkout-submit-btn").click();
    await expect(page.getByTestId("price-changed-banner")).toBeInViewport();
    await page.getByTestId("checkout-submit-btn").click();
    await expect(page.getByTestId("checkout-error-banner")).toContainText("có thể đã được tạo");
    await expect(page.getByTestId("checkout-error-banner")).toBeInViewport();
  });

  test("lưu địa chỉ trong tài khoản: câu báo nằm trong màn hình", async ({ page }) => {
    await page.goto("/tai-khoan/dang-nhap");
    await page.fill("#auth-phone", "0912345679");
    await page.fill("#auth-password", "Secret1234");
    await page.getByTestId("auth-submit-btn").click();
    await expect(page).toHaveURL(/\/tai-khoan$/);
    await page.getByTestId("account-tab-addresses").click();
    await page.fill("#addr-line", "45 Phan Đình Phùng");
    await page.selectOption("#addr-province", "01");
    await page.locator("#addr-ward").selectOption({ index: 1 });
    await page.getByRole("button", { name: "Lưu địa chỉ" }).click();
    await expect(page.getByTestId("account-messages")).toContainText("Đã thêm địa chỉ mới");
    await expect(page.getByTestId("account-messages")).toBeInViewport();
  });

  test("món chỉ còn một cái: thêm lần hai không báo đã thêm; Mua ngay mang câu báo sang trang thanh toán", async ({ page }) => {
    await addPots(page, 1);
    await leaveInStock(page, 1);
    const toast = page.getByTestId("cart-added-toast");

    await page.getByTestId("pdp-add-to-cart").click();
    await expect(page.getByTestId("pdp-cart-feedback")).toHaveText(/Giỏ hàng đã có 1 sản phẩm này, là số lượng tối đa/);
    await expect(toast).toContainText("Sản phẩm đã có trong giỏ");
    await expect(toast).not.toContainText("+");
    await expect(page.getByTestId("header-cart-badge")).toHaveText("1");

    await page.getByTestId("pdp-buy-now").click();
    await expect(page).toHaveURL(/\/thanh-toan$/);
    await expect(page.getByTestId("cart-toast-message")).toContainText("số lượng tối đa");
  });
});

test("nút Thử lại ở trang báo lỗi tải lại dữ liệu khi máy chủ đã hồi phục", async ({ page, request }) => {
  const outage = "loi-roi-hoi-phuc";
  const control = (data: object) => request.post(`${MOCK_API}/__test/seo-control`, { data });
  try {
    await control({ startOutages: [outage] });
    await page.goto(`/tim-kiem?q=${outage}`);
    await expect(page.locator("h1")).toHaveText("Không thể tải nội dung lúc này");
    await control({ endOutages: [outage] });
    await page.getByRole("button", { name: "Thử lại" }).click();
    await expect(page.locator("h1")).toContainText(outage);
  } finally {
    await control({ endOutages: [outage] });
  }
});
