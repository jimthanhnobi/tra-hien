import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import type { Auth } from "../../src/lib/api";
import type { DashboardView } from "../../src/lib/dashboard-api";

const ownerAuth: Auth = {
  passwordChangeRequired: false,
  totpRequired: false,
  user: {
    id: "00000000-0000-7000-8000-000000000010",
    email: "owner-dashboard@example.invalid",
    displayName: "Minh An",
    isActive: true,
    mustChangePassword: false,
    totpEnabled: true,
    roles: ["owner"],
    rowVersion: "v1",
    permissions: [
      "catalog.read", "inventory.read", "inventory.write", "orders.read", "orders.write",
      "payments.write", "customers.read", "content.write", "finance.read", "staff.manage"
    ]
  }
};

const salesAuth: Auth = {
  passwordChangeRequired: false,
  totpRequired: false,
  user: {
    id: "00000000-0000-7000-8000-000000000011",
    email: "sales-dashboard@example.invalid",
    displayName: "Lan Anh",
    isActive: true,
    mustChangePassword: false,
    totpEnabled: true,
    roles: ["sales"],
    rowVersion: "v1",
    permissions: ["catalog.read", "inventory.read", "orders.read", "orders.write", "payments.write", "customers.read"]
  }
};

const contentAuth: Auth = {
  passwordChangeRequired: false,
  totpRequired: false,
  user: {
    id: "00000000-0000-7000-8000-000000000012",
    email: "content-dashboard@example.invalid",
    displayName: "Thu Hà",
    isActive: true,
    mustChangePassword: false,
    totpEnabled: true,
    roles: ["content"],
    rowVersion: "v1",
    permissions: ["catalog.read", "inventory.read", "content.write"]
  }
};

function buildPayload(auth: Auth, overrides: Partial<DashboardView> = {}): DashboardView {
  const perms = new Set(auth.user.permissions);
  const hasFinance = perms.has("finance.read");
  const hasPayments = perms.has("orders.read") || perms.has("payments.write");
  return {
    generatedAtUtc: "2026-11-15T03:00:00Z",
    vietnamDate: "2026-11-15",
    orders: perms.has("orders.read")
      ? { pendingConfirmationOrders: 4, confirmedOrders: 3, awaitingBankTransferOrders: 2, needsRefundOrders: 1 }
      : null,
    payments: hasPayments
      ? {
          unsettledCodCount: 5,
          unsettledCodAmountVnd: hasFinance ? 2_500_000 : null,
          awaitingBankTransferAmountVnd: hasFinance ? 900_000 : null
        }
      : null,
    inventory: perms.has("inventory.read") && perms.has("inventory.write")
      ? { lowStockCount: 6, inventoryMismatchCount: 1 }
      : null,
    customerCare: perms.has("customers.read")
      ? { followUpsDueTodayCount: 7 }
      : null,
    monthlyRevenue: hasFinance
      ? {
          month: "2026-11",
          fromDateVn: "2026-11-01",
          toDateVn: "2026-11-30",
          deliveredOrdersCount: 12,
          grossMerchandiseVnd: 15_000_000,
          shippingFeeVnd: 350_000,
          refundsVnd: 500_000,
          netRevenueVnd: 14_850_000
        }
      : null,
    operations: perms.has("staff.manage")
      ? { deadOutboxCount: 2 }
      : null,
    ...overrides
  };
}

async function mockDashboardBackend(
  page: Page,
  auth: Auth,
  options: { failFirst?: boolean; onSecondPayload?: DashboardView } = {}
) {
  let dashboardCalls = 0;
  const orderListQueries: string[] = [];
  const settlementQueries: string[] = [];

  await page.route("**/api/v1/**", async route => {
    const request = route.request();
    const url = new URL(request.url());
    const pathname = url.pathname;
    const json = (value: unknown, status = 200) =>
      route.fulfill({ status, json: value, headers: { "Cache-Control": "no-store" } });

    if (pathname === "/api/v1/admin/auth/me") return json(auth);
    if (pathname === "/api/v1/admin/auth/csrf") return json({ token: "csrf-dash" });
    if (pathname === "/api/v1/admin/dashboard") {
      dashboardCalls += 1;
      if (options.failFirst && dashboardCalls === 1) {
        return json({ code: "service_unavailable", title: "Hệ thống đang bận" }, 503);
      }
      if (dashboardCalls >= 2 && options.onSecondPayload) {
        return json(options.onSecondPayload);
      }
      return json(buildPayload(auth));
    }
    if (pathname === "/api/v1/admin/orders") {
      orderListQueries.push(url.search);
      return json({ items: [], page: 1, pageSize: 20, totalItems: 0 });
    }
    if (pathname === "/api/v1/admin/payments/awaiting") {
      settlementQueries.push(url.search);
      return json({ type: url.searchParams.get("type") ?? "cod", page: 1, pageSize: 20, totalItems: 0, totalAmountVnd: 0, bankTransferItems: [], codItems: [] });
    }
    if (pathname === "/api/v1/admin/inventory") {
      return json({ items: [], page: 1, pageSize: 20, totalItems: 0 });
    }
    if (pathname === "/api/v1/admin/inventory/alerts") {
      return json({ checkedAt: "2026-11-15T03:00:00Z", deadAlertOutboxCount: 0, lowStockTotal: 0, lowStockItems: [], mismatchTotal: 0, mismatches: [] });
    }
    if (pathname === "/api/v1/admin/product-types") {
      return json({ items: [], page: 1, pageSize: 100, totalItems: 0 });
    }
    if (pathname === "/api/v1/admin/follow-ups") {
      return json({ items: [], page: 1, pageSize: 20, totalItems: 0 });
    }
    return json({ code: "not_found" }, 404);
  });

  return {
    get dashboardCalls() { return dashboardCalls; },
    orderListQueries,
    settlementQueries
  };
}

test("owner sees all permission-scoped KPIs, VND monthly revenue, inventory alerts, follow-ups and dead outbox", async ({ page }) => {
  await mockDashboardBackend(page, ownerAuth);
  await page.goto("/");

  await expect(page.getByRole("heading", { name: "Chào Minh An," })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Đơn hàng và thanh toán" })).toBeVisible();
  await expect(page.getByRole("link", { name: /Đơn chờ xác nhận 4/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /Đơn chờ đóng gói \/ giao 3/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /Đơn chờ chuyển khoản 2.*900\.000 ₫/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /Đơn cần hoàn tiền 1/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /COD chờ đối soát 5.*2\.500\.000 ₫/ })).toBeVisible();

  await expect(page.getByRole("heading", { name: "Doanh thu Tháng 11/2026" })).toBeVisible();
  await expect(page.getByText("14.850.000 ₫", { exact: true })).toBeVisible();
  await expect(page.getByText("15.000.000 ₫", { exact: true })).toBeVisible();
  await expect(page.getByText("350.000 ₫", { exact: true })).toBeVisible();
  await expect(page.getByText("500.000 ₫", { exact: true })).toBeVisible();

  await expect(page.getByRole("link", { name: /Biến thể tồn kho thấp 6/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /Lệch đối soát kho 1/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /Hẹn chăm sóc hôm nay 7/ })).toBeVisible();
  await expect(page.getByLabel("Thông báo hệ thống gửi lỗi")).toContainText("2");
});

test("sales without finance.read or inventory.write sees operational counts only with zero VND or stock alert leakage", async ({ page }) => {
  await mockDashboardBackend(page, salesAuth);
  await page.goto("/");

  await expect(page.getByRole("heading", { name: "Chào Lan Anh," })).toBeVisible();
  await expect(page.getByRole("link", { name: /Đơn chờ xác nhận 4/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /COD chờ đối soát 5/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /Hẹn chăm sóc hôm nay 7/ })).toBeVisible();

  // Zero VND values, zero monthly revenue, zero inventory alerts, zero dead outbox
  await expect(page.getByText(/₫/)).toHaveCount(0);
  await expect(page.getByRole("heading", { name: /Doanh thu Tháng/ })).toHaveCount(0);
  await expect(page.getByText("Biến thể tồn kho thấp")).toHaveCount(0);
  await expect(page.getByText("Lệch đối soát kho")).toHaveCount(0);
  await expect(page.getByText("Sự cố hệ thống (Outbox dead)")).toHaveCount(0);
});

test("content role sees neutral scope note and workspace links only without fabricated zeroes", async ({ page }) => {
  await mockDashboardBackend(page, contentAuth);
  await page.goto("/");

  await expect(page.getByRole("heading", { name: "Chào Thu Hà," })).toBeVisible();
  await expect(page.getByText(/Không có chỉ số vận hành hiển thị theo quyền hiện tại/)).toBeVisible();
  await expect(page.getByRole("heading", { name: "Đơn hàng và thanh toán" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: /Doanh thu Tháng/ })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Kho hàng, chăm sóc và vận hành" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Nội dung Bài viết, trang, tác giả và chuyển hướng" })).toBeVisible();
});

test("manual refresh refetches dashboard and updates counts; 503 error supports retry without hiding workspace", async ({ page }) => {
  const second = buildPayload(ownerAuth, {
    generatedAtUtc: "2026-11-15T03:05:00Z",
    orders: { pendingConfirmationOrders: 9, confirmedOrders: 3, awaitingBankTransferOrders: 2, needsRefundOrders: 1 }
  });
  const backend = await mockDashboardBackend(page, ownerAuth, { failFirst: true, onSecondPayload: second });
  await page.goto("/");

  await expect(page.getByRole("heading", { name: "Chào Minh An," })).toBeVisible();
  await expect(page.getByRole("button", { name: "Thử lại" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Khu vực làm việc" })).toBeVisible();

  await page.getByRole("button", { name: "Thử lại" }).click();
  await expect(page.getByRole("link", { name: /Đơn chờ xác nhận 9/ })).toBeVisible();
  expect(backend.dashboardCalls).toBe(2);

  await page.getByRole("button", { name: "Làm mới" }).click();
  await expect.poll(() => backend.dashboardCalls).toBe(3);
});

test("dashboard KPI deep links pre-filter orders and settlements while dropping any q query param", async ({ page }) => {
  const backend = await mockDashboardBackend(page, ownerAuth);
  await page.goto("/");

  await page.getByRole("link", { name: /Đơn chờ xác nhận 4/ }).click();
  await expect(page).toHaveURL(/\/orders\?status=pending$/);
  await expect.poll(() => backend.orderListQueries.some(s => s.includes("status=pending"))).toBe(true);
  await expect(page.getByRole("button", { name: "Chờ xác nhận", exact: true })).toHaveAttribute("aria-pressed", "true");

  await page.goto("/");
  await page.getByRole("link", { name: /Đơn cần hoàn tiền 1/ }).click();
  await expect(page).toHaveURL(/\/orders\?flag=needs_refund$/);
  await expect.poll(() => backend.orderListQueries.some(s => s.includes("flag=needs_refund"))).toBe(true);
  await expect(page.getByText("Đang lọc: Cần hoàn tiền")).toBeVisible();

  // Direct URL with PII-like `q` must never forward `q` to GET /api/v1/admin/orders.
  await page.goto("/orders?flag=needs_refund&q=0912345678");
  await expect(page.getByText("Đang lọc: Cần hoàn tiền")).toBeVisible();
  expect(backend.orderListQueries.every(s => !new URLSearchParams(s).has("q"))).toBe(true);

  await page.goto("/");
  await page.getByRole("link", { name: /Đơn chờ chuyển khoản 2/ }).click();
  await expect(page).toHaveURL(/\/orders\/settlements\?type=bank_transfer$/);
  await expect.poll(() => backend.settlementQueries.some(s => s.includes("type=bank_transfer"))).toBe(true);

  await page.goto("/");
  await page.getByRole("link", { name: /Biến thể tồn kho thấp 6/ }).click();
  await expect(page).toHaveURL(/\/inventory$/);

  await page.goto("/");
  await page.getByRole("link", { name: /Hẹn chăm sóc hôm nay 7/ }).click();
  await expect(page).toHaveURL(/\/customers\/follow-ups$/);
});

for (const viewport of [
  { width: 1440, height: 900 },
  { width: 768, height: 1024 },
  { width: 390, height: 844 }
]) {
  test(`dashboard passes WCAG 2.1 AA axe and has zero horizontal overflow at ${viewport.width}x${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await mockDashboardBackend(page, ownerAuth);
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Doanh thu Tháng 11/2026" })).toBeVisible();

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    expect(overflow).toBe(false);

    const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
    expect(axe.violations).toEqual([]);
  });
}

test("the overview refreshes by itself every minute", async ({ page }) => {
  await page.clock.install();
  const backend = await mockDashboardBackend(page, ownerAuth, {
    onSecondPayload: { ...buildPayload(ownerAuth), orders: { ...buildPayload(ownerAuth).orders!, pendingConfirmationOrders: 9 } }
  });
  await page.goto("/");
  await expect(page.getByRole("link", { name: /Đơn chờ xác nhận 4/ })).toBeVisible();
  expect(backend.dashboardCalls).toBe(1);
  await page.clock.fastForward(61_000);
  await expect(page.getByRole("link", { name: /Đơn chờ xác nhận 9/ })).toBeVisible();
});
