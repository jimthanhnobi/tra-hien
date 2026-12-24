import { expect, test, type Page, type Route } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import type { Auth } from "../../src/lib/api";
import type { AuditEntry } from "../../src/lib/audit-api";
import type { OutboxMessage, SystemNotification } from "../../src/lib/system-api";
import { getModal, selectCustomOption } from "./ui-helpers";

const uid = (n: number) => `00000000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const stamp = "2026-12-20T03:00:00Z";
const root = "/api/v1/admin/";

const failed: SystemNotification = {
  id: uid(1),
  notification: { channel: "email", template: "order_shipped_customer", refType: "order", refId: uid(501) },
  status: "failed",
  error: "smtp_timeout",
  createdAt: stamp,
  sentAt: null,
  outboxMessageId: uid(101),
  outboxStatus: "dead"
};
const sent: SystemNotification = {
  ...failed,
  id: uid(2),
  notification: { channel: "telegram", template: "order_placed_shop", refType: "order", refId: uid(502) },
  status: "sent",
  error: null,
  sentAt: stamp,
  outboxMessageId: null,
  outboxStatus: null
};
const dead: OutboxMessage = {
  id: uid(102),
  type: "StorefrontInvalidate",
  occurredAt: stamp,
  availableAt: stamp,
  attempts: 10,
  status: "dead",
  lastError: "handler_failed",
  notification: null
};
const audit: AuditEntry[] = [
  {
    id: uid(201), occurredAt: stamp, actorType: "staff", actorId: uid(301), actorName: "Lan Bán Hàng", action: "update",
    entityType: "crm.customers", entityId: uid(401), entityKey: null,
    changes: [
      { field: "phone_e164", before: "[redacted]", after: "[redacted]" },
      { field: "is_vip", before: "false", after: "true" }
    ]
  },
  {
    id: uid(202), occurredAt: stamp, actorType: "system", actorId: null, actorName: null, action: "state_change",
    entityType: "sales.orders", entityId: uid(501), entityKey: null,
    changes: [{ field: "status", before: "confirmed", after: "shipping" }]
  }
];

async function fixture(page: Page, user: { roles?: string[]; permissions?: string[] } = {}) {
  const auth: Auth = {
    passwordChangeRequired: false,
    totpRequired: false,
    user: {
      id: uid(900), email: "owner@example.invalid", displayName: "Chủ shop thử", isActive: true, mustChangePassword: false,
      totpEnabled: true, rowVersion: "1", roles: user.roles ?? ["owner"], permissions: user.permissions ?? ["audit.read", "orders.read"]
    }
  };
  const state = { notifications: [failed, sent], outbox: [dead] };
  const reads: { path: string; query: URLSearchParams }[] = [];
  const retries: string[] = [];
  let answer: ((route: Route, id: string) => Promise<void>) | undefined;
  await page.route("**/api/v1/admin/**", async route => {
    const url = new URL(route.request().url());
    const path = url.pathname.slice(root.length);
    const list = (items: unknown[]) => route.fulfill({ json: { items, page: 1, pageSize: 20, totalItems: items.length } });
    if (path === "auth/me") return route.fulfill({ json: auth });
    if (path === "auth/csrf") return route.fulfill({ json: { token: "fixture-csrf" } });
    if (route.request().method() === "POST") {
      const id = path.split("/")[2]!;
      retries.push(id);
      if (answer) return answer(route, id);
      requeue(id);
      return route.fulfill({ json: { ...dead, id, status: "pending", attempts: 0, lastError: null } });
    }
    if (path.startsWith("system/") || path === "audit") reads.push({ path, query: url.searchParams });
    if (path === "system/notifications") {
      const status = url.searchParams.get("status");
      return list(state.notifications.filter(row => !status || row.status === status));
    }
    if (path === "system/outbox") return list(state.outbox.filter(row => row.status === url.searchParams.get("status")));
    if (path === "audit") return list(audit.filter(row => !url.searchParams.has("actorId") || row.actorId === url.searchParams.get("actorId")));
    return list([]);
  });
  function requeue(id: string) {
    state.notifications = state.notifications.map(row => (row.outboxMessageId === id ? { ...row, outboxStatus: "pending" } : row));
    state.outbox = state.outbox.map(row => (row.id === id ? { ...row, status: "pending" } : row));
  }
  return { reads, retries, requeue, answerWith: (value: typeof answer) => { answer = value; } };
}

const axe = async (page: Page) =>
  expect((await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze()).violations).toEqual([]);
const fits = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);

for (const width of [1280, 390]) {
  test(`a failed email is resent once even when clicked twice (${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const api = await fixture(page);
    await page.goto("/system/notifications");
    await expect(page.getByText("Báo khách đơn đang giao")).toBeVisible();
    await expect(page.getByText("Máy chủ email trả lời quá chậm.")).toBeVisible();
    await axe(page);
    await fits(page);

    const resend = page.getByRole("button", { name: "Gửi lại: Báo khách đơn đang giao" });
    await expect(resend).toHaveCount(1);
    await resend.focus();
    await page.keyboard.press("Enter");
    const dialog = getModal(page, /Gửi lại: Báo khách đơn đang giao/);
    await expect(dialog.getByText(/có thể người nhận đã nhận được/)).toBeVisible();
    await axe(page);
    await dialog.getByRole("button", { name: "Gửi lại", exact: true }).dblclick();
    await expect(page.getByText("Đã xếp hàng gửi lại")).toBeVisible();
    await expect(page.getByText("Đang chờ gửi lại")).toBeVisible();
    await expect(resend).toHaveCount(0);
    expect(api.retries).toEqual([uid(101)]);
  });

  test(`the owner reads the audit log and filters it (${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const api = await fixture(page);
    await page.goto("/system");
    await expect(page).toHaveURL(/\/system\/audit$/);
    await expect(page.getByText("Lan Bán Hàng")).toBeVisible();
    await expect(page.getByText("phone_e164: đã ẩn → đã ẩn")).toBeVisible();
    await expect(page.getByText("is_vip: không → có")).toBeVisible();
    await expect(page.getByRole("link", { name: "Đơn hàng", exact: true }).last()).toHaveAttribute("href", `/orders/${uid(501)}`);
    await axe(page);
    await fits(page);

    await selectCustomOption(page, "Lọc theo loại dữ liệu", { value: "crm.customers", search: "Khách hàng" });
    await expect.poll(() => api.reads.at(-1)?.query.get("entityType")).toBe("crm.customers");

    if (width === 390) await page.getByRole("button", { name: "Tùy chọn cho thao tác của Lan Bán Hàng" }).click();
    else await page.getByRole("row").filter({ hasText: "Lan Bán Hàng" }).click({ button: "right", position: { x: 5, y: 5 } });
    await page.getByRole("menuitem", { name: "Chỉ xem người này" }).click();
    await expect.poll(() => api.reads.at(-1)?.query.get("actorId")).toBe(uid(301));
    await expect(page.getByText("Hệ thống", { exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "Bỏ lọc người làm: Lan Bán Hàng" }).click();
    await expect.poll(() => api.reads.at(-1)?.query.has("actorId")).toBe(false);
  });
}

test("a lost answer is explained and the list shows the real state", async ({ page }) => {
  const api = await fixture(page);
  // The server did the work, the answer never arrived.
  api.answerWith(async (route, id) => { api.requeue(id); await route.abort(); });
  await page.goto("/system/outbox");
  await expect(page.getByText("Cập nhật trang bán hàng")).toBeVisible();
  await page.getByRole("button", { name: "Chạy lại: Cập nhật trang bán hàng" }).click();
  await getModal(page).getByRole("button", { name: "Chạy lại", exact: true }).click();
  await expect(page.getByText("Chưa biết lệnh gửi lại đã tới máy chủ chưa")).toBeVisible();
  await expect(page.getByText("Không có việc nào bị lỗi.")).toBeVisible();
  expect(api.retries).toHaveLength(1);
});

test("a conflict says the message was already queued", async ({ page }) => {
  const api = await fixture(page);
  api.answerWith(async (route, id) => {
    api.requeue(id);
    await route.fulfill({ status: 409, json: { code: "invalid_status_transition" } });
  });
  await page.goto("/system/notifications");
  await page.getByRole("button", { name: "Gửi lại: Báo khách đơn đang giao" }).click();
  await getModal(page).getByRole("button", { name: "Gửi lại", exact: true }).click();
  await expect(page.getByText("Mục này không cần gửi lại nữa")).toBeVisible();
  await expect(page.getByText("Đang chờ gửi lại")).toBeVisible();
});

test("an error can be retried and an empty list says so", async ({ page }) => {
  await fixture(page);
  let broken = true;
  await page.route("**/api/v1/admin/system/notifications**", route =>
    broken
      ? route.fulfill({ status: 500, json: { code: "server_error" } })
      : route.fulfill({ json: { items: [], page: 1, pageSize: 20, totalItems: 0 } }));
  await page.goto("/system/notifications");
  const retry = page.getByRole("button", { name: "Thử tải lại" });
  await expect(retry).toBeVisible();
  broken = false;
  await retry.click();
  await expect(page.getByText("Chưa có thông báo nào được gửi.")).toBeVisible();
});

for (const path of ["audit", "notifications", "outbox"]) {
  test(`staff without the right to it get 403 on /system/${path} and no request is sent`, async ({ page }) => {
    // `audit.read` alone opens the audit log but not the delivery screens, which are for the owner role.
    const permissions = path === "audit" ? ["orders.read"] : ["orders.read", "audit.read"];
    const api = await fixture(page, { roles: ["sales"], permissions });
    await page.goto(`/system/${path}`);
    await expect(page.getByRole("heading", { name: "Bạn chưa có quyền truy cập" })).toBeVisible();
    expect(api.reads).toHaveLength(0);
  });
}

test("a refusal from the server closes the screen", async ({ page }) => {
  await fixture(page);
  await page.route("**/api/v1/admin/audit**", route => route.fulfill({ status: 403, json: { code: "forbidden" } }));
  await page.goto("/system/audit");
  await expect(page.getByRole("heading", { name: "Bạn chưa có quyền truy cập" })).toBeVisible();
});
