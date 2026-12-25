import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const MOCK_API = "http://127.0.0.1:3199";
const POT = "11111111-1111-4111-8111-111111111101";

async function login(page: Page) {
  await page.goto("/tai-khoan/dang-nhap");
  await page.fill("#auth-phone", "0912345679");
  await page.fill("#auth-password", "Secret1234");
  await page.getByTestId("auth-submit-btn").click();
  await expect(page).toHaveURL(/\/tai-khoan$/);
  await expect(page.getByTestId("account-tab-profile")).toBeVisible();
}

test("menu máy tính hơn 10 danh mục: hiện mục con, nằm trong màn hình, thấy rõ viền khi dùng bàn phím", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 600 });
  await page.goto("/", { waitUntil: "networkidle" });
  const trigger = page.getByTestId("header-category-trigger");
  const menu = page.getByTestId("header-category-menu");
  await trigger.hover();
  await expect(menu.getByRole("link", { name: "Tống trà" })).toBeVisible();
  const box = (await menu.boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual(600);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1366);

  await page.mouse.move(5, 500);
  await trigger.focus();
  for (let i = 0; i < 3; i += 1) await page.keyboard.press("Tab");
  const child = menu.getByRole("link", { name: "Tống trà" });
  await expect(child).toBeFocused();
  await expect(child).toBeVisible();
  const { style, width, ratio } = await child.evaluate((node) => {
    const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
    const luminance = (color: string) => {
      canvas.fillStyle = color;
      canvas.fillRect(0, 0, 1, 1);
      const [r, g, b] = [...canvas.getImageData(0, 0, 1, 1).data].map((value) => {
        const part = value / 255;
        return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    const css = getComputedStyle(node);
    const [dark, light] = [luminance(css.outlineColor), luminance("#F6F5F1")].sort((a, b) => a - b);
    return { style: css.outlineStyle, width: parseFloat(css.outlineWidth), ratio: (light! + 0.05) / (dark! + 0.05) };
  });
  expect(style).toBe("solid");
  expect(width).toBeGreaterThanOrEqual(2);
  expect(ratio).toBeGreaterThanOrEqual(3);
});

test.describe("Trên điện thoại", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("menu mở ra danh mục con và cháu, không tràn ngang", async ({ page }) => {
    const html = await (await page.request.get("/")).text();
    for (const slug of ["chen-tra", "tong-tra", "tong-su"]) expect(html).toContain(`href="/danh-muc/${slug}"`);

    await page.goto("/", { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Mở menu điều hướng" }).click();
    const menu = page.getByRole("dialog", { name: "Menu điều hướng" });
    await expect(menu.getByRole("link", { name: "Tống trà" })).toHaveCount(0);
    await menu.getByRole("button", { name: "Mở rộng Chén trà" }).click();
    await expect(menu.getByRole("link", { name: "Tống trà" })).toHaveAttribute("href", "/danh-muc/tong-tra");
    await expect(menu.getByRole("link", { name: "Tống sứ" })).toHaveAttribute("href", "/danh-muc/tong-su");
    expect(await menu.getByRole("navigation").evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
    await menu.getByRole("link", { name: "Tống sứ" }).click();
    await expect(menu).toHaveCount(0);
  });

  for (const box of [
    { name: "menu", path: "/danh-muc/am-tu-sa", open: "Mở menu điều hướng", dialog: "Menu điều hướng" },
    { name: "bộ lọc", path: "/danh-muc/am-tu-sa", open: "Bộ lọc", dialog: "Bộ lọc sản phẩm" }
  ]) {
    test(`hộp ${box.name} giữ tiêu điểm, khóa cuộn trang và trả tiêu điểm khi đóng`, async ({ page }) => {
      await page.goto(box.path, { waitUntil: "networkidle" });
      const opener = page.getByRole("button", { name: box.open, exact: box.name === "menu" });
      await opener.click();
      const dialog = page.getByRole("dialog", { name: box.dialog });
      await expect(dialog).toBeVisible();
      await expect(dialog.getByRole("button", { name: /^Đóng/ })).toBeFocused();
      expect((await new AxeBuilder({ page }).include("dialog[open]").analyze()).violations).toEqual([]);

      for (let i = 0; i < 40; i += 1) {
        await page.keyboard.press("Tab");
        // Between two rounds the browser may hold focus itself, then the page reports BODY.
        const outside = await page.evaluate(() => {
          const el = document.activeElement;
          return el && el !== document.body && !el.closest("dialog[open]") ? el.outerHTML.slice(0, 120) : null;
        });
        expect(outside, `Tab thứ ${i + 1}`).toBeNull();
      }

      const before = await page.evaluate(() => window.scrollY);
      await page.mouse.move(380, 600);
      await page.mouse.wheel(0, 600);
      await page.waitForTimeout(300);
      expect(await page.evaluate(() => window.scrollY)).toBe(before);

      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      await expect(page.locator('button[aria-expanded="false"]:focus')).toHaveCount(1);
      expect(await page.evaluate(() => document.body.style.overflow)).toBe("");

      // A tap beside the panel closes it too.
      await page.keyboard.press("Enter");
      await expect(dialog).toBeVisible();
      await page.mouse.click(382, 420);
      await expect(dialog).toHaveCount(0);

      // Turned to a desktop width while open: the page must not stay blocked.
      await opener.click();
      await expect(dialog).toBeVisible();
      await page.setViewportSize({ width: 1280, height: 800 });
      await expect(page.locator("dialog[open]")).toHaveCount(0);
    });
  }

  test("ô nhập và ô chọn có cỡ chữ từ 16px để iPhone không tự phóng to", async ({ page }) => {
    const smallFields = () =>
      page.evaluate(() =>
        [...document.querySelectorAll("input:not([type=hidden], [type=checkbox], [type=radio]), select, textarea")]
          .filter((el) => parseFloat(getComputedStyle(el).fontSize) < 16)
          .map((el) => el.id || el.getAttribute("name"))
      );
    await page.goto("/san-pham/am-van-lo-chu-ne");
    await page.getByTestId("pdp-add-to-cart").click();
    await expect(page.getByTestId("header-cart-badge")).toHaveText("1");
    await page.goto("/thanh-toan");
    await expect(page.locator("#contact-name")).toBeVisible();
    expect(await smallFields()).toEqual([]);
    for (const path of ["/tra-cuu-don", "/tai-khoan/dang-nhap", "/tim-kiem?q=chu"]) {
      await page.goto(path);
      await expect(page.locator("main input:not([type=hidden]):visible").first()).toBeVisible();
      expect(await smallFields(), path).toEqual([]);
    }
    await page.goto("/danh-muc/am-tu-sa", { waitUntil: "networkidle" });
    await page.getByTestId("mobile-filter-trigger").click();
    await expect(page.getByTestId("mobile-filter-drawer").locator('input[name="gia-tu"]')).toBeVisible();
    expect(await smallFields()).toEqual([]);
  });

  test("khoảng giá tự nhập nhận số lẻ", async ({ page }) => {
    await page.goto("/danh-muc/am-tu-sa", { waitUntil: "networkidle" });
    await page.getByTestId("mobile-filter-trigger").click();
    const drawer = page.getByTestId("mobile-filter-drawer");
    await drawer.locator('input[name="gia-tu"]').fill("1234567");
    await drawer.getByRole("button", { name: "Lọc theo khoảng giá" }).click();
    await expect(page).toHaveURL(/gia-tu=1234567/);
  });
});

test("khoảng giá tự nhập nhận số lẻ trên máy tính", async ({ page }) => {
  await page.goto("/danh-muc/am-tu-sa");
  await page.locator('input[name="gia-den"]:visible').fill("1990001");
  await page.getByRole("button", { name: "Lọc theo khoảng giá" }).click();
  await expect(page).toHaveURL(/gia-den=1990001/);
});

test("trang sản phẩm dừng tăng ở 10, mức mặc định của mỗi dòng giỏ", async ({ page }) => {
  await page.goto("/san-pham/am-van-lo-chu-ne", { waitUntil: "networkidle" });
  for (let i = 0; i < 14; i += 1) await page.getByRole("button", { name: "Tăng số lượng" }).click();
  await expect(page.getByTestId("pdp-qty")).toHaveText("10");
});

test("món không mua được trong giỏ nêu lý do bằng tiếng Việt, không hiện mã", async ({ page }) => {
  await page.goto("/san-pham/am-van-lo-chu-ne");
  await page.getByTestId("pdp-add-to-cart").click();
  await expect(page.getByTestId("header-cart-badge")).toHaveText("1");
  const cartId = (await page.context().cookies()).find((cookie) => cookie.name === "tp_cart")?.value;
  await page.request.post(`${MOCK_API}/__test/stock-cap`, { data: { cartId, variantId: POT, available: 0 } });

  const line = page.getByTestId("cart-item-ATS-CN-0001-180ML");
  await page.goto("/gio-hang");
  await expect(line).toContainText("Sản phẩm đã hết hàng");

  let reason = "variant_not_sellable";
  await page.route("**/api/v1/store/cart", async (route) => {
    const response = await route.fetch();
    const cart = await response.json();
    for (const item of cart.items) item.unavailableReason = reason;
    await route.fulfill({ response, json: cart });
  });
  await page.reload();
  await expect(line).toContainText("Sản phẩm hiện không còn mở bán");
  reason = "ma_moi_chua_biet";
  await page.reload();
  await expect(line).toContainText("Sản phẩm hết hàng hoặc ngừng bán");
  await expect(page.locator("main")).not.toContainText(/out_of_stock|variant_not_sellable|ma_moi/);
});

test("mạng chậm: bấm hai lần chỉ gửi một lần khi lưu địa chỉ, xóa địa chỉ, lưu hồ sơ và đổi mật khẩu", async ({ page }) => {
  await login(page);
  const writes: string[] = [];
  await page.route("**/api/v1/account/**", async (route) => {
    const request = route.request();
    if (request.method() === "GET") return route.continue();
    writes.push(`${request.method()} ${new URL(request.url()).pathname.split("/")[4]}`);
    await new Promise((resolve) => setTimeout(resolve, 600));
    // The password stays as it is: other tests sign in with it.
    return request.url().includes("password") ? route.fulfill({ status: 204 }) : route.continue();
  });
  const messages = page.getByTestId("account-messages");

  await page.getByRole("button", { name: "Lưu thay đổi" }).dblclick();
  await expect(page.getByRole("button", { name: "Đang lưu..." })).toBeDisabled();
  await expect(messages).toContainText("Đã cập nhật thông tin hồ sơ");

  await page.getByTestId("account-tab-addresses").click();
  const line = `45 Phan Đình Phùng ${Date.now()}`;
  await page.fill("#addr-line", line);
  await page.selectOption("#addr-province", "01");
  await page.locator("#addr-ward").selectOption({ index: 1 });
  await page.getByRole("button", { name: "Lưu địa chỉ" }).dblclick();
  await expect(messages).toContainText("Đã thêm địa chỉ mới");
  const remove = page.getByRole("button", { name: `Xóa địa chỉ ${line}` });
  await expect(remove).toHaveCount(1);
  await remove.dblclick();
  await expect(messages).toContainText("Đã xóa địa chỉ");

  await page.getByTestId("account-tab-security").click();
  await page.locator("#account-panel-security input").first().fill("Secret1234");
  await page.fill("#sec-new-pw", "Secret12345");
  await page.getByRole("button", { name: "Cập nhật mật khẩu" }).dblclick();
  await expect(messages).toContainText("Đổi mật khẩu thành công");

  expect(writes).toHaveLength(4);
  expect(writes.filter((write) => write === "POST addresses")).toHaveLength(1);
  expect(writes.filter((write) => write === "DELETE addresses")).toHaveLength(1);
});

test("lịch sử đơn: nhãn đếm đủ tổng số và xem được đơn cũ hơn 20 đơn đầu", async ({ page }) => {
  const all = Array.from({ length: 45 }, (_, i) => ({
    orderCode: `TH261201-${String(i + 1).padStart(4, "0")}`,
    status: "delivered",
    statusLabel: "Đã giao",
    paymentMethod: "cod",
    paymentStatus: "paid",
    totalVnd: 950000,
    itemCount: 1,
    canCancel: false,
    placedAt: "2026-12-01T03:00:00Z",
    paymentDueAt: null
  }));
  let failOnce = true;
  await page.route("**/api/v1/account/orders?*", (route) => {
    const query = new URL(route.request().url()).searchParams;
    const number = Number(query.get("page"));
    const size = Number(query.get("pageSize"));
    if (number === 2 && failOnce) {
      failOnce = false;
      return route.fulfill({ status: 503, body: "" });
    }
    // From page 2 on the list has moved by one, as when a new order is placed meanwhile.
    const start = (number - 1) * size - (number > 1 ? 1 : 0);
    return route.fulfill({
      json: { items: all.slice(start, start + size), page: number, pageSize: size, totalItems: number > 1 ? 46 : 45 }
    });
  });
  await login(page);
  const tab = page.getByTestId("account-tab-orders");
  await expect(tab).toHaveText("Đơn hàng (45)");
  await tab.click();
  const rows = page.getByTestId("account-orders-list").locator(":scope > div");
  const more = page.getByTestId("account-orders-more");
  await expect(rows).toHaveCount(20);

  await more.click();
  await expect(page.getByTestId("account-messages").getByRole("alert")).toBeVisible();
  await expect(rows).toHaveCount(20);
  await more.click();
  await expect(rows).toHaveCount(39);
  await more.click();
  await expect(rows).toHaveCount(45);
  await expect(rows.last()).toContainText("TH261201-0045");
  await expect(more).toHaveCount(0);
});
