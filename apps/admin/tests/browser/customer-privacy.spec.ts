import { readFile } from "node:fs/promises";
import { expect, test, type Page, type Route } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import type { Auth } from "../../src/lib/api";
import type { CustomerDetail } from "../../src/lib/customers-api";
import { orderData } from "./orders-fixture";
import { getModal, selectCustomOption } from "./ui-helpers";

const uid = (n: number) => `00000000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const keepId = uid(1), otherId = uid(2);
const stamp = "2026-12-20T03:00:00Z";
const root = "/api/v1/admin/";
const allPermissions = ["customers.read", "customers.write", "customers.merge", "customers.erase", "customers.export"];

const customer = (id: string, code: string, fullName: string, change: Partial<CustomerDetail> = {}): CustomerDetail => ({
  id, code, fullName,
  phoneE164: "+84912345678", email: null, zaloName: null, customerGroup: "retail", isVip: false, origin: "admin",
  acquisitionSource: "zalo_personal", referredByCustomerId: null, contactStatus: "active", noteSummary: null,
  mergedIntoCustomerId: null, erasedAt: null, createdAt: stamp, updatedAt: stamp, rowVersion: `${code}-v1`,
  stats: { hadLegacyPurchase: false, deliveredOrdersCount: 2, lifetimeValueVnd: 4_200_000, firstDeliveredAt: stamp, lastDeliveredAt: stamp, lastContactedAt: null },
  tags: [], addresses: [], interests: [],
  consents: [{ id: uid(71), channel: "zalo_personal", purpose: "marketing_new_products", status: "granted", source: "staff", capturedAt: stamp }],
  accountSummary: { hasAccount: false, status: null, phoneVerifiedAt: null, emailVerifiedAt: null, historyUnlockedAt: null, lastLoginAt: null },
  ...change
});

type Answer = (route: Route) => Promise<void>;

async function fixture(page: Page, options: { permissions?: string[]; other?: Partial<CustomerDetail>; keep?: Partial<CustomerDetail> } = {}) {
  const auth: Auth = {
    passwordChangeRequired: false,
    totpRequired: false,
    user: {
      id: uid(900), email: "owner@example.invalid", displayName: "Chủ shop thử", isActive: true, mustChangePassword: false,
      totpEnabled: true, rowVersion: "1", roles: ["owner"], permissions: options.permissions ?? allPermissions
    }
  };
  const rows: Record<string, CustomerDetail> = {
    [keepId]: customer(keepId, "KH000001", "Nguyễn Minh Quân", options.keep),
    [otherId]: customer(otherId, "KH000002", "Quân Trà", { phoneE164: "+84987654321", ...options.other })
  };
  const writes: { path: string; body: unknown }[] = [];
  const exports: string[] = [];
  let answer: Answer | undefined;
  let offline = false;
  let ordersGate: Promise<void> | undefined;
  const change = (id: string, value: Partial<CustomerDetail>) => { rows[id] = { ...rows[id]!, ...value, rowVersion: `${rows[id]!.rowVersion}+` }; };
  await page.route("**/api/v1/admin/**", async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname.slice(root.length);
    const [resource, id, action] = path.split("/");
    if (path === "auth/me") return route.fulfill({ json: auth });
    if (path === "auth/csrf") return route.fulfill({ json: { token: "fixture-csrf" } });
    if (path === "customers/search") {
      const items = Object.values(rows).map(row => ({ ...row, ...row.stats }));
      return route.fulfill({ json: { items, page: 1, pageSize: 10, totalItems: items.length } });
    }
    if (path === "orders") {
      await ordersGate;
      const order = orderData({ customerId: keepId, contactName: rows[keepId]!.fullName });
      return route.fulfill({ json: { items: [{ ...order, itemCount: 1 }], page: 1, pageSize: 20, totalItems: 1 } }).catch(() => {});
    }
    if (path === "tags") return route.fulfill({ json: [] });
    if (path === "customers") {
      const items = Object.values(rows).map(row => ({ ...row, ...row.stats }));
      return route.fulfill({ json: { items, page: 1, pageSize: 20, totalItems: items.length } });
    }
    if (resource !== "customers" || !id) return route.fulfill({ json: { items: [], page: 1, pageSize: 20, totalItems: 0 } });
    if (action === "export") {
      exports.push(id);
      return route.fulfill({ json: { exportedAt: stamp, customer: { code: rows[id]!.code, fullName: rows[id]!.fullName } } });
    }
    if (request.method() === "GET") return offline ? route.abort() : route.fulfill({ json: rows[id] });
    writes.push({ path, body: request.postDataJSON() });
    if (answer) {
      const once = answer;
      answer = undefined;
      return once(route);
    }
    if (action === "merge") {
      change(otherId, { mergedIntoCustomerId: keepId, phoneE164: null });
      return route.fulfill({ json: rows[keepId] });
    }
    if (action === "erase") {
      change(keepId, { contactStatus: "erased", fullName: "[Đã xóa]", phoneE164: null, erasedAt: stamp });
      return route.fulfill({ json: { customerId: keepId } });
    }
    change(keepId, { consents: [{ ...rows[keepId]!.consents[0]!, status: "revoked" }] });
    return route.fulfill({ json: { customerId: keepId } });
  });
  const holdOrders = () => {
    let release!: () => void;
    ordersGate = new Promise(resolve => { release = resolve; });
    return release;
  };
  return { writes, exports, change, holdOrders, answerOnce: (value: Answer) => { answer = value; }, setOffline: (value: boolean) => { offline = value; } };
}

const axe = async (page: Page) =>
  expect((await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze()).violations).toEqual([]);
const open = (page: Page) => page.goto(`/customers/${keepId}`);

async function chooseOther(page: Page) {
  await page.getByRole("button", { name: "Gộp hồ sơ trùng vào đây" }).click();
  const modal = getModal(page, "Gộp hồ sơ trùng");
  await modal.getByLabel("Tìm hồ sơ trùng cần gộp vào").fill("Quân");
  await modal.getByRole("button", { name: /Quân Trà/ }).click();
  await expect(modal.getByRole("region", { name: "Gộp vào rồi đóng lại" })).toContainText("KH000002");
  return modal;
}

for (const width of [1280, 390]) {
  test(`merging shows both profiles and needs the code of the one that closes (${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const api = await fixture(page);
    await open(page);
    const modal = await chooseOther(page);
    await expect(modal.getByRole("region", { name: "Giữ lại" })).toContainText("Nguyễn Minh Quân");
    await expect(modal.getByText("Không tách lại được sau khi gộp.")).toBeVisible();
    const submit = modal.getByRole("button", { name: "Gộp, không hoàn tác" });
    await expect(submit).toBeDisabled();
    // The code of the profile that stays is the wrong one.
    await modal.getByLabel(/Gõ mã của hồ sơ sẽ bị đóng/).fill("KH000001");
    await expect(submit).toBeDisabled();
    await axe(page);
    await modal.getByLabel(/Gõ mã của hồ sơ sẽ bị đóng/).fill("kh000002");
    await modal.getByLabel(/Gõ mã của hồ sơ sẽ bị đóng/).press("Enter");
    await expect(modal).toBeHidden();
    await expect(page.getByText("Đã gộp hồ sơ Quân Trà vào Nguyễn Minh Quân")).toBeVisible();
    expect(api.writes).toEqual([{
      path: `customers/${keepId}/merge`,
      body: { mergeCustomerId: otherId, rowVersion: "KH000001-v1", mergeRowVersion: "KH000002-v1" }
    }]);
  });

  test(`erasing says what is lost and asks for the code (${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const api = await fixture(page);
    await open(page);
    await page.getByRole("button", { name: "Xóa dữ liệu cá nhân" }).click();
    const modal = getModal(page, /Xóa dữ liệu cá nhân của Nguyễn Minh Quân/);
    await expect(modal.getByText("Không lấy lại được dữ liệu sau khi xóa.")).toBeVisible();
    await axe(page);
    const submit = modal.getByRole("button", { name: "Xóa, không hoàn tác" });
    await modal.getByLabel(/Gõ mã khách để xác nhận/).fill("KH000001");
    await submit.click();
    await expect(modal.getByText("Vui lòng nhập ít nhất 3 ký tự.")).toBeVisible();
    expect(api.writes).toHaveLength(0);
    await modal.getByLabel(/^Lý do/).fill("Khách nhắn xin xóa");
    await submit.click();
    await expect(page.getByText("Hồ sơ đã được xóa dữ liệu (ẩn danh hóa)")).toBeVisible();
    await expect(page.getByRole("button", { name: "Xóa dữ liệu cá nhân" })).toHaveCount(0);
    expect(api.writes[0]!.body).toEqual({ reason: "Khách nhắn xin xóa", requestChannel: "zalo_personal", rowVersion: "KH000001-v1" });
  });
}

test("a merge whose answer was lost is checked, not sent again", async ({ page }) => {
  const api = await fixture(page);
  await open(page);
  const modal = await chooseOther(page);
  api.answerOnce(async route => {
    api.change(otherId, { mergedIntoCustomerId: keepId });
    api.setOffline(true);
    await route.abort();
  });
  await modal.getByLabel(/Gõ mã của hồ sơ sẽ bị đóng/).fill("KH000002");
  await modal.getByRole("button", { name: "Gộp, không hoàn tác" }).click();
  await expect(modal.getByText("Chưa biết đã gộp xong chưa")).toBeVisible();
  await expect(modal.getByRole("button", { name: "Gộp, không hoàn tác" })).toHaveCount(0);
  api.setOffline(false);
  await modal.getByRole("button", { name: "Kiểm tra lại" }).click();
  await expect(page.getByText("Đã gộp hồ sơ Quân Trà vào Nguyễn Minh Quân")).toBeVisible();
  expect(api.writes).toHaveLength(1);
});

test("a changed profile must be looked at again before merging", async ({ page }) => {
  const api = await fixture(page);
  await open(page);
  const modal = await chooseOther(page);
  api.answerOnce(async route => {
    api.change(otherId, { fullName: "Quân Trà Mới" });
    await route.fulfill({ status: 409, json: { code: "concurrency_conflict" } });
  });
  await modal.getByLabel(/Gõ mã của hồ sơ sẽ bị đóng/).fill("KH000002");
  await modal.getByRole("button", { name: "Gộp, không hoàn tác" }).click();
  await expect(modal.getByText(/vừa được sửa/)).toBeVisible();
  await expect(modal.getByRole("region", { name: "Gộp vào rồi đóng lại" })).toContainText("Quân Trà Mới");
  await expect(modal.getByRole("button", { name: "Gộp, không hoàn tác" })).toBeDisabled();
});

test("two profiles with web accounts cannot be merged", async ({ page }) => {
  const account = { hasAccount: true, status: "active", phoneVerifiedAt: null, emailVerifiedAt: null, historyUnlockedAt: null, lastLoginAt: null };
  const api = await fixture(page, { keep: { accountSummary: account }, other: { accountSummary: account } });
  await open(page);
  const modal = await chooseOther(page);
  await expect(modal.getByText("Cả hai hồ sơ đều có tài khoản web nên không gộp được.")).toBeVisible();
  await expect(modal.getByRole("button", { name: "Gộp, không hoàn tác" })).toBeDisabled();
  expect(api.writes).toHaveLength(0);
});

test("erasing explains what still blocks it", async ({ page }) => {
  const api = await fixture(page);
  await open(page);
  await page.getByRole("button", { name: "Xóa dữ liệu cá nhân" }).click();
  const modal = getModal(page, /Xóa dữ liệu cá nhân của/);
  api.answerOnce(route => route.fulfill({
    status: 409,
    json: { code: "customer_erase_blocked", data: { blockingReasons: ["active_orders", "awaiting_cod_settlement"] } }
  }));
  await modal.getByLabel(/Gõ mã khách để xác nhận/).fill("KH000001");
  await modal.getByLabel(/^Lý do/).fill("Khách yêu cầu");
  await modal.getByRole("button", { name: "Xóa, không hoàn tác" }).click();
  await expect(modal.getByText("Còn đơn hàng chưa xong")).toBeInViewport();
  await expect(modal.getByText("Còn tiền thu hộ (COD) chưa đối soát")).toBeVisible();
});

test("the export is a file only: nothing stays in the browser or its log", async ({ page }) => {
  const logs: string[] = [];
  page.on("console", message => logs.push(message.text()));
  const api = await fixture(page);
  await open(page);
  await page.getByRole("button", { name: "Xuất dữ liệu của khách" }).click();
  const dialog = getModal(page, /Xuất dữ liệu của Nguyễn Minh Quân/);
  expect(api.exports).toHaveLength(0);
  const download = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "Xuất và tải về" }).dblclick();
  const file = await download;
  expect(file.suggestedFilename()).toBe("khach-hang-KH000001.json");
  expect(JSON.parse(await readFile(await file.path(), "utf8"))).toMatchObject({ customer: { fullName: "Nguyễn Minh Quân" } });
  await expect(dialog).toBeHidden();
  expect(api.exports).toEqual([keepId]);
  expect(await page.evaluate(() => [localStorage.length, sessionStorage.length])).toEqual([0, 0]);
  expect(logs.filter(text => text.includes("Nguyễn Minh Quân"))).toEqual([]);
});

test("a withdrawn consent is recorded with what the customer said", async ({ page }) => {
  const api = await fixture(page);
  await open(page);
  await page.getByRole("tab", { name: "Sở thích & đồng ý nhận tin" }).click();
  await page.getByRole("button", { name: /Ghi khách ngừng nhận: Thông tin sản phẩm mới qua Zalo cá nhân/ }).click();
  const modal = getModal(page, "Ghi thay đổi đồng ý nhận tin");
  await axe(page);
  await modal.getByRole("button", { name: "Lưu" }).click();
  await expect(modal.getByText("Vui lòng nhập ít nhất 3 ký tự.")).toBeVisible();
  await modal.getByLabel(/Khách nói khi nào/).fill("Khách nhắn Zalo ngày 20/12");
  await modal.getByRole("button", { name: "Lưu" }).click();
  await expect(modal).toBeHidden();
  await expect(page.getByText("Đã rút đồng ý")).toBeVisible();
  expect(api.writes[0]!.body).toEqual({
    channel: "zalo_personal", purpose: "marketing_new_products", status: "revoked", evidence: "Khách nhắn Zalo ngày 20/12", rowVersion: "KH000001-v1"
  });

  await page.getByRole("button", { name: "Ghi thay đổi" }).click();
  await selectCustomOption(modal, "Kênh", "email");
  await modal.getByRole("button", { name: "Hủy" }).click();
  expect(api.writes).toHaveLength(1);
});

test("a consent save without an answer is looked up instead of reported as an error", async ({ page }) => {
  const api = await fixture(page);
  await open(page);
  await page.getByRole("tab", { name: "Sở thích & đồng ý nhận tin" }).click();
  await page.getByRole("button", { name: /Ghi khách ngừng nhận: Thông tin sản phẩm mới/ }).click();
  const modal = getModal(page, "Ghi thay đổi đồng ý nhận tin");
  await modal.getByLabel(/Khách nói khi nào/).fill("Khách nhắn Zalo");

  // Nothing was saved: the result is unknown, and what was typed stays.
  api.answerOnce(route => route.abort());
  await modal.getByRole("button", { name: "Lưu" }).click();
  await expect(modal.getByText(/chưa rõ đã lưu hay chưa/)).toBeInViewport();
  await expect(page.getByText(/Failed to fetch/i)).toHaveCount(0);
  await expect(modal.getByLabel(/Khách nói khi nào/)).toHaveValue("Khách nhắn Zalo");

  // The status alone proves nothing when the record is not newer.
  api.answerOnce(async route => {
    api.change(keepId, { consents: [{ id: uid(71), channel: "zalo_personal", purpose: "marketing_new_products", status: "revoked", source: "staff", capturedAt: stamp }] });
    await route.abort();
  });
  await modal.getByRole("button", { name: "Lưu" }).click();
  await expect(modal.getByRole("button", { name: "Lưu" })).toBeEnabled();
  await expect(modal.getByText(/chưa rõ đã lưu hay chưa/)).toBeVisible();

  // Saved, only the answer was lost.
  api.answerOnce(async route => {
    api.change(keepId, { consents: [{ id: uid(72), channel: "zalo_personal", purpose: "marketing_new_products", status: "revoked", source: "staff", capturedAt: "2026-12-21T03:00:00Z" }] });
    await route.abort();
  });
  await modal.getByRole("button", { name: "Lưu" }).click();
  await expect(modal).toBeHidden();
  await expect(page.getByText("Đã ghi khách ngừng nhận tin")).toBeVisible();
  expect(api.writes).toHaveLength(3);
});

for (const lost of [false, true]) {
  test(`after erasing${lost ? " with a lost answer" : ""}, the orders screen does not show the old name`, async ({ page }) => {
    const api = await fixture(page, { permissions: [...allPermissions, "orders.read"] });
    await page.goto("/orders");
    await expect(page.getByText("Nguyễn Minh Quân").first()).toBeVisible();
    const menu = page.getByRole("navigation", { name: "Điều hướng chính" });
    const customers = menu.getByRole("link", { name: "Danh sách khách" });
    if (!(await customers.isVisible())) await menu.getByRole("button", { name: "Khách hàng" }).click();
    await customers.click();
    await page.getByRole("link", { name: "Nguyễn Minh Quân" }).first().click();
    await page.getByRole("button", { name: "Xóa dữ liệu cá nhân" }).click();
    const modal = getModal(page, /Xóa dữ liệu cá nhân của/);
    await modal.getByLabel(/^Lý do/).fill("Khách yêu cầu");
    await modal.getByLabel(/Gõ mã khách để xác nhận/).fill("KH000001");
    if (lost) {
      api.answerOnce(async route => {
        api.change(keepId, { contactStatus: "erased", fullName: "[Đã xóa]", phoneE164: null, erasedAt: stamp });
        api.setOffline(true);
        await route.abort();
      });
    }
    await modal.getByRole("button", { name: "Xóa, không hoàn tác" }).click();
    if (lost) {
      await expect(modal.getByText("Chưa biết đã xóa xong chưa")).toBeVisible();
      api.setOffline(false);
      // Closing without checking still reads the profile again.
      await modal.getByRole("button", { name: "Đóng", exact: true }).click();
    }
    await expect(page.getByText("Hồ sơ đã được xóa dữ liệu (ẩn danh hóa)")).toBeVisible();

    // The new list is held back, so anything shown now would come from the browser's memory.
    const release = api.holdOrders();
    await page.goBack();
    await page.goBack();
    await expect(page).toHaveURL(/\/orders/);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByText("Nguyễn Minh Quân")).toHaveCount(0);
    release();
    await expect(page.getByText("[Đã xóa]").first()).toBeVisible();
  });
}

test("each action needs its own permission", async ({ page }) => {
  await fixture(page, { permissions: ["customers.read", "customers.export"] });
  await open(page);
  await expect(page.getByRole("button", { name: "Xuất dữ liệu của khách" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Gộp hồ sơ trùng vào đây" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Xóa dữ liệu cá nhân" })).toHaveCount(0);
  await page.getByRole("tab", { name: "Sở thích & đồng ý nhận tin" }).click();
  await expect(page.getByRole("button", { name: "Ghi thay đổi" })).toHaveCount(0);
});
