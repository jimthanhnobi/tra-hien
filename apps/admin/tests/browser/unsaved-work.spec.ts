import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { address, name, setup } from "./orders-fixture";
import { getModal } from "./ui-helpers";

const ME = "**/api/v1/admin/auth/me";
const leaveTitle = "Rời trang và bỏ thay đổi chưa lưu?";
const lostConnection = (page: Page) => page.getByText("Đang mất kết nối tới máy chủ");

async function startNewOrder(page: Page) {
  await page.goto("/orders/new");
  await page.getByRole("button", { name: "Khách mới" }).click();
  await page.getByLabel("Họ tên khách mới").fill(name);
  await page.getByLabel("Địa chỉ giao hàng").fill(address);
}

test("a failed session recheck keeps the order being typed; an expired session still closes it", async ({ page }) => {
  await page.clock.install();
  await setup(page);
  await startNewOrder(page);

  let checks = 0;
  await page.route(ME, route => {
    checks += 1;
    return route.fulfill({ status: 503, body: "" });
  });
  await page.clock.runFor(61_000);
  await expect.poll(() => checks).toBeGreaterThan(0);
  for (let i = 0; i < 6 && !(await lostConnection(page).isVisible()); i += 1) await page.clock.runFor(5_000);
  await expect(lostConnection(page)).toBeVisible();
  await expect(page.getByLabel("Họ tên khách mới")).toHaveValue(name);
  await expect(page.getByLabel("Địa chỉ giao hàng")).toHaveValue(address);
  const axe = await new AxeBuilder({ page }).include("#main-content").withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
  expect(axe.violations).toEqual([]);

  await page.unroute(ME);
  await page.clock.runFor(61_000);
  await expect(lostConnection(page)).toBeHidden();
  await expect(page.getByLabel("Địa chỉ giao hàng")).toHaveValue(address);

  await page.route(ME, route => route.fulfill({ status: 401, json: { code: "unauthenticated" } }));
  await page.clock.runFor(61_000);
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByLabel("Địa chỉ giao hàng")).toHaveCount(0);
});

test("a refused account stays closed when the next check only fails to connect", async ({ page }) => {
  await page.clock.install();
  await setup(page);
  await startNewOrder(page);
  let status = 403;
  let checks = 0;
  await page.route(ME, route => {
    checks += 1;
    return route.fulfill({ status, json: { status } });
  });
  await page.clock.runFor(61_000);
  await expect(page.getByLabel("Họ tên khách mới")).toHaveCount(0);
  await expect(page.getByText("403").first()).toBeVisible();

  status = 503;
  checks = 0;
  const failed = page.waitForResponse(r => r.url().endsWith("/admin/auth/me") && r.status() === 503);
  await page.clock.runFor(61_000);
  await (await failed).finished();
  await page.clock.runFor(1_000);
  expect(checks).toBe(1);
  await expect(page.getByLabel("Họ tên khách mới")).toHaveCount(0);
  await expect(page.getByText("403").first()).toBeVisible();
});

test("opening the admin while the server is down still offers a retry", async ({ page }) => {
  await setup(page);
  await page.route(ME, route => route.fulfill({ status: 503, body: "" }));
  await page.goto("/orders/new");
  await expect(page.getByRole("heading", { name: "Chưa thể mở không gian quản trị" })).toBeVisible({ timeout: 20_000 });
  await page.unroute(ME);
  await page.getByRole("button", { name: "Thử kết nối lại" }).click();
  await expect(page.getByRole("button", { name: "Khách mới" })).toBeVisible();
});

for (const width of [390, 1280]) {
  test(`leaving a half-written order asks first at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await setup(page);

    // Nothing typed, or only a lookup: leaving is free.
    await page.goto("/orders/new");
    await page.getByRole("searchbox", { name: "Tìm khách theo số điện thoại hoặc tên" }).fill("09");
    await page.getByRole("link", { name: "Về danh sách đơn" }).click();
    await expect(page).toHaveURL(/\/orders$/);

    await startNewOrder(page);
    await page.getByRole("link", { name: "Về danh sách đơn" }).click();
    const dialog = getModal(page, leaveTitle);
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Ở lại", exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByLabel("Địa chỉ giao hàng")).toHaveValue(address);

    await page.getByRole("link", { name: "Về danh sách đơn" }).click();
    await dialog.getByRole("button", { name: "Rời trang", exact: true }).click();
    await expect(page).toHaveURL(/\/orders$/);
  });
}
