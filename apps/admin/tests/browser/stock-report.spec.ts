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

type Line = { variantId: string; quantity: number; unitCostVnd?: number; unitCostCny?: number };

/** A saved draft the way the server answers it, prices worked out from yuan. */
function draftView(body: Record<string, unknown>, before?: Record<string, unknown>): Record<string, unknown> {
  const old = before?.document as { currency?: string; exchangeRate?: number } | undefined;
  const currency = (body.currency ?? old?.currency ?? "VND") as string;
  const exchangeRate = currency === "CNY" ? ((body.exchangeRate ?? old?.exchangeRate) as number) : undefined;
  return {
    document: { id: id(401), code: "PN-261225-009", status: "draft", supplierName: null, note: null, receivedAt: null, postedAt: null, postedBy: null, createdAt: "2026-12-25T03:00:00Z", createdBy: id(901), rowVersion: `v${Math.random()}`, currency, exchangeRate },
    lines: (body.lines as Line[]).map(line => ({
      variantId: line.variantId, quantity: line.quantity, sku: "ATS-TAYTHI-LN-200", productName: "Ấm Tây Thi",
      unitCostCny: exchangeRate ? line.unitCostCny : undefined, unitCostVnd: exchangeRate ? Math.round(line.unitCostCny! * exchangeRate) : line.unitCostVnd
    }))
  };
}

/** Prices and the rate are left out for someone who may not read costs. */
function visible(draft: Record<string, unknown>, permissions: string[]) {
  return permissions.includes("costs.read") ? draft : JSON.parse(JSON.stringify(draft, (key, value) => (/^(?:exchangeRate|unitCost)/.test(key) ? undefined : value)));
}

async function open(page: Page, path: string, permissions = ["inventory.read", "inventory.write", "costs.read", "catalog.read"]) {
  const calls: URL[] = [];
  const saved: Record<string, unknown>[] = [];
  let mismatches = 0;
  let failReport = false;
  let totalItems: number | null = null;
  const drafts = new Map<string, Record<string, unknown>>();
  let nextCreate: "refuse" | "lose" | "save" = "refuse";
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
      // Like the server: the receipt being edited never counts as the last one.
      "receipts/latest-exchange-rate": () => ({ exchangeRate: 3650.5, receiptCode: "PN-261201-001", createdAt: "2026-12-01T03:00:00Z" }),
      "inventory": () => page1([{ variantId: id(101), productId: id(201), productTypeId: teapots, productName: "Ấm Tây Thi", variantName: null, sku: "ATS-TAYTHI-LN-200", availability: "in_stock", onHand: 5, reserved: 0, available: 5, lowStock: false, avgCostVnd: 321_683,
        lastPurchase: { occurredAt: "2026-12-02T03:00:00Z", unitCostVnd: 365_050, unitCostCny: 100, exchangeRate: 3650.5 } }]),
      "inventory/summary": () => ({ stockedVariantCount: 1, onHand: 5, reserved: 0, available: 5, costValueVnd: 1, missingCostVariantCount: 0, listValueVnd: 1, missingPriceVariantCount: 0 }),
      "inventory/alerts": () => ({ checkedAt: "2026-12-25T03:00:00Z", deadAlertOutboxCount: 0, lowStockTotal: 0, lowStockItems: [], mismatchTotal: 0, mismatches: [] }),
      [`inventory/${id(101)}/purchase-prices`]: () => page1([{ movementId: id(601), movementType: "receipt", occurredAt: "2026-12-02T03:00:00Z", receiptId: id(401), receiptCode: "PN-261202-001", supplierName: "Nghi Hưng", quantity: 5,
        unitCostVnd: 365_050, unitCostCny: 100, exchangeRate: 3650.5, correctedUnitCostVnd: 370_000, correctedUnitCostCny: null, correctedExchangeRate: null }])
    };
    if (name === "inventory/report" && failReport) {
      await route.fulfill({ status: 500, contentType: "application/problem+json", body: JSON.stringify({ code: "server_error", status: 500 }) });
    } else if (name === "inventory/report" && totalItems !== null) {
      const body = answers[name]() as Schemas["StockReportView"];
      const wanted = Number(url.searchParams.get("page"));
      await route.fulfill({ json: { ...body, items: { ...body.items, page: wanted, totalItems, items: wanted > Math.ceil(totalItems / 20) ? [] : body.items.items } } });
    } else if (name.startsWith("receipts/") && drafts.has(name.slice(9))) {
      const current = drafts.get(name.slice(9))!;
      if (route.request().method() === "PATCH") {
        const body = route.request().postDataJSON() as Record<string, unknown>;
        saved.push(body);
        drafts.set(name.slice(9), draftView(body, current));
      }
      await route.fulfill({ json: visible(drafts.get(name.slice(9))!, permissions) });
    } else if (name === `receipts/${id(401)}/post` && drafts.has(id(401))) {
      const current = drafts.get(id(401))!;
      const document = { ...(current.document as Record<string, unknown>), status: "posted", postedAt: "2026-12-25T04:00:00Z", postedBy: id(901), rowVersion: "posted" };
      drafts.set(id(401), { ...current, document });
      await route.fulfill({ json: { id: id(401), status: "posted", rowVersion: "posted" } });
    } else if (name === "receipts" && route.request().method() === "POST" && nextCreate !== "refuse") {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      saved.push(body);
      if (nextCreate === "lose") await route.abort("connectionreset");
      else {
        drafts.set(id(401), draftView(body));
        await route.fulfill({ status: 201, json: visible(drafts.get(id(401))!, permissions) });
      }
    } else if (name === "inventory/report/export") {
      await route.fulfill({ status: 200, contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", headers: { "content-disposition": 'attachment; filename="bao-cao-kho_2026-12-01_2026-12-31.xlsx"' }, body: "xlsx" });
    } else if (name === "receipts" && route.request().method() === "POST") {
      saved.push(route.request().postDataJSON() as Record<string, unknown>);
      await route.fulfill({ status: 400, contentType: "application/problem+json", body: JSON.stringify({ code: "validation_failed", status: 400 }) });
    } else if (answers[name]) await route.fulfill({ json: answers[name]() });
    else await route.fulfill({ status: 404, contentType: "application/problem+json", body: JSON.stringify({ code: "not_found", status: 404 }) });
  });
  await page.goto(path);
  return { calls, saved, breakLedger: () => { mismatches = 1; }, failReport: () => { failReport = true; }, shrinkTo: (count: number) => { totalItems = count; },
    onCreate: (next: typeof nextCreate) => { nextCreate = next; }, keep: (draft: Record<string, unknown>) => drafts.set(id(401), draft), reports: () => calls.filter(url => url.pathname.endsWith("/inventory/report")) };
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

  await page.getByRole("combobox", { name: "Chỉ xem" }).click();
  await page.getByRole("option", { name: "Có tồn lệch" }).click();
  await page.getByRole("tab", { name: "Tồn lệch" }).click();
  await expect.poll(() => fx.calls.filter(url => url.pathname.endsWith("/discrepancies")).at(-1)?.searchParams.get("show")).toBe("discrepancy");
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

test("báo cáo kho: lỗi tải không nói kho trống, trang quá cuối về trang cuối, biểu đồ chỉ một điểm dừng Tab", async ({ page }) => {
  const fx = await open(page, "/inventory/reports");
  const chart = page.getByRole("list", { name: "Nhập và bán (cái)" });
  await expect(chart.locator("button[tabindex='0']")).toHaveCount(1);
  await chart.locator("button[tabindex='0']").focus();
  await page.keyboard.press("ArrowRight");
  await expect(chart.getByRole("button", { name: /Ngày 02\/12\/2026/ })).toBeFocused();
  await expect(page.getByText("Ngày 02/12/2026: nhập 11 cái, bán 0 cái")).toBeVisible();
  await page.keyboard.press("End");
  await expect(chart.getByRole("button", { name: /Ngày 31\/12\/2026/ })).toBeFocused();
  await expect(chart.locator("button[tabindex='0']")).toHaveCount(1);
  await expect(page.getByText("chưa trừ khuyến mãi", { exact: false })).toBeVisible();

  fx.shrinkTo(41);
  await page.goto("/inventory/reports?page=9");
  await expect(page.getByText("Trang 3 / 3").first()).toBeVisible();
  await expect(page).toHaveURL(/page=3/);
  await expect(page.getByRole("row", { name: /Ấm Tây Thi/ })).toBeVisible();

  fx.failReport();
  await page.goto("/inventory/reports");
  await expect(page.getByRole("button", { name: "Thử tải lại" })).toBeVisible();
  await expect(page.getByText(/kho chưa có hàng|Không có hàng nào khớp/)).toHaveCount(0);
});

test("bấm một danh mục chỉ xem hàng nằm thẳng trong đó; chọn ở bộ lọc thì gồm danh mục con", async ({ page }) => {
  const fx = await open(page, `/inventory/reports?tab=category`);
  await page.getByRole("button", { name: "Xem sản phẩm trong Ấm trà" }).click();
  await expect.poll(() => fx.reports().at(-1)!.searchParams.get("categoryOnly")).toBe("true");
  await expect(page.getByText("Chỉ hàng nằm thẳng trong danh mục này, không gồm danh mục con")).toBeVisible();
  await page.goto(`/inventory/reports?category=${teapots}`);
  await expect(page.getByText("Gồm cả hàng ở các danh mục con")).toBeVisible();
  expect(fx.reports().at(-1)!.searchParams.has("categoryOnly")).toBe(false);
});

test("đổi tệ sang VND rồi về tệ không mất tỷ giá hay giá đang gõ", async ({ page }) => {
  await open(page, `/inventory/receipts/new?variantId=${id(101)}`);
  const rate = page.getByLabel(/Tỷ giá \(đồng cho 1 tệ\)/);
  await expect(rate).toHaveValue("3650,5");
  await rate.fill("3700");
  await page.getByLabel(/Giá nhập \(tệ\)/).fill("100");
  const choose = async (option: string) => {
    await page.getByRole("combobox", { name: "Giá nhập tính bằng" }).click();
    await page.getByRole("option", { name: option }).click();
  };
  await choose("Việt Nam đồng (VND)");
  await expect(page.getByLabel(/Đơn giá vốn \(VND\)/)).toHaveValue("370000");
  await choose("Tệ (CNY)");
  await expect(rate).toHaveValue("3700");
  await expect(page.getByLabel(/Giá nhập \(tệ\)/)).toHaveValue("100");
  // A converted figure follows the yuan price; one typed by hand stays.
  await page.getByLabel(/Giá nhập \(tệ\)/).fill("200");
  await choose("Việt Nam đồng (VND)");
  await expect(page.getByLabel(/Đơn giá vốn \(VND\)/)).toHaveValue("740000");
  // A rate with a missing or an extra digit, or none, leaves no converted figure behind.
  for (const wrong of ["370", "37000", ""]) {
    await choose("Tệ (CNY)");
    await rate.fill(wrong);
    await choose("Việt Nam đồng (VND)");
    await expect(page.getByLabel(/Đơn giá vốn \(VND\)/)).toHaveValue("");
  }
  await choose("Tệ (CNY)");
  await rate.fill("3700");
  await choose("Việt Nam đồng (VND)");
  await expect(page.getByLabel(/Đơn giá vốn \(VND\)/)).toHaveValue("740000");
  await page.getByLabel(/Đơn giá vốn \(VND\)/).fill("500000");
  await choose("Tệ (CNY)");
  await rate.fill("370");
  await choose("Việt Nam đồng (VND)");
  await expect(page.getByLabel(/Đơn giá vốn \(VND\)/)).toHaveValue("500000");
});

test("cảnh báo lệch tỷ giá còn nguyên sau khi lưu nháp và hộp chốt phiếu nêu đủ tiền", async ({ page }) => {
  const fx = await open(page, `/inventory/receipts/new?variantId=${id(101)}`);
  fx.onCreate("save");
  await page.getByLabel(/Tỷ giá \(đồng cho 1 tệ\)/).fill("4650");
  await page.getByLabel(/Giá nhập \(tệ\)/).fill("128,55");
  await page.getByLabel(/Số lượng/).fill("2");
  await page.getByRole("button", { name: "Tạo phiếu nhập nháp" }).click();
  await expect(page.getByRole("heading", { name: "Phiếu nhập PN-261225-009" })).toBeVisible();
  await expect(page.getByText(/Cao hơn lần trước 27,4%/)).toBeVisible();
  const asked = fx.calls.filter(url => url.pathname.endsWith("/latest-exchange-rate")).at(-1)!;
  expect(asked.searchParams.get("exceptReceiptId")).toBe(id(401));

  await page.getByRole("button", { name: "Chốt phiếu nhập" }).click();
  const confirm = page.getByRole("alertdialog").or(page.getByRole("dialog")).last();
  await expect(confirm).toContainText("Tỷ giá: 4.650 đồng cho 1 tệ");
  await expect(confirm).toContainText("Tổng số tệ: 257,1 tệ");
  await expect(confirm).toContainText("Tổng giá trị: 1.195.516 đ");
  await expect(confirm).toContainText("Cao hơn lần trước 27,4%");
});

test("chốt phiếu tệ: giá VND gõ thử rồi bỏ không hiện trên phiếu đã chốt", async ({ page }) => {
  const fx = await open(page, "/inventory");
  fx.keep(draftView({ currency: "CNY", exchangeRate: 3650, lines: [{ variantId: id(101), quantity: 2, unitCostCny: 100 }] }));
  await page.goto(`/inventory/receipts/${id(401)}`);
  const choose = async (option: string) => {
    await page.getByRole("combobox", { name: "Giá nhập tính bằng" }).click();
    await page.getByRole("option", { name: option }).click();
  };
  await choose("Việt Nam đồng (VND)");
  await page.getByLabel(/Đơn giá vốn \(VND\)/).fill("500000");
  await choose("Tệ (CNY)");
  await page.getByRole("button", { name: "Chốt phiếu nhập" }).click();
  await page.getByRole("button", { name: "Xác nhận chốt phiếu" }).click();
  await expect(page.getByText("Đã chốt phiếu nhập PN-261225-009")).toBeVisible();
  const main = page.getByRole("main");
  await expect(main).toContainText("Đơn giá vốn: 365.000 đ");
  await expect(main).toContainText("Thành tiền: 730.000 đ");
  await expect(main).not.toContainText("500.000");
  await expect(main).not.toContainText("1.000.000");
});

test("báo cáo kho: đang gõ tìm mà bấm sang trang khác thì trang đó vẫn mở", async ({ page }) => {
  const fx = await open(page, "/inventory/reports");
  await expect(page.getByLabel("Số tổng của kỳ")).toBeVisible();
  // Slower than the pause after typing, so a late address change would cancel the page being opened.
  await page.route(/\/inventory\/receipts\?.*_rsc=/, async route => {
    await new Promise(resolve => setTimeout(resolve, 900));
    await route.continue();
  });
  await page.getByRole("searchbox", { name: "Tìm mã hoặc tên sản phẩm" }).fill("ấm");
  await page.locator('a[href="/inventory/receipts"]:visible').first().click();
  await expect(page).toHaveURL(/\/inventory\/receipts$/);
  await expect(page.getByLabel("Số tổng của kỳ")).toHaveCount(0);
  expect(fx.reports().filter(url => url.searchParams.has("q"))).toHaveLength(0);
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("báo cáo kho: ô tìm theo địa chỉ, mở lại mục Báo cáo hoặc xóa lọc thì hết từ khóa", async ({ page }) => {
  const fx = await open(page, "/inventory/reports?q=abc");
  const search = page.getByRole("searchbox", { name: "Tìm mã hoặc tên sản phẩm" });
  await expect(search).toHaveValue("abc");
  await expect.poll(() => fx.reports().at(-1)?.searchParams.get("q")).toBe("abc");
  await page.locator('a[href="/inventory/reports"]:visible').first().click();
  await expect(search).toHaveValue("");
  // Longer than the pause after typing: the old words must not come back.
  await page.waitForTimeout(700);
  await expect(page).toHaveURL(/\/inventory\/reports$/);
  await expect(search).toHaveValue("");

  await search.fill("ấm");
  await expect.poll(() => new URL(page.url()).searchParams.get("q")).toBe("ấm");
  await expect.poll(() => fx.reports().at(-1)!.searchParams.get("q")).toBe("ấm");
  await page.getByRole("button", { name: "Xóa lọc" }).click();
  await expect(page).toHaveURL(/\/inventory\/reports$/);
  await expect(search).toHaveValue("");
});

test("tạo phiếu mà mất phản hồi: báo chưa rõ, dẫn sang danh sách, không gửi lại cho tới khi đã kiểm", async ({ page }) => {
  const fx = await open(page, `/inventory/receipts/new?variantId=${id(101)}`);
  fx.onCreate("lose");
  await page.getByLabel(/Giá nhập \(tệ\)/).fill("100");
  const create = page.getByRole("button", { name: "Tạo phiếu nhập nháp" });
  await create.click();
  await expect(page.getByText("Chưa rõ máy chủ đã tạo phiếu này hay chưa")).toBeVisible();
  const list = page.getByRole("link", { name: "Mở danh sách phiếu" });
  await expect(list).toHaveAttribute("href", "/inventory/receipts");
  await expect(list).toHaveAttribute("target", "_blank");
  await expect(create).toBeDisabled();
  for (const width of [390, 360, 1366]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `page at ${width}`).toBeLessThanOrEqual(0);
    const notice = page.getByRole("status").filter({ hasText: "Chưa rõ máy chủ đã tạo phiếu này hay chưa" });
    // Some ancestors clip, so the buttons themselves must also sit inside the notice.
    const edge = (await notice.boundingBox())!;
    for (const button of [list, page.getByRole("button", { name: "Chưa có phiếu, cho tạo lại" })]) {
      const box = (await button.boundingBox())!;
      expect(box.x >= edge.x && box.x + box.width <= edge.x + edge.width, `button at ${width}`).toBe(true);
    }
  }
  await expect(page.getByLabel(/Giá nhập \(tệ\)/)).toHaveValue("100");
  fx.onCreate("save");
  await page.getByRole("button", { name: "Chưa có phiếu, cho tạo lại" }).click();
  await create.click();
  await expect(page.getByRole("heading", { name: "Phiếu nhập PN-261225-009" })).toBeVisible();
  expect(fx.saved).toHaveLength(2);
});

test("người không xem được giá vốn: đổi loại tiền thì phải gõ lại giá, giữ loại tiền thì để trống được", async ({ page }) => {
  const fx = await open(page, "/inventory", ["inventory.read", "inventory.write"]);
  fx.keep(draftView({ currency: "CNY", exchangeRate: 3650, lines: [{ variantId: id(101), quantity: 1, unitCostCny: 100 }] }));
  await page.goto(`/inventory/receipts/${id(401)}`);
  await expect(page.getByLabel(/Tỷ giá \(đồng cho 1 tệ\)/)).toHaveAttribute("placeholder", "Để trống để giữ tỷ giá cũ");
  await expect(page.getByLabel(/tệ, để trống để giữ giá cũ/)).toBeVisible();
  await page.getByRole("combobox", { name: "Giá nhập tính bằng" }).click();
  await page.getByRole("option", { name: "Việt Nam đồng (VND)" }).click();
  await expect(page.getByLabel(/Đơn giá vốn \(VND\)/)).toHaveAttribute("placeholder", "0");
  await expect(page.getByText(/để trống để giữ giá cũ/)).toHaveCount(0);
  await page.getByRole("button", { name: "Lưu bản nháp" }).click();
  await expect(page.getByText("Nhập giá vốn nguyên không âm (VND).")).toBeVisible();
  expect(fx.saved).toHaveLength(0);
});
