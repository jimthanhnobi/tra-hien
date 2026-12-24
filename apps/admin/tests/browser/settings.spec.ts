import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

const user = {
  id: "00000000-0000-7000-8000-000000000201", email: "owner@example.invalid", displayName: "Chủ shop",
  isActive: true, mustChangePassword: false, totpEnabled: true, roles: ["owner"],
  permissions: ["settings.write", "staff.manage", "catalog.read"], rowVersion: "rv-1"
};

async function mock(page: Page) {
  let version = "a".repeat(64);
  let values: Record<string, string | null> = { "site.name": "Trà Tâm Giao" };
  let conflictOnce = false;
  const puts: Array<{ version: string; values: Record<string, string | null> }> = [];
  await page.route("**/api/v1/admin/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path.endsWith("/auth/me")) return route.fulfill({ json: { passwordChangeRequired: false, totpRequired: false, user } });
    if (path.endsWith("/auth/csrf")) return route.fulfill({ json: { token: "csrf", actorId: user.id } });
    if (path !== "/api/v1/admin/settings/site") return route.fulfill({ status: 404, json: {} });
    if (request.method() === "PUT") {
      const body = request.postDataJSON() as (typeof puts)[number];
      puts.push(body);
      if (conflictOnce) {
        conflictOnce = false;
        version = "c".repeat(64);
        values = { ...values, "site.address": "Địa chỉ người khác vừa sửa" };
        return route.fulfill({ status: 409, json: { code: "concurrency_conflict" } });
      }
      values = { ...values, ...body.values };
      version = "b".repeat(64);
    }
    return route.fulfill({ json: { group: "site", version, values } });
  });
  return { puts, failNextWithConflict: () => { conflictOnce = true; } };
}

test("settings: fills shop details, previews them, saves and can clear a field", async ({ page }) => {
  const api = await mock(page);
  await page.goto("/settings");
  await expect(page.getByRole("heading", { name: "Cài đặt chung", level: 1 })).toBeVisible();
  const save = page.getByRole("button", { name: "Lưu thay đổi" });
  await expect(save).toBeDisabled();

  await page.getByLabel("Số điện thoại").first().fill("123");
  await save.click();
  await expect(page.getByText("Số điện thoại cần từ 8 đến 15 chữ số", { exact: false })).toBeVisible();
  expect(api.puts).toHaveLength(0);

  await page.locator("#site-hotline").fill("0909 123 456");
  await page.locator("#site-address").fill("Số 1 Đường Mẫu");
  await page.locator("#site-zaloUrl").fill("0909123456");
  const preview = page.getByRole("complementary", { name: "Khách sẽ thấy" });
  await expect(preview).toContainText("0909 123 456");
  await save.click();
  await expect(page.getByText("Đã lưu thông tin cửa hàng", { exact: false }).first()).toBeVisible();
  expect(api.puts[0]).toEqual({
    version: "a".repeat(64),
    values: { "site.hotline": "0909 123 456", "site.address": "Số 1 Đường Mẫu", "site.zalo_url": "https://zalo.me/0909123456" }
  });

  await page.locator("#site-address").fill("");
  await save.click();
  await expect.poll(() => api.puts.at(-1)?.values).toEqual({ "site.address": null });
  const axe = await new AxeBuilder({ page }).analyze();
  expect(axe.violations).toEqual([]);
});

test("settings: a conflicting save keeps typed text until the latest version is loaded; mobile has no overflow", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const api = await mock(page);
  await page.goto("/settings");
  await page.locator("#site-hotline").fill("0909 123 456");
  api.failNextWithConflict();
  await page.getByRole("button", { name: "Lưu thay đổi" }).click();
  await expect(page.getByRole("button", { name: "Tải bản mới" })).toBeVisible();
  await expect(page.locator("#site-hotline")).toHaveValue("0909 123 456");
  await page.getByRole("button", { name: "Tải bản mới" }).click();
  await expect(page.locator("#site-address")).toHaveValue("Địa chỉ người khác vừa sửa");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
