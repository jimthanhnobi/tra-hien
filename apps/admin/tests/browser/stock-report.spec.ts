import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import type { components } from "@teapremium/api-client";
import { getVietnamToday } from "../../src/lib/finance-utils";

type Schemas = components["schemas"];
const id = (n: number) => `00000000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const teapots = id(301);
const today = getVietnamToday();

const figures: Schemas["StockFigures"] = {
  openingQuantity: 10, openingValueVnd: 3_000_000, receivedQuantity: 11, receivedVnd: 2_274_260, receivedCny: 623,
  openingImportQuantity: 0, openingImportVnd: 0, soldQuantity: 4, soldCostVnd: 1_286_732, replacementQuantity: 0, returnedQuantity: 1, returnedVnd: 321_683,
  damagedQuantity: 1, damagedVnd: 74_835, surplusQuantity: 0, surplusVnd: 0, shortageQuantity: 2, shortageVnd: 149_670, revaluationVnd: 6,
  closingQuantity: 15, closingValueVnd: 4_084_712, missingCostCount: 1
};

function item(name: string, extra: Partial<Schemas["StockReportItem"]> = {}): Schemas["StockReportItem"] {
  return {
    id: id(101), name, variantName: null, sku: "ATS-TAYTHI-LN-200", productId: id(201), typeName: "Ấm trà", categoryName: "Ấm tử sa", variantCount: 1, figures,
    avgCostVnd: 321_683, priceVnd: 1_000_000, marginVnd: 678_317, marginPercent: 67.8, expectedProfitVnd: 1, lastPurchaseAt: "2026-12-02T03:00:00Z",
    lastPurchaseVnd: 365_050, lastPurchaseCny: 100, lastPurchaseRate: 3650.5, ...extra
  };
}

async function open(page: Page, path: string, permissions = ["inventory.read", "inventory.write", "costs.read", "catalog.read"]) {
  const calls: URL[] = [];
  const saved: Record<string, unknown>[] = [];
  let mismatches = 0;
  await page.route("**/api/v1/admin/**", async route => {
    const url = new URL(route.request().url());
    const name = url.pathname.replace("/api/v1/admin/", "");
    calls.push(url);
    const page1 = (items: unknown[]) => ({ items, page: 1, pageSize: 20, totalItems: items.length });
    const answers: Record<string, () => unknown> = {
      "auth/me": () => ({
        passwordChangeRequired: false, totpRequired: false,
        user: { id: id(901), email: "report-test@example.invalid", displayName: "Người thử", isActive: true, mustChangePassword: false, totpEnabled: true, roles: ["owner"], rowVersion: "v1", permissions }
      }),
      "auth/csrf": () => ({ token: "csrf" }),
      "product-types": () => page1([{ id: teapots, code: "AM", name: "Ấm trà", isActive: true, sortOrder: 0, skuPrefix: "AM", description: null, googleProductCategory: null, rowVersion: "t", createdAt: "", updatedAt: "" }]),
      categories: () => page1([]),
      "inventory/report": (): Schemas["StockReportView"] => {
        const view = url.searchParams.get("view") ?? "product";
        return {
          period: url.searchParams.get("period") ?? "month", from: "2026-12-01", to: "2027-01-01", previousFrom: "2026-11-01", isOpen: true, generatedAt: "2026-12-25T03:00:00Z",
          current: figures, previous: { ...figures, closingValueVnd: 3_000_000 }, view,
          steps: Array.from({ length: 31 }, (_, day) => ({
            from: `2026-12-${String(day + 1).padStart(2, "0")}`, to: day === 30 ? "2027-01-01" : `2026-12-${String(day + 2).padStart(2, "0")}`,
            receivedQuantity: day === 1 ? 11 : 0, soldQuantity: day === 2 ? 4 : 0, closingQuantity: day < 25 ? 15 : null, closingValueVnd: day < 25 ? 4_084_712 : null
          })),
          items: page1(view === "product" ? [item("Ấm Tây Thi"), item("Chén men", { id: id(102), sku: "CH-1", avgCostVnd: null, priceVnd: null, marginVnd: null, marginPercent: null, lastPurchaseVnd: null, lastPurchaseCny: null, lastPurchaseRate: null })]
            : [item("Ấm trà", { id: teapots, sku: null, productId: null, variantCount: 12 })]) as Schemas["CatalogPageOfStockReportItem"],
          mismatchTotal: mismatches, mismatches: mismatches ? [{ variantId: id(103), sku: "CH-9", productName: "Chén lệch", variantName: null, kind: "quantity", onHand: 4, ledgerQuantity: 3 }] : []
        };
      },
      "inventory/report/discrepancies": () => page1([{
        id: id(701), occurredAt: "2026-12-03T03:00:00Z", kind: "stocktake", variantId: id(101), sku: "ATS-TAYTHI-LN-200", productName: "Ấm Tây Thi", variantName: null, stocktakeId: id(501),
        stocktakeCode: "KK-261203-001", systemQuantity: 5, countedQuantity: 3, delta: -2, unitCostVnd: 74_835, valueVnd: -149_670, reason: "Thiếu hai cái", actorName: "Bố"
      }]),
      "receipts/latest-exchange-rate": () => ({ exchangeRate: 3650.5, receiptCode: "PN-261201-001", createdAt: "2026-12-01T03:00:00Z" }),
      "inventory": () => page1([{ variantId: id(101), productId: id(201), productTypeId: teapots, productName: "Ấm Tây Thi", variantName: null, sku: "ATS-TAYTHI-LN-200", availability: "in_stock", onHand: 5, reserved: 0, available: 5, lowStock: false, avgCostVnd: 321_683,
        lastPurchase: { occurredAt: "2026-12-02T03:00:00Z", unitCostVnd: 365_050, unitCostCny: 100, exchangeRate: 3650.5 } }]),
      "inventory/summary": () => ({ stockedVariantCount: 1, onHand: 5, reserved: 0, available: 5, costValueVnd: 1, missingCostVariantCount: 0, listValueVnd: 1, missingPriceVariantCount: 0 }),
      "inventory/alerts": () => ({ checkedAt: "2026-12-25T03:00:00Z", deadAlertOutboxCount: 0, lowStockTotal: 0, lowStockItems: [], mismatchTotal: 0, mismatches: [] }),
      [`inventory/${id(101)}/purchase-prices`]: () => page1([{ movementId: id(601), movementType: "receipt", occurredAt: "2026-12-02T03:00:00Z", receiptId: id(401), receiptCode: "PN-261202-001", supplierName: "Nghi Hưng", quantity: 5,
        unitCostVnd: 365_050, unitCostCny: 100, exchangeRate: 3650.5, correctedUnitCostVnd: 370_000, correctedUnitCostCny: null, correctedExchangeRate: null }])
    };
    if (name === "inventory/report/export") {
      await route.fulfill({ status: 200, contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", headers: { "content-disposition": 'attachment; filename="bao-cao-kho_2026-12-01_2026-12-31.xlsx"' }, body: "xlsx" });
    } else if (name === "receipts" && route.request().method() === "POST") {
      saved.push(route.request().postDataJSON() as Record<string, unknown>);
      await route.fulfill({ status: 400, contentType: "application/problem+json", body: JSON.stringify({ code: "validation_failed", status: 400 }) });
    } else if (answers[name]) await route.fulfill({ json: answers[name]() });
    else await route.fulfill({ status: 404, contentType: "application/problem+json", body: JSON.stringify({ code: "not_found", status: 404 }) });
  });
  await page.goto(path);
  return { calls, saved, breakLedger: () => { mismatches = 1; }, reports: () => calls.filter(url => url.pathname.endsWith("/inventory/report")) };
}

test("báo cáo kho: đổi kỳ, xem theo nhóm, tồn lệch, xuất Excel", async ({ page }) => {
  const fx = await open(page, "/inventory/reports");
  await expect(page.getByRole("tab", { name: "Báo cáo" }).or(page.getByRole("link", { name: "Báo cáo" })).first()).toBeVisible();
  const totals = page.getByLabel("Số tổng của kỳ");
  await expect(totals).toContainText("4.084.712 đ");
  await expect(totals).toContainText("tăng 36,2%");
  await expect(totals).toContainText("623 tệ");
  await expect(totals).toContainText("Thừa 0 cái, thiếu 2 cái");
  const row = page.getByRole("row", { name: /Ấm Tây Thi/ });
  await expect(row).toContainText("100 tệ × 3.650,5");
  await expect(row).toContainText("Lãi 678.317 đ (67,8%)");
  await expect(page.getByRole("row", { name: /Chén men/ })).toContainText("Thiếu giá vốn");
  await expect(page.getByRole("button", { name: /Ngày 02\/12\/2026: nhập 11 cái, bán 0 cái/ })).toBeVisible();
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations).toEqual([]);

  await page.getByRole("tab", { name: "Quý", exact: true }).click();
  await expect.poll(() => fx.reports().at(-1)!.searchParams.get("period")).toBe("quarter");
  await expect(page.getByText(`Quý ${Math.ceil(today.month / 3)}/${today.year}`)).toBeVisible();
  await expect(page.getByRole("button", { name: "Kỳ sau" })).toBeDisabled();
  await page.getByRole("button", { name: "Kỳ trước" }).click();
  await expect(page.getByRole("button", { name: "Kỳ sau" })).toBeEnabled();
  await page.reload();
  await expect(page.getByRole("tab", { name: "Quý", exact: true })).toHaveAttribute("aria-selected", "true");

  await page.getByRole("tab", { name: "Theo loại" }).click();
  await page.getByRole("button", { name: "Xem sản phẩm trong Ấm trà" }).click();
  await expect.poll(() => [fx.reports().at(-1)!.searchParams.get("typeId"), fx.reports().at(-1)!.searchParams.get("view")]).toEqual([teapots, "product"]);

  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: "Xuất Excel" }).click();
  expect((await downloading).suggestedFilename()).toBe("bao-cao-kho_2026-12-01_2026-12-31.xlsx");
  const exported = fx.calls.find(url => url.pathname.endsWith("/report/export"))!;
  expect([exported.searchParams.get("period"), exported.searchParams.get("typeId")]).toEqual(["quarter", teapots]);

  await page.getByRole("tab", { name: "Tồn lệch" }).click();
  const difference = page.getByRole("row", { name: /Thiếu hai cái/ });
  await expect(difference).toContainText("5 → 3");
  await expect(difference).toContainText("Bố");
  await expect(difference.getByRole("link", { name: "Kiểm kê KK-261203-001" })).toHaveAttribute("href", `/inventory/stocktakes/${id(501)}`);
  await expect(totals).toBeVisible();

  fx.breakLedger();
  await page.reload();
  await expect(page.getByRole("alert").filter({ hasText: "sổ kho không khớp" })).toContainText("tồn hệ thống 4, cộng sổ kho 3");
});

test("báo cáo kho vừa màn hình điện thoại và ẩn với người không được xem giá vốn", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, "/inventory/reports");
  await expect(page.getByLabel("Số tổng của kỳ")).toBeVisible();
  await expect(page.getByText("Giá nhập gần nhất").first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations).toEqual([]);

  await page.unrouteAll();
  const fx = await open(page, "/inventory/reports", ["inventory.read", "inventory.write"]);
  await expect(page.getByRole("heading", { name: /không có quyền|quyền truy cập/i }).first()).toBeVisible();
  expect(fx.reports()).toHaveLength(0);
  await page.goto("/inventory");
  await expect(page.getByRole("link", { name: "Phiếu nhập" }).first()).toBeVisible();
  await expect(page.getByRole("link", { name: "Báo cáo", exact: true }).and(page.locator('[href="/inventory/reports"]'))).toHaveCount(0);
  await expect(page.getByText("Giá nhập gần nhất")).toHaveCount(0);
});

test("phiếu nhập tệ: gợi ý tỷ giá lần trước, tính ngay, cảnh báo lệch và gửi giá tệ", async ({ page }) => {
  const fx = await open(page, `/inventory/receipts/new?variantId=${id(101)}`);
  const rate = page.getByLabel(/Tỷ giá \(đồng cho 1 tệ\)/);
  await expect(rate).toHaveValue("3650,5");
  await expect(page.getByText(/Lần trước: 3.650,5 \(phiếu PN-261201-001\)/)).toBeVisible();
  await page.getByLabel(/Giá nhập \(tệ\)/).fill("128,55");
  await page.getByLabel(/Số lượng/).fill("2");
  const line = page.getByRole("listitem").filter({ hasText: "Thành tiền" });
  await expect(line).toContainText("938.544 đ");
  await expect(line).toContainText("257,1 tệ · mỗi cái 469.272 đ");
  await expect(page.getByLabel("Tổng kết và thao tác")).toContainText("257,1 tệ");

  await rate.fill("4650");
  await expect(line).toContainText("mỗi cái 597.758 đ");
  await expect(page.getByText(/Cao hơn lần trước 27,4%/)).toBeVisible();
  await rate.fill("465");
  await page.getByRole("button", { name: "Tạo phiếu nhập nháp" }).click();
  await expect(page.getByText(/Tỷ giá phải từ 1.000 đến 10.000/)).toBeVisible();
  expect(fx.saved).toHaveLength(0);
  await rate.fill("4650");
  await page.getByRole("button", { name: "Tạo phiếu nhập nháp" }).click();
  await expect.poll(() => fx.saved).toHaveLength(1);
  expect(fx.saved[0]).toMatchObject({ currency: "CNY", exchangeRate: 4650, lines: [{ variantId: id(101), quantity: 2, unitCostCny: 128.55 }] });
});

test("danh sách tồn hiện giá nhập gần nhất và mở lịch sử giá nhập", async ({ page }) => {
  await open(page, "/inventory");
  await page.getByRole("button", { name: "Lịch sử giá nhập ATS-TAYTHI-LN-200" }).click();
  const dialog = page.getByRole("dialog", { name: "Lịch sử giá nhập" });
  await expect(dialog).toContainText("Phiếu PN-261202-001 · Nghi Hưng");
  await expect(dialog).toContainText("100 tệ × 3.650,5");
  await expect(dialog).toContainText("Đã sửa thành 370.000 đ");
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations).toEqual([]);
});
