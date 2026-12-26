import { expect, test, type Page } from "@playwright/test";
import type { Auth } from "../../src/lib/api";
import type { DashboardView } from "../../src/lib/dashboard-api";
import type { PnlReportView } from "../../src/lib/finance-api";
import { watchContentSecurityPolicy } from "./csp-helpers";

const session: Auth = { passwordChangeRequired: false, totpRequired: false, user: {
  id: "00000000-0000-7000-8000-000000000001", email: "owner@example.invalid", displayName: "Chủ shop", isActive: true,
  mustChangePassword: false, totpEnabled: true, roles: ["owner"], rowVersion: "fixture",
  permissions: ["catalog.read", "catalog.write", "catalog.publish", "pricing.write", "inventory.read", "inventory.write", "costs.read",
    "orders.read", "orders.write", "payments.write", "refunds.write", "customers.read", "customers.write", "marketing.write",
    "content.write", "content.publish", "finance.read", "settings.write", "staff.manage", "audit.read"]
} };

// Screens that do not start from a list.
const dashboard: DashboardView = {
  generatedAtUtc: "2026-11-15T03:00:00Z", vietnamDate: "2026-11-15", orders: null, payments: null, inventory: null,
  customerCare: null, monthlyRevenue: null, operations: null
};
const pnl: PnlReportView = {
  fromDate: "2026-11-01", toDate: "2026-12-01", generatedAtUtc: "2026-11-15T03:00:00Z", includeBackfilled: false, deliveredOrdersCount: 0,
  grossMerchandiseVnd: 0, shippingFeeRevenueVnd: 0, refundsVnd: 0, netRevenueVnd: 0, soldCogsVnd: 0, returnRestockCogsVnd: 0, cogsVnd: 0,
  grossProfitVnd: 0, operatingCostVnd: 0, contributionMargin1Vnd: 0, marketingExpenseVnd: 0, contributionMargin2Vnd: 0,
  fixedAndOtherExpenseVnd: 0, netProfitVnd: 0,
  operatingCostBreakdown: { shipmentShippingCostVnd: 0, shipmentReturnCostVnd: 0, codSettlementFeesVnd: 0, replacementOutCostVnd: 0,
    replacementReturnedCostVnd: 0, damageMovementCostVnd: 0, adjustmentStocktakeNetCostVnd: 0, lostShipmentNetCostVnd: 0, costCorrectionNetVnd: 0, operatingExpensesVnd: 0 },
  completeness: { isComplete: true, missingOrderLineCostCount: 0, missingMovementCostCount: 0, missingShippingCostCount: 0,
    unsettledCodOrdersCount: 0, staleShippingOrdersCount: 0, unreturnedFailedShipmentsCount: 0, warningMessage: null, warnings: [] }
};
const replies: Record<string, unknown> = {
  "auth/me": session, "auth/csrf": { token: "csrf" }, dashboard, tags: [], "reports/pnl": pnl,
  "seo/audit": { ranAt: "2026-11-15T03:00:00Z", siteIndexable: true, items: [],
    summary: { totalErrors: 0, totalWarnings: 0, auditedPages: 0, errorsByCode: {}, warningsByCode: {} } },
  "settings/site": { group: "site", version: "1", values: { "site.name": "Trà thử" } }
};

// Lists are empty: these tests are about the page itself, the other suites cover the data.
async function signedIn(page: Page) {
  await page.route("**/api/v1/admin/**", route => {
    const path = new URL(route.request().url()).pathname.replace("/api/v1/admin/", "");
    return route.fulfill({ json: replies[path] ?? { items: [], page: 1, pageSize: 20, totalItems: 0 } });
  });
}

const directive = (policy: string, name: string) => policy.split("; ").find(x => x.startsWith(name + " "));

test("mỗi trang có chính sách nội dung riêng cho lần tải đó", async ({ request }) => {
  const [first, second, missing] = await Promise.all(["/login", "/login", "/khong-co"].map(async path => {
    const response = await request.get(path);
    return { html: await response.text(), policy: response.headers()["content-security-policy"] ?? "" };
  }));
  for (const { html, policy } of [first!, second!, missing!]) {
    const scripts = directive(policy, "script-src")!;
    expect(scripts).not.toMatch(/unsafe-inline|unsafe-eval|https?:/);
    const nonce = /'nonce-([^']+)'/.exec(scripts)![1]!;
    const tags = html.match(/<script\b[^>]*>/g) ?? [];
    expect(tags.length).toBeGreaterThan(0);
    for (const tag of tags) expect(tag).toContain(`nonce="${nonce}"`);
    for (const rule of ["object-src 'none'", "base-uri 'none'", "frame-ancestors 'none'", "form-action 'self'"]) expect(policy).toContain(rule);
  }
  expect(directive(first!.policy, "script-src")).not.toBe(directive(second!.policy, "script-src"));
});

test("trình duyệt chỉ chạy script của trang và chỉ kết nối nơi cần dùng", async ({ page }) => {
  await signedIn(page);
  await page.route("https://*.example.invalid/**", route => route.fulfill({ headers: { "access-control-allow-origin": "*" }, body: "ok" }));
  await page.route("https://fixture.r2.cloudflarestorage.com/**", route => route.fulfill({ headers: { "access-control-allow-origin": "*" }, body: "ok" }));
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Chào Chủ shop," })).toBeVisible();

  const result = await page.evaluate(async () => {
    const holder = document.createElement("div");
    holder.innerHTML = '<button onclick="window.fixtureRan = true">Thử</button>';
    document.body.append(holder);
    holder.querySelector("button")!.click();
    const reaches = (url: string) => fetch(url).then(() => true, () => false);
    return {
      inline: "fixtureRan" in window,
      storage: await reaches("https://fixture.r2.cloudflarestorage.com/file"),
      elsewhere: await reaches("https://other.example.invalid/file")
    };
  });
  expect(result).toEqual({ inline: false, storage: true, elsewhere: false });
});

for (const width of [390, 1280]) {
  test(`các màn hình chính mở được với chính sách nội dung ở ${width}px`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width, height: 900 });
    const check = watchContentSecurityPolicy(page);
    await signedIn(page);
    for (const path of ["/", "/orders", "/orders/new", "/orders/settlements", "/catalog/products", "/catalog/products/new", "/catalog/categories",
      "/inventory", "/inventory/receipts/new", "/customers", "/customers/new", "/marketing", "/content", "/seo", "/finance", "/settings", "/staff"]) {
      await page.goto(path);
      // The shell appears only after the scripts of the page have run.
      await expect(page.getByRole("navigation").first(), path).toBeAttached();
      await expect(page.locator("#main-content, main").first(), path).toBeVisible();
      await page.waitForLoadState("networkidle");
      await expect(page.getByRole("heading", { name: "Không thể hiển thị trang" }), path).toHaveCount(0);
    }
    check();
  });
}
