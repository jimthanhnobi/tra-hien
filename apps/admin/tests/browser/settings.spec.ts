import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import type { Auth } from "../../src/lib/api";
import { clickSegmentedTab, getModal } from "./ui-helpers";

const auth: Auth = {
  passwordChangeRequired: false,
  totpRequired: false,
  user: {
    id: "00000000-0000-7000-8000-000000000301",
    email: "owner@example.invalid",
    displayName: "Chủ shop thử",
    isActive: true,
    mustChangePassword: false,
    totpEnabled: true,
    roles: ["owner"],
    permissions: ["settings.write", "staff.manage", "catalog.read"],
    rowVersion: "1"
  }
};
const bank = { bin: "970436", bank_name: "Ngân hàng thử", account_number: "0123456789", account_name: "CUA HANG THU" };
type Put = { group: string; version: string; values: Record<string, unknown> };

async function mockSettings(page: Page, permissions = auth.user.permissions) {
  const groups: Record<string, { version: number; values: Record<string, unknown> }> = {
    site: { version: 1, values: { "site.name": "Trà thử" } },
    payment: { version: 1, values: { "payment.methods_enabled": ["cod", "bank_transfer"] } },
    shipping: { version: 1, values: { "shipping.flat_fee_vnd": 30000, "shipping.free_threshold_vnd": 1000000 } },
    orders: { version: 1, values: { "orders.bank_transfer_hold_hours": 24, "orders.max_quantity_per_line_web": 10, "orders.max_staff_discount_percent": 10, "orders.cod_requires_call": true, "orders.auto_confirm_on_full_payment": true } },
    notify: { version: 1, values: {} },
    referral: { version: 1, values: { "referral.welcome_discount_vnd": 100000, "referral.welcome_min_order_vnd": 500000, "referral.qualify_after_days": 7, "referral.max_rewards_per_year": 20, "referral.reward_voucher": { type: "fixed", value: 100000, max_discount_vnd: null, min_order_vnd: 500000, valid_days: 90 } } },
    marketing: { version: 1, values: { "marketing.min_days_between_messages": 14 } },
    seo: { version: 1, values: { "seo.handling_days": { min: 0, max: 1 }, "seo.transit_days": { min: 1, max: 5 }, "seo.sold_unique_keep_days": 180 } },
    retention: { version: 1, values: { "retention.carts_days": 30, "retention.link_clicks_days": 400, "retention.notification_logs_days": 180, "retention.web_vitals_days": 30, "retention.abandoned_upload_hours": 24 } }
  };
  const puts: Put[] = [];
  const reads: string[] = [];
  await page.route("**/api/v1/admin/**", async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname.slice("/api/v1/admin/".length);
    if (path === "auth/me") return route.fulfill({ json: { ...auth, user: { ...auth.user, permissions } } });
    if (path === "auth/csrf") return route.fulfill({ json: { token: "fixture-csrf" } });
    if (path.startsWith("settings/")) {
      const name = path.slice("settings/".length);
      const group = groups[name]!;
      if (request.method() === "PUT") {
        const body = request.postDataJSON() as Omit<Put, "group">;
        puts.push({ group: name, ...body });
        if (body.version !== String(group.version)) return route.fulfill({ status: 409, json: { status: 409, code: "concurrency_conflict" } });
        Object.assign(group.values, body.values);
        group.version += 1;
      } else reads.push(name);
      return route.fulfill({ json: { group: name, version: String(group.version), values: group.values } });
    }
    return route.fulfill({ json: { items: [], page: 1, pageSize: 20, totalItems: 0 } });
  });
  return { puts, reads, groups };
}

const save = (page: Page) => page.getByRole("button", { name: "Lưu cài đặt", exact: true });

test("owner enters the bank account, confirms it, and the warning goes away", async ({ page }) => {
  const mock = await mockSettings(page);
  await page.goto("/settings");
  await clickSegmentedTab(page, "Thanh toán", { exact: true });
  await expect(page.getByText("Chưa có tài khoản nhận tiền")).toBeVisible();
  await expect(save(page)).toBeDisabled();

  await page.getByLabel("Số tài khoản").fill(bank.account_number);
  await save(page).click();
  await expect(page.getByText("Mục này không được để trống.")).toHaveCount(3);
  await expect(page.getByLabel("Tên ngân hàng")).toBeFocused();
  expect(mock.puts).toHaveLength(0);

  await page.getByLabel("Tên ngân hàng").fill(bank.bank_name);
  await page.getByLabel("Mã BIN ngân hàng").fill(bank.bin);
  await page.getByLabel("Tên chủ tài khoản").fill(bank.account_name);
  await save(page).click();
  const dialog = getModal(page, "Đổi tài khoản nhận tiền?");
  await expect(dialog).toContainText(bank.account_number);
  await expect(dialog).toContainText("mã BIN " + bank.bin);
  await dialog.getByRole("button", { name: "Xem lại" }).click();
  expect(mock.puts).toHaveLength(0);
  await save(page).click();
  await dialog.getByRole("button", { name: "Đúng, lưu tài khoản" }).click();

  await expect(page.getByText("Đã lưu cài đặt thanh toán.")).toBeVisible();
  expect(mock.puts).toEqual([{ group: "payment", version: "1", values: { "payment.bank": bank } }]);
  await expect(page.getByText("Chưa có tài khoản nhận tiền")).toBeHidden();
  await expect(save(page)).toBeDisabled();
});

test("typed values survive changing tabs, a concurrent edit, and an attempt to leave", async ({ page }) => {
  const mock = await mockSettings(page);
  await page.goto("/settings");
  await clickSegmentedTab(page, "Vận chuyển", { exact: true });
  const fee = page.getByLabel("Phí giao hàng đồng giá");
  await expect(fee).toHaveValue("30.000");
  await fee.fill("35.000");
  await clickSegmentedTab(page, "Đơn hàng", { exact: true });
  await expect(page.getByLabel("Giữ hàng chờ chuyển khoản")).toHaveValue("24");
  await clickSegmentedTab(page, "Vận chuyển", { exact: true });
  await expect(fee).toHaveValue("35.000");

  await page.getByRole("navigation").getByRole("link").first().click();
  const leave = getModal(page, "Rời trang và bỏ thay đổi chưa lưu?");
  await leave.getByRole("button", { name: "Ở lại", exact: true }).click();

  mock.groups.shipping!.version = 7;
  mock.groups.shipping!.values["shipping.free_threshold_vnd"] = 2000000;
  await save(page).click();
  await expect(save(page)).toBeDisabled();
  await page.getByRole("button", { name: "Tải bản mới, giữ phần đang sửa" }).click();
  await expect(page.getByLabel("Miễn phí giao hàng từ")).toHaveValue("2.000.000");
  await expect(fee).toHaveValue("35.000");
  await save(page).click();
  await expect(page.getByText("Đã lưu cài đặt vận chuyển.")).toBeVisible();
  expect(mock.puts.at(-1)).toEqual({ group: "shipping", version: "7", values: { "shipping.flat_fee_vnd": 35000 } });
});

test("a change made elsewhere while another tab was open is refused, shown, and only then replaced", async ({ page }) => {
  const mock = await mockSettings(page);
  await page.goto("/settings");
  await clickSegmentedTab(page, "Vận chuyển", { exact: true });
  const fee = page.getByLabel("Phí giao hàng đồng giá");
  await fee.fill("35.000");
  await clickSegmentedTab(page, "Đơn hàng", { exact: true });
  await expect(page.getByLabel("Giữ hàng chờ chuyển khoản")).toHaveValue("24");

  mock.groups.shipping!.version = 2;
  mock.groups.shipping!.values["shipping.flat_fee_vnd"] = 40000;
  const read = page.waitForResponse(response => response.url().endsWith("/settings/shipping"));
  await clickSegmentedTab(page, "Vận chuyển", { exact: true });
  await read;
  await expect(fee).toHaveValue("35.000");
  await save(page).click();
  const reload = page.getByRole("button", { name: "Tải bản mới, giữ phần đang sửa" });
  await expect(reload).toBeVisible();
  // Refused: the version sent is the one the typing began from, not the one fetched on the way back.
  expect(mock.puts.at(-1)!.version).toBe("1");
  expect(mock.groups.shipping!.values["shipping.flat_fee_vnd"]).toBe(40000);

  // A failed reload says so and keeps what was typed.
  await page.route("**/api/v1/admin/settings/shipping", route => route.fulfill({ status: 403, json: { status: 403, code: "forbidden" } }), { times: 1 });
  await reload.click();
  await expect(page.getByText("Chưa tải được bản mới.")).toBeVisible();
  await expect(fee).toHaveValue("35.000");

  // While the new copy is on its way the form is locked, so nothing typed can be lost.
  let answer = () => {};
  const held = new Promise<void>(resolve => (answer = resolve));
  await page.route("**/api/v1/admin/settings/shipping", async route => {
    await held;
    await route.fallback();
  }, { times: 1 });
  await reload.click();
  await expect(fee).toBeDisabled();
  await expect(page.getByLabel("Miễn phí giao hàng từ")).toBeDisabled();
  answer();
  const note = page.getByText("Giá trị đang lưu vừa đổi thành: 40.000.");
  await expect(note).toBeVisible();
  await expect(fee).toBeEnabled();
  await expect(fee).toHaveValue("35.000");
  await expect(fee).toHaveAccessibleDescription(/vừa đổi thành: 40\.000/);
  await save(page).click();
  await expect(page.getByText("Đã lưu cài đặt vận chuyển.")).toBeVisible();
  expect(mock.puts.at(-1)).toEqual({ group: "shipping", version: "2", values: { "shipping.flat_fee_vnd": 35000 } });
  await expect(note).toHaveCount(0);
});

test("a save whose answer was lost is recognised instead of staying unsaved", async ({ page }) => {
  await mockSettings(page);
  await page.goto("/settings");
  await clickSegmentedTab(page, "Vận chuyển", { exact: true });
  await page.getByLabel("Phí giao hàng đồng giá").fill("35.000");
  let lost = 0;
  await page.route("**/api/v1/admin/settings/shipping", async route => {
    if (route.request().method() !== "PUT") return route.fallback();
    lost += 1;
    if (lost > 1) return route.fulfill({ status: 409, json: { status: 409, code: "concurrency_conflict" } });
    return route.abort("connectionreset");
  });
  await save(page).click();
  await expect(page.getByRole("alert").first()).toBeVisible();
  await page.route("**/api/v1/admin/settings/shipping", route =>
    route.request().method() === "GET"
      ? route.fulfill({ json: { group: "shipping", version: "2", values: { "shipping.flat_fee_vnd": 35000, "shipping.free_threshold_vnd": 1000000 } } })
      : route.fallback()
  );
  await save(page).click();
  await page.getByRole("button", { name: "Tải bản mới, giữ phần đang sửa" }).click();
  await expect(page.getByText("Cài đặt đã lưu giống hệt phần bạn vừa nhập")).toBeVisible();
  await expect(page.getByText("mục chưa lưu")).toHaveCount(0);
  await expect(save(page)).toBeDisabled();
  await clickSegmentedTab(page, "Đơn hàng", { exact: true });
  await page.getByRole("navigation").getByRole("link").first().click();
  await expect(page.getByText("Rời trang và bỏ thay đổi chưa lưu?")).toHaveCount(0);
});

test("a saved logo can be replaced but not removed", async ({ page }) => {
  const mock = await mockSettings(page, ["settings.write"]);
  mock.groups.site!.values["site.logo_asset_id"] = "00000000-0000-7000-8000-000000000901";
  await page.goto("/settings");
  await expect(page.getByText("Đã chọn ảnh (00000000…)")).toBeVisible();
  await expect(page.getByRole("button", { name: "Bỏ ảnh" })).toHaveCount(0);
  await expect(page.getByText("Tải logo cho công cụ tìm kiếm")).toBeVisible();
});

test("a load error offers a retry and never shows an empty form", async ({ page }) => {
  await mockSettings(page);
  await page.route("**/api/v1/admin/settings/site", route => route.fulfill({ status: 503, body: "" }));
  await page.goto("/settings");
  await expect(page.getByRole("button", { name: "Thử tải lại" })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByLabel("Hotline")).toHaveCount(0);
  await page.unroute("**/api/v1/admin/settings/site");
  await page.getByRole("button", { name: "Thử tải lại" }).click();
  await expect(page.getByLabel("Tên website")).toHaveValue("Trà thử");
});

test("staff without settings.write get 403 and no settings request", async ({ page }) => {
  const mock = await mockSettings(page, ["content.write"]);
  await page.goto("/settings");
  await expect(page.getByText("403").first()).toBeVisible();
  expect(mock.reads).toEqual([]);
});

for (const width of [390, 1280]) {
  test(`every settings tab fits and has no accessibility errors at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await mockSettings(page);
    await page.goto("/settings");
    for (const tab of ["Cửa hàng", "Thanh toán", "Vận chuyển", "Đơn hàng", "Thông báo", "Giới thiệu bạn bè", "Marketing", "SEO & đo lường", "Lưu trữ"]) {
      await clickSegmentedTab(page, tab, { exact: true });
      await expect(save(page)).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), tab).toBe(true);
      for (const track of await page.locator("[data-switch-track]").all()) {
        expect(await track.boundingBox()).toMatchObject({ width: 36, height: 20 });
      }
      const axe = await new AxeBuilder({ page }).include("#main-content").withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
      expect(axe.violations, tab).toEqual([]);
    }
  });
}
