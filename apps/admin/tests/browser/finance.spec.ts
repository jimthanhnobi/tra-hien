import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import type { Auth } from "../../src/lib/api";
import type {
  CashflowReportView,
  ChannelReportView,
  CustomerReportView,
  ExpenseView,
  PnlReportView,
  ProductReportView,
  SlowStockReportView
} from "../../src/lib/finance-api";
import {
  confirmDialog,
  getModal,
  selectCustomOption,
  type UiScope
} from "./ui-helpers";

function resolvePage(scope: UiScope): Page {
  return "page" in scope ? scope.page() : scope;
}

async function pickDate(container: UiScope, label: string | RegExp, isoDate: string) {
  const [yearStr, monthStr, dayStr] = isoDate.split("-");
  const targetYear = Number(yearStr);
  const targetMonth = Number(monthStr);
  const displayDate = `${dayStr}/${monthStr}/${yearStr}`;

  const page = resolvePage(container);
  const trigger = container.getByRole("combobox", { name: label });
  await expect(trigger).toBeVisible();
  const dialogId = await trigger.getAttribute("aria-controls");
  await trigger.click();

  const dialog = dialogId
    ? page.locator(`[id="${dialogId}"]`)
    : page.locator('[data-ui-picker-content="true"]').last();
  await expect(dialog).toBeVisible();

  await dialog.getByRole("button", { name: /Chọn nhanh tháng và năm/ }).click();
  await dialog.getByRole("button", { name: "Chọn nhanh năm" }).click();

  const yearButton = dialog.getByRole("button", { name: yearStr, exact: true });
  for (let step = 0; step < 15 && (await yearButton.count()) === 0; step += 1) {
    const rangeText = (await dialog.getByRole("button", { name: "Quay lại chọn tháng" }).innerText()).trim();
    const startYear = Number(rangeText.split(/\D+/)[0]);
    if (targetYear < startYear) {
      await dialog.getByRole("button", { name: "Thập kỷ trước" }).click();
    } else {
      await dialog.getByRole("button", { name: "Thập kỷ sau" }).click();
    }
  }

  await yearButton.click();
  await dialog.getByRole("button", { name: `Thg ${targetMonth}`, exact: true }).click();
  await dialog.getByRole("button", { name: displayDate, exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(trigger).toContainText(displayDate);
}

async function pickDateRange(
  container: UiScope,
  startLabel: string | RegExp,
  endLabel: string | RegExp,
  startIso: string,
  endIso: string
) {
  const endText = (await container.getByRole("combobox", { name: endLabel }).innerText()).trim();
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(endText);
  const currentEndIso = match ? `${match[3]}-${match[2]}-${match[1]}` : null;

  if (currentEndIso && startIso > currentEndIso) {
    await pickDate(container, endLabel, endIso);
    await pickDate(container, startLabel, startIso);
  } else {
    await pickDate(container, startLabel, startIso);
    await pickDate(container, endLabel, endIso);
  }
}

async function pickMonth(container: UiScope, label: string | RegExp, isoMonth: string) {
  const [yearStr, monthStr] = isoMonth.split("-");
  const targetYear = Number(yearStr);

  const page = resolvePage(container);
  const trigger = container.getByRole("combobox", { name: label });
  await expect(trigger).toBeVisible();
  const dialogId = await trigger.getAttribute("aria-controls");
  await trigger.click();

  const dialog = dialogId
    ? page.locator(`[id="${dialogId}"]`)
    : page.locator('[data-ui-picker-content="true"]').last();
  await expect(dialog).toBeVisible();

  await dialog.getByRole("button", { name: /Chọn nhanh năm/ }).click();

  const yearButton = dialog.getByRole("button", { name: yearStr, exact: true });
  for (let step = 0; step < 15 && (await yearButton.count()) === 0; step += 1) {
    const rangeText = (await dialog.getByRole("button", { name: "Quay lại chọn tháng" }).innerText()).trim();
    const startYear = Number(rangeText.split(/\D+/)[0]);
    if (targetYear < startYear) {
      await dialog.getByRole("button", { name: "Thập kỷ trước" }).click();
    } else {
      await dialog.getByRole("button", { name: "Thập kỷ sau" }).click();
    }
  }

  await yearButton.click();
  await dialog.getByRole("button", { name: `Tháng ${monthStr}/${yearStr}`, exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(trigger).toContainText(`Tháng ${monthStr}/${yearStr}`);
}

const STAFF_OWNER_ID = "00000000-0000-7000-8000-000000000406";
const STAFF_READ_ID = "00000000-0000-7000-8000-000000000407";
const STAFF_WRITE_ID = "00000000-0000-7000-8000-000000000408";

function makeAuth(id: string, displayName: string, permissions: string[]): Auth {
  return {
    passwordChangeRequired: false,
    totpRequired: false,
    user: {
      id,
      email: `${displayName.toLowerCase().replace(/\s+/g, ".")}@example.invalid`,
      displayName,
      isActive: true,
      mustChangePassword: false,
      totpEnabled: true,
      roles: ["staff"],
      rowVersion: "v1",
      permissions
    }
  };
}

const fullFinanceAuth = makeAuth(STAFF_OWNER_ID, "Minh An", [
  "finance.read",
  "finance.write",
  "marketing.spend",
  "marketing.write",
  "costs.read",
  "orders.read"
]);

const financeReadOnlyAuth = makeAuth(STAFF_READ_ID, "Thu Trang", ["finance.read"]);
const financeWriteOnlyAuth = makeAuth(STAFF_WRITE_ID, "Hoàng Nam", ["finance.write"]);

interface FinanceMockOptions {
  simulateFirstPatchConflict?: boolean;
  pagedProductsAndExpenses?: boolean;
  failFirstExpenseGet?: boolean;
}

async function mockFinanceBackend(page: Page, auth: Auth, options: FinanceMockOptions = {}) {
  const perms = new Set(auth.user.permissions);
  const calls: Array<{ method: string; path: string; search: string; headers: Record<string, string> }> = [];
  let patchConflictRemaining = options.simulateFirstPatchConflict ? 1 : 0;
  let failExpenseGetRemaining = options.failFirstExpenseGet ? 1 : 0;
  let nextExpenseSeq = 3;

  let expenses: ExpenseView[] = [
    {
      id: "00000000-0000-7000-8000-00000000e001",
      category: "marketing",
      subcategory: "Quảng cáo Zalo",
      amountVnd: 1_500_000,
      incurredOn: "2026-11-05",
      channel: "zalo_personal",
      campaignId: null,
      description: "Chạy tin giới thiệu ấm tử sa",
      createdBy: STAFF_OWNER_ID,
      createdAt: "2026-11-05T03:00:00Z",
      rowVersion: "rv-1"
    },
    {
      id: "00000000-0000-7000-8000-00000000e002",
      category: "fixed",
      subcategory: "Mặt bằng",
      amountVnd: 4_000_000,
      incurredOn: "2026-11-01",
      channel: null,
      campaignId: null,
      description: "Thuê không gian phòng trà",
      createdBy: STAFF_OWNER_ID,
      createdAt: "2026-11-01T02:00:00Z",
      rowVersion: "rv-2"
    }
  ];

  await page.route("**/api/v1/admin/**", async route => {
    const req = route.request();
    const url = new URL(req.url());
    const pathname = url.pathname;
    const method = req.method();
    const headers = req.headers();
    calls.push({ method, path: pathname, search: url.search, headers });

    const json = (value: unknown, status = 200) =>
      route.fulfill({ status, json: value, headers: { "Cache-Control": "no-store" } });

    if (pathname === "/api/v1/admin/auth/me") return json(auth);
    if (pathname === "/api/v1/admin/auth/csrf") {
      return json({ token: "csrf-finance-06", actorId: auth.user.id });
    }
    if (method !== "GET" && method !== "HEAD") {
      expect(headers["x-csrf-token"]).toBe("csrf-finance-06");
    }

    if (pathname === "/api/v1/admin/dashboard") {
      return json({
        generatedAtUtc: "2026-11-15T03:00:00Z",
        vietnamDate: "2026-11-15",
        orders: null,
        payments: null,
        inventory: null,
        customerCare: null,
        monthlyRevenue: perms.has("finance.read")
          ? {
              month: "2026-11",
              fromDateVn: "2026-11-01",
              toDateVn: "2026-11-30",
              deliveredOrdersCount: 12,
              grossMerchandiseVnd: 20_000_000,
              shippingFeeVnd: 400_000,
              refundsVnd: 500_000,
              netRevenueVnd: 19_900_000
            }
          : null,
        operations: null
      });
    }

    if (pathname === "/api/v1/admin/reports/pnl") {
      if (!perms.has("finance.read") || !perms.has("costs.read")) {
        return json({ code: "forbidden" }, 403);
      }
      const fromDate = url.searchParams.get("from") ?? "2026-11-01";
      const toDate = url.searchParams.get("to") ?? "2026-12-01";
      const includeBackfilled = url.searchParams.get("includeBackfilled") === "true";
      const pnl: PnlReportView = {
        fromDate,
        toDate,
        generatedAtUtc: "2026-11-15T04:00:00Z",
        includeBackfilled,
        deliveredOrdersCount: includeBackfilled ? 15 : 12,
        grossMerchandiseVnd: 20_000_000,
        shippingFeeRevenueVnd: 400_000,
        refundsVnd: 500_000,
        netRevenueVnd: 19_900_000,
        soldCogsVnd: 11_000_000,
        returnRestockCogsVnd: 400_000,
        cogsVnd: 10_600_000,
        grossProfitVnd: 9_300_000,
        operatingCostVnd: 1_800_000,
        operatingCostBreakdown: {
          shipmentShippingCostVnd: 900_000,
          shipmentReturnCostVnd: 100_000,
          codSettlementFeesVnd: 150_000,
          replacementOutCostVnd: 200_000,
          replacementReturnedCostVnd: 50_000,
          damageMovementCostVnd: 100_000,
          adjustmentStocktakeNetCostVnd: 0,
          lostShipmentNetCostVnd: 0,
          costCorrectionNetVnd: 0,
          operatingExpensesVnd: 400_000
        },
        contributionMargin1Vnd: 7_500_000,
        marketingExpenseVnd: 1_500_000,
        contributionMargin2Vnd: 6_000_000,
        fixedAndOtherExpenseVnd: 4_000_000,
        netProfitVnd: 2_000_000,
        completeness: {
          isComplete: false,
          missingOrderLineCostCount: 1,
          missingMovementCostCount: 0,
          missingShippingCostCount: 2,
          unsettledCodOrdersCount: 3,
          staleShippingOrdersCount: 1,
          unreturnedFailedShipmentsCount: 2,
          warningMessage: "Lãi chưa chính xác",
          warnings: ["missing_shipping_cost"]
        }
      };
      return json(pnl);
    }

    if (pathname === "/api/v1/admin/reports/channels") {
      if (!perms.has("finance.read") || !perms.has("costs.read")) {
        return json({ code: "forbidden" }, 403);
      }
      const by = (url.searchParams.get("by") ?? "sales_channel") as "sales_channel" | "acquisition_source";
      const view: ChannelReportView = {
        by,
        fromDate: url.searchParams.get("from") ?? "2026-11-01",
        toDate: url.searchParams.get("to") ?? "2026-12-01",
        generatedAtUtc: "2026-11-15T04:00:00Z",
        includeBackfilled: url.searchParams.get("includeBackfilled") === "true",
        profitDefinitionNote: "Lãi sau marketing (GP − M), chưa trừ chi phí vận hành (F) và chi phí cố định & khác (X).",
        items:
          by === "sales_channel"
            ? [
                {
                  key: "zalo_personal",
                  deliveredOrdersCount: 8,
                  grossMerchandiseVnd: 14_000_000,
                  shippingFeeRevenueVnd: 250_000,
                  refundsVnd: 250_000,
                  netRevenueVnd: 14_000_000,
                  soldCogsVnd: 7_600_000,
                  returnRestockCogsVnd: 200_000,
                  cogsVnd: 7_400_000,
                  grossProfitVnd: 6_600_000,
                  marketingExpenseVnd: 1_000_000,
                  profitAfterMarketingVnd: 5_600_000
                },
                {
                  key: "web",
                  deliveredOrdersCount: 4,
                  grossMerchandiseVnd: 6_000_000,
                  shippingFeeRevenueVnd: 150_000,
                  refundsVnd: 250_000,
                  netRevenueVnd: 5_900_000,
                  soldCogsVnd: 3_400_000,
                  returnRestockCogsVnd: 200_000,
                  cogsVnd: 3_200_000,
                  grossProfitVnd: 2_700_000,
                  marketingExpenseVnd: 0,
                  profitAfterMarketingVnd: 2_700_000
                }
              ]
            : [
                {
                  key: "google_organic",
                  deliveredOrdersCount: 7,
                  grossMerchandiseVnd: 12_000_000,
                  shippingFeeRevenueVnd: 200_000,
                  refundsVnd: 200_000,
                  netRevenueVnd: 12_000_000,
                  soldCogsVnd: 6_400_000,
                  returnRestockCogsVnd: 200_000,
                  cogsVnd: 6_200_000,
                  grossProfitVnd: 5_800_000,
                  marketingExpenseVnd: 0,
                  profitAfterMarketingVnd: 5_800_000
                },
                {
                  key: "referral",
                  deliveredOrdersCount: 5,
                  grossMerchandiseVnd: 8_000_000,
                  shippingFeeRevenueVnd: 200_000,
                  refundsVnd: 300_000,
                  netRevenueVnd: 7_900_000,
                  soldCogsVnd: 4_600_000,
                  returnRestockCogsVnd: 200_000,
                  cogsVnd: 4_400_000,
                  grossProfitVnd: 3_500_000,
                  marketingExpenseVnd: 0,
                  profitAfterMarketingVnd: 3_500_000
                }
              ],
        unmappedMarketingVnd: by === "sales_channel" ? 500_000 : 1_500_000,
        unmappedMarketingBreakdown:
          by === "sales_channel"
            ? [{ channel: "google_ads", marketingExpenseVnd: 500_000 }]
            : [
                { channel: "zalo_personal", marketingExpenseVnd: 1_000_000 },
                { channel: "google_ads", marketingExpenseVnd: 500_000 }
              ],
        totals: {
          deliveredOrdersCount: 12,
          grossMerchandiseVnd: 20_000_000,
          shippingFeeRevenueVnd: 400_000,
          refundsVnd: 500_000,
          netRevenueVnd: 19_900_000,
          soldCogsVnd: 11_000_000,
          returnRestockCogsVnd: 400_000,
          cogsVnd: 10_600_000,
          grossProfitVnd: 9_300_000,
          mappedMarketingExpenseVnd: by === "sales_channel" ? 1_000_000 : 0,
          unmappedMarketingVnd: by === "sales_channel" ? 500_000 : 1_500_000,
          totalMarketingExpenseVnd: 1_500_000,
          profitAfterMarketingVnd: 7_800_000
        },
        completeness: {
          isComplete: true,
          missingOrderLineCostCount: 0,
          missingMovementCostCount: 0,
          missingShippingCostCount: 0,
          unsettledCodOrdersCount: 0,
          staleShippingOrdersCount: 0,
          unreturnedFailedShipmentsCount: 0,
          warningMessage: null,
          warnings: []
        }
      };
      return json(view);
    }

    if (pathname === "/api/v1/admin/reports/cashflow") {
      if (!perms.has("finance.read")) return json({ code: "forbidden" }, 403);
      const cf: CashflowReportView = {
        fromDate: url.searchParams.get("from") ?? "2026-11-01",
        toDate: url.searchParams.get("to") ?? "2026-12-01",
        generatedAtUtc: "2026-11-15T04:00:00Z",
        bankTransferInflowVnd: 11_000_000,
        bankTransferPaymentsCount: 6,
        cashInflowVnd: 1_200_000,
        cashPaymentsCount: 1,
        codSettlementGrossVnd: 5_000_000,
        codSettlementFeeVnd: 150_000,
        codSettlementNetReceivedVnd: 4_850_000,
        codSettlementsCount: 2,
        totalCashInflowVnd: 17_050_000,
        totalCashOutflowVnd: 500_000,
        netCashflowVnd: 16_550_000,
        pendingCodAmountVnd: 2_300_000,
        pendingCodPaymentsCount: 3,
        expensesInPeriodVnd: 5_500_000,
        refundBreakdown: {
          refundsCount: 2,
          returnVnd: 350_000,
          adjustmentVnd: 0,
          overpaymentVnd: 150_000,
          cancellationVnd: 0,
          bankTransferVnd: 500_000,
          cashVnd: 0
        }
      };
      return json(cf);
    }

    if (pathname === "/api/v1/admin/reports/products") {
      if (!perms.has("finance.read") || !perms.has("costs.read")) return json({ code: "forbidden" }, 403);
      const groupBy = (url.searchParams.get("groupBy") ?? "product") as "product" | "type" | "material" | "artisan";
      const sortBy = (url.searchParams.get("sortBy") ?? "revenue") as "revenue" | "quantity" | "profit";
      const pageNum = Number(url.searchParams.get("page") ?? "1");
      const pageSize = Number(url.searchParams.get("pageSize") ?? "20");
      const fromDate = url.searchParams.get("from") ?? "2026-11-01";
      const includeBackfilled = url.searchParams.get("includeBackfilled") === "true";
      const groupLabelMap: Record<typeof groupBy, string> = {
        product: "Ấm Tử Sa Chu Nê 180ml",
        type: "Ấm trà",
        material: "Chu Nê",
        artisan: "Nghệ nhân Chu Bân"
      };
      const totalItems = options.pagedProductsAndExpenses && fromDate !== "2025-01-01" ? 25 : 1;
      const items =
        options.pagedProductsAndExpenses && pageNum > Math.ceil(totalItems / pageSize)
          ? []
          : [
              {
                key: `${groupBy}-p${pageNum}`,
                groupId: "00000000-0000-7000-8000-00000000p001",
                name: pageNum > 1 ? `${groupLabelMap[groupBy]} (Trang ${pageNum})` : groupLabelMap[groupBy],
                code: groupBy === "type" ? "am" : null,
                ordersCount: 6,
                quantitySold: 8,
                grossLineTotalVnd: 20_500_000,
                allocatedDiscountVnd: 500_000,
                lineNetRevenueVnd: 20_000_000,
                soldCogsVnd: 11_000_000,
                lineGrossProfitVnd: 9_000_000,
                missingCostLinesCount: 0
              }
            ];
      const report: ProductReportView = {
        fromDate,
        toDate: url.searchParams.get("to") ?? "2026-12-01",
        generatedAtUtc: "2026-11-15T04:00:00Z",
        groupBy,
        sortBy,
        includeBackfilled,
        page: pageNum,
        pageSize,
        totalItems,
        metricDefinitionNote: "Lãi gộp cấp dòng = Doanh thu dòng (R1) − Giá vốn dòng (C1).",
        items,
        totals: {
          deliveredOrdersCount: 12,
          quantitySold: 8,
          grossLineTotalVnd: 20_500_000,
          allocatedDiscountVnd: 500_000,
          lineNetRevenueVnd: 20_000_000,
          soldCogsVnd: 11_000_000,
          lineGrossProfitVnd: 9_000_000,
          missingCostLinesCount: 0
        },
        completeness: {
          isComplete: true,
          missingOrderLineCostCount: 0,
          missingMovementCostCount: 0,
          missingShippingCostCount: 0,
          unsettledCodOrdersCount: 0,
          staleShippingOrdersCount: 0,
          unreturnedFailedShipmentsCount: 0,
          warningMessage: null,
          warnings: []
        }
      };
      return json(report);
    }

    if (pathname === "/api/v1/admin/reports/slow-stock") {
      if (!perms.has("finance.read") || !perms.has("costs.read")) return json({ code: "forbidden" }, 403);
      const days = Number(url.searchParams.get("days") ?? "90");
      const view: SlowStockReportView = {
        cutoffUtc: "2026-08-17T04:00:00Z",
        daysThreshold: days,
        generatedAtUtc: "2026-11-15T04:00:00Z",
        hasIncompleteValuation: true,
        inventoryValueVnd: 3_600_000,
        missingAvgCostCount: 1,
        page: 1,
        pageSize: 20,
        totalItems: 2,
        totalOnHandQuantity: 4,
        warningMessage: "Có 1 biến thể tồn chậm chưa có giá vốn bình quân.",
        items: [
          {
            variantId: "00000000-0000-7000-8000-00000000v001",
            productId: "00000000-0000-7000-8000-00000000p002",
            sku: "AM-CN-0099",
            productName: "Ấm Tây Thi Cổ Điển",
            variantName: "200ml",
            productTypeName: "Ấm trà",
            materialName: "Chu Nê",
            artisanName: "Chưa phân loại",
            productStatus: "active",
            variantStatus: "inactive",
            isUniquePiece: false,
            onHand: 3,
            reserved: 0,
            available: 3,
            avgCostVnd: 1_200_000,
            inventoryValueVnd: 3_600_000,
            lastSaleAtUtc: null,
            lastInboundAtUtc: "2026-06-01T02:00:00Z",
            variantCreatedAtUtc: "2026-05-20T02:00:00Z",
            referenceActivityAtUtc: "2026-06-01T02:00:00Z",
            daysWithoutSale: 167
          },
          {
            variantId: "00000000-0000-7000-8000-00000000v002",
            productId: "00000000-0000-7000-8000-00000000p003",
            sku: "CH-BT-0011",
            productName: "Chén Bạch Ngọc",
            variantName: null,
            productTypeName: "Chén trà",
            materialName: "Sứ trắng",
            artisanName: "Chưa phân loại",
            productStatus: "active",
            variantStatus: "active",
            isUniquePiece: false,
            onHand: 1,
            reserved: 0,
            available: 1,
            avgCostVnd: null,
            inventoryValueVnd: null,
            lastSaleAtUtc: null,
            lastInboundAtUtc: "2026-07-01T02:00:00Z",
            variantCreatedAtUtc: "2026-07-01T02:00:00Z",
            referenceActivityAtUtc: "2026-07-01T02:00:00Z",
            daysWithoutSale: 137
          }
        ]
      };
      return json(view);
    }

    if (pathname === "/api/v1/admin/reports/customers") {
      if (!perms.has("finance.read")) return json({ code: "forbidden" }, 403);
      const report: CustomerReportView = {
        fromDate: url.searchParams.get("from") ?? "2026-11-01",
        toDate: url.searchParams.get("to") ?? "2026-12-01",
        generatedAtUtc: "2026-11-15T04:00:00Z",
        includeBackfilled: false,
        activeCustomersCount: 10,
        newCustomersCount: 6,
        returningCustomersCount: 4,
        newCustomerOrdersCount: 6,
        returningCustomerOrdersCount: 6,
        newCustomerGrossMerchandiseVnd: 9_000_000,
        returningCustomerGrossMerchandiseVnd: 11_000_000,
        deliveredOrdersCount: 12,
        grossMerchandiseVnd: 20_000_000,
        averageOrderValueVnd: 1_666_667,
        repeatCustomersCount: 18,
        customersWithPurchasesCount: 45,
        repeatPurchaseRatePercent: 40.0
      };
      return json(report);
    }

    if (pathname === "/api/v1/admin/reports/revenue-export") {
      if (!perms.has("finance.read")) return json({ code: "forbidden" }, 403);
      const year = url.searchParams.get("year");
      const month = url.searchParams.get("month");
      if (year === "2099") {
        return json({ code: "export_limit_exceeded", title: "Vượt giới hạn xuất" }, 422);
      }
      const fileName = month ? `doanh-thu-${year}-${month.padStart(2, "0")}.xlsx` : `doanh-thu-${year}.xlsx`;
      return route.fulfill({
        status: 200,
        body: Buffer.from("PK\x03\x04SYNTHETIC_XLSX"),
        headers: {
          "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": `attachment; filename="${fileName}"`,
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff"
        }
      });
    }

    if (pathname === "/api/v1/admin/campaigns" && method === "GET") {
      if (!perms.has("marketing.write")) return json({ code: "forbidden" }, 403);
      return json({
        items: [
          {
            id: "00000000-0000-7000-8000-00000000c502",
            code: "zalo-tet-2026",
            name: "Chiến dịch Zalo Tết 2026",
            kind: "new_arrival",
            channel: "zalo_personal",
            status: "active",
            landingPath: "/",
            startsAt: null,
            endsAt: null,
            budgetVnd: 2_000_000,
            productCount: 1,
            recipientCount: 10,
            sentCount: 5,
            createdAt: "2026-11-01T00:00:00Z",
            updatedAt: "2026-11-01T00:00:00Z",
            rowVersion: "camp-rv-1"
          }
        ],
        page: 1,
        pageSize: 100,
        totalItems: 1
      });
    }

    if (pathname === "/api/v1/admin/expenses" && method === "GET") {
      if (!perms.has("finance.read")) return json({ code: "forbidden" }, 403);
      const category = url.searchParams.get("category");
      const channel = url.searchParams.get("channel");
      const fromDate = url.searchParams.get("from") ?? "2026-11-01";
      const pageNum = Number(url.searchParams.get("page") ?? "1");
      const pageSize = Number(url.searchParams.get("pageSize") ?? "20");
      const filtered = expenses.filter(
        item => (!category || item.category === category) && (!channel || item.channel === channel)
      );
      if (options.pagedProductsAndExpenses) {
        const totalItems = fromDate === "2025-01-01" ? 1 : 25;
        const pageItems =
          pageNum > Math.ceil(totalItems / pageSize)
            ? []
            : pageNum === 1
              ? (fromDate === "2025-01-01" ? filtered.slice(0, 1) : filtered)
              : [
                  {
                    ...filtered[0],
                    id: "00000000-0000-7000-8000-00000000e099",
                    description: "Chi phí trang 2"
                  }
                ];
        return json({
          fromDate,
          toDate: url.searchParams.get("to") ?? "2026-12-01",
          items: pageItems,
          page: pageNum,
          pageSize,
          totalItems,
          totalAmountVnd: filtered.reduce((sum, item) => sum + item.amountVnd, 0)
        });
      }
      return json({
        fromDate,
        toDate: url.searchParams.get("to") ?? "2026-12-01",
        items: filtered,
        page: 1,
        pageSize: 20,
        totalItems: filtered.length,
        totalAmountVnd: filtered.reduce((sum, item) => sum + item.amountVnd, 0)
      });
    }

    if (pathname === "/api/v1/admin/expenses" && method === "POST") {
      const body = req.postDataJSON() as {
        category: ExpenseView["category"];
        subcategory?: string | null;
        amountVnd: number;
        incurredOn: string;
        channel?: ExpenseView["channel"];
        campaignId?: string | null;
        description: string;
      };
      if (body.category === "marketing" ? !perms.has("marketing.spend") : !perms.has("finance.write")) {
        return json({ code: "forbidden" }, 403);
      }
      const created: ExpenseView = {
        id: `00000000-0000-7000-8000-00000000e00${nextExpenseSeq++}`,
        category: body.category,
        subcategory: body.subcategory ?? null,
        amountVnd: body.amountVnd,
        incurredOn: body.incurredOn,
        channel: body.channel ?? null,
        campaignId: body.campaignId ?? null,
        description: body.description,
        createdBy: auth.user.id,
        createdAt: "2026-11-15T05:00:00Z",
        rowVersion: `rv-${nextExpenseSeq}`
      };
      expenses = [created, ...expenses];
      return json(created, 201);
    }

    if (pathname === "/api/v1/admin/expenses/fixed/copy-from-month" && method === "POST") {
      if (!perms.has("finance.write")) return json({ code: "forbidden" }, 403);
      expect(headers["idempotency-key"]).toMatch(/^[0-9a-f-]{36}$/i);
      const body = req.postDataJSON() as { sourceMonth: string; targetMonth: string };
      return json({
        sourceMonth: body.sourceMonth,
        targetMonth: body.targetMonth,
        targetIncurredOn: `${body.targetMonth}-01`,
        copiedCount: 2,
        skippedDuplicateCount: 1,
        totalCopiedAmountVnd: 6_500_000,
        createdIds: ["00000000-0000-7000-8000-00000000c001", "00000000-0000-7000-8000-00000000c002"]
      });
    }

    const singleMatch = /^\/api\/v1\/admin\/expenses\/([^/]+)$/.exec(pathname);
    if (singleMatch) {
      const id = singleMatch[1];
      const existing = expenses.find(item => item.id === id);
      if (method === "GET") {
        if (!perms.has("finance.read")) return json({ code: "forbidden" }, 403);
        if (failExpenseGetRemaining > 0) {
          failExpenseGetRemaining -= 1;
          return json({ code: "internal_error", title: "Lỗi tải lại bản ghi chi phí" }, 500);
        }
        return existing ? json(existing) : json({ code: "not_found" }, 404);
      }
      if (method === "PATCH") {
        if (!existing) return json({ code: "not_found" }, 404);
        const body = req.postDataJSON() as {
          rowVersion: string;
          amountVnd?: number;
          description?: string;
          category?: ExpenseView["category"];
          subcategory?: string | null;
          incurredOn?: string;
          channel?: ExpenseView["channel"];
          campaignId?: string | null;
        };
        const touchesMarketing = existing.category === "marketing" || body.category === "marketing";
        const touchesNonMarketing = existing.category !== "marketing" || (body.category !== undefined && body.category !== "marketing");
        if ((touchesMarketing && !perms.has("marketing.spend")) || (touchesNonMarketing && !perms.has("finance.write"))) {
          return json({ code: "forbidden" }, 403);
        }
        if (patchConflictRemaining > 0) {
          patchConflictRemaining -= 1;
          existing.rowVersion = "rv-fresh";
          existing.amountVnd = existing.amountVnd + 100_000;
          return json({ code: "concurrency_conflict" }, 409);
        }
        if (body.rowVersion !== existing.rowVersion) {
          return json({ code: "concurrency_conflict" }, 409);
        }
        const updated: ExpenseView = {
          ...existing,
          category: body.category ?? existing.category,
          subcategory: body.subcategory !== undefined ? body.subcategory : existing.subcategory,
          amountVnd: body.amountVnd ?? existing.amountVnd,
          incurredOn: body.incurredOn ?? existing.incurredOn,
          channel: body.channel !== undefined ? body.channel : existing.channel,
          description: body.description ?? existing.description,
          rowVersion: `${existing.rowVersion}-next`
        };
        expenses = expenses.map(item => (item.id === id ? updated : item));
        return json(updated);
      }
      if (method === "DELETE") {
        if (!existing) return json({ code: "not_found" }, 404);
        if (existing.category === "marketing" ? !perms.has("marketing.spend") : !perms.has("finance.write")) {
          return json({ code: "forbidden" }, 403);
        }
        const body = req.postDataJSON() as { rowVersion: string };
        if (body.rowVersion !== existing.rowVersion) {
          return json({ code: "concurrency_conflict" }, 409);
        }
        expenses = expenses.filter(item => item.id !== id);
        return route.fulfill({ status: 204 });
      }
    }

    throw new Error(`Unexpected Finance mock route: ${method} ${pathname}${url.search}`);
  });

  return { calls };
}

/** Goes back year by year from the current one. */
async function showYear2025(page: Page) {
  await page.getByRole("tab", { name: "Năm", exact: true }).click();
  const label = page.getByText(/Đang xem: Năm \d{4}/);
  await expect(label).toBeVisible();
  while (!(await label.textContent())!.includes("Năm 2025")) {
    const shown = await label.textContent();
    await page.getByRole("button", { name: "Kỳ trước" }).click();
    await expect(label).not.toHaveText(shown!);
  }
}

async function showThisMonth(page: Page) {
  await page.getByRole("tab", { name: "Tháng", exact: true }).click();
  await page.getByRole("button", { name: "Về kỳ này" }).click();
}

test("Full finance owner traverses all 5 tabs, period switcher, BR-FIN-03 banner, CRUD + 409 reload + copy fixed, and Excel blob download", async ({ page }) => {
  await page.addInitScript(() => {
    const win = window as unknown as {
      __createdObjectUrls?: string[];
      __revokedObjectUrls?: string[];
    };
    win.__createdObjectUrls = [];
    win.__revokedObjectUrls = [];
    const origCreate = URL.createObjectURL.bind(URL);
    const origRevoke = URL.revokeObjectURL.bind(URL);
    URL.createObjectURL = (blob: Blob | MediaSource) => {
      const url = origCreate(blob);
      win.__createdObjectUrls?.push(url);
      return url;
    };
    URL.revokeObjectURL = (url: string) => {
      win.__revokedObjectUrls?.push(url);
      origRevoke(url);
    };
  });

  const mock = await mockFinanceBackend(page, fullFinanceAuth, { simulateFirstPatchConflict: true });
  await page.goto("/finance");

  // Tab 1: P&L + BR-FIN-03 banner + SVG waterfall chart
  await expect(page.getByRole("heading", { name: "Báo cáo tài chính & Quản lý chi phí" })).toBeVisible();
  await expect(page.getByRole("alert").filter({ hasText: "Lãi chưa chính xác" })).toBeVisible();
  await expect(page.getByText(/Vận đơn chưa nhập chi phí vận chuyển/)).toBeVisible();
  await expect(page.getByText("Lưu ý thêm:")).toBeVisible();
  await expect(page.getByText(/chưa tính giá vốn của số hàng này/)).toBeVisible();
  await expect(page.getByRole("img", { name: /Biểu đồ thác Lãi \/ Lỗ/ })).toBeVisible();
  await expect(page.getByRole("row", { name: /NP Lãi ròng/ })).toContainText("2.000.000 ₫");

  // Period selector: switch to Year and Custom
  await showYear2025(page);
  await expect.poll(() =>
    mock.calls.some(c => c.path === "/api/v1/admin/reports/pnl" && c.search.includes("from=2025-01-01&to=2026-01-01"))
  ).toBe(true);

  await page.getByRole("tab", { name: "Tùy chọn" }).click();
  await pickDateRange(page, "Từ ngày", "Đến hết ngày", "2026-11-01", "2026-11-15");
  await page.getByRole("button", { name: "Xem kỳ này" }).click();
  await expect.poll(() =>
    mock.calls.some(c => c.path === "/api/v1/admin/reports/pnl" && c.search.includes("from=2026-11-01&to=2026-11-16"))
  ).toBe(true);

  // Tab 2: Channels & Cashflow
  await page.getByRole("tab", { name: "Kênh & Dòng tiền" }).click();
  await expect(page.getByText(/Lãi sau marketing \(GP − M\)/)).toBeVisible();
  await expect(page.getByText(/unmappedMarketingVnd/)).toBeVisible();
  await expect(page.getByRole("img", { name: /So sánh Doanh thu thuần & Lãi sau marketing/ })).toBeVisible();
  await page.getByRole("tab", { name: "Theo nguồn khách" }).click();
  await expect.poll(() =>
    mock.calls.some(c => c.path === "/api/v1/admin/reports/channels" && c.search.includes("by=acquisition_source"))
  ).toBe(true);
  await expect(page.getByRole("rowheader", { name: /Google tự nhiên \(SEO\)/ })).toBeVisible();
  await expect(page.getByText("16.550.000 ₫", { exact: true })).toBeVisible();
  await expect(page.getByText("5.500.000 ₫", { exact: true })).toBeVisible();

  // Tab 3: Products, Slow Stock & Customers
  await page.getByRole("tab", { name: "Sản phẩm & Khách hàng" }).click();
  await expect(page.getByText("Ấm Tử Sa Chu Nê 180ml")).toBeVisible();
  for (const [label, groupBy, expectedText] of [
    ["Loại sản phẩm", "type", "Ấm trà"],
    ["Chất liệu", "material", "Chu Nê"],
    ["Nghệ nhân", "artisan", "Nghệ nhân Chu Bân"]
  ] as const) {
    await page.getByRole("tab", { name: label, exact: true }).click();
    await expect.poll(() =>
      mock.calls.some(c => c.path === "/api/v1/admin/reports/products" && c.search.includes(`groupBy=${groupBy}`))
    ).toBe(true);
    await expect(page.getByRole("cell", { name: expectedText }).first()).toBeVisible();
  }
  await expect(page.getByText("AM-CN-0099")).toBeVisible();
  await expect(page.getByText("3.600.000 ₫").first()).toBeVisible();
  await page.getByRole("button", { name: "30 ngày" }).click();
  await expect.poll(() =>
    mock.calls.some(c => c.path === "/api/v1/admin/reports/slow-stock" && c.search.includes("days=30"))
  ).toBe(true);
  await expect(page.getByText("40,0%", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("1.666.667 ₫", { exact: true })).toBeVisible();

  // Tab 4: Expenses CRUD + 409 concurrency conflict reload + Copy fixed month
  await page.getByRole("tab", { name: "Chi phí vận hành" }).click();
  await expect(page.getByText("Chạy tin giới thiệu ấm tử sa")).toBeVisible();

  // Create expense
  await page.getByRole("button", { name: "Thêm chi phí" }).click();
  const createExpenseModal = getModal(page, "Thêm khoản chi phí mới");
  await expect(createExpenseModal).toBeVisible();
  await selectCustomOption(createExpenseModal, "Nhóm chi phí", "packaging");
  await createExpenseModal.getByLabel("Số tiền (VND)").fill("350000");
  await pickDate(createExpenseModal, "Ngày phát sinh (giờ VN)", "2026-11-12");
  await createExpenseModal.getByLabel("Mô tả chi phí").fill("Mua hộp gỗ đựng ấm");
  await createExpenseModal.getByRole("button", { name: "Lưu chi phí" }).click();
  await expect(createExpenseModal).toBeHidden();
  await expect(page.getByText("Mua hộp gỗ đựng ấm")).toBeVisible();

  // Edit expense -> first save triggers 409 concurrency_conflict -> reload fresh -> save succeeds
  const editRow = page.getByRole("row", { name: /Chạy tin giới thiệu ấm tử sa/ });
  await editRow.getByRole("button", { name: "Sửa" }).click();
  const editExpenseModal = getModal(page, "Chỉnh sửa khoản chi phí");
  await expect(editExpenseModal).toBeVisible();
  await editExpenseModal.getByLabel("Số tiền (VND)").fill("1800000");
  await editExpenseModal.getByRole("button", { name: "Lưu thay đổi" }).click();
  await expect(editExpenseModal.getByText(/Xung đột phiên bản \(409\)/)).toBeVisible();
  await editExpenseModal.getByRole("button", { name: "Tải lại bản mới nhất" }).click();
  await expect(editExpenseModal.getByLabel("Số tiền (VND)")).toHaveValue("1600000");
  await editExpenseModal.getByLabel("Mô tả chi phí").fill("Chạy tin giới thiệu ấm tử sa (đã cập nhật)");
  await editExpenseModal.getByRole("button", { name: "Lưu thay đổi" }).click();
  await expect(editExpenseModal).toBeHidden();
  await expect(page.getByText("Chạy tin giới thiệu ấm tử sa (đã cập nhật)")).toBeVisible();

  // Copy fixed expenses month
  await page.getByRole("button", { name: "Copy chi phí cố định tháng" }).click();
  const copyModal = getModal(page, "Copy chi phí cố định sang tháng mới");
  await expect(copyModal).toBeVisible();
  await pickMonth(copyModal, "Tháng nguồn (YYYY-MM)", "2026-10");
  await pickMonth(copyModal, "Tháng đích (YYYY-MM)", "2026-11");
  await copyModal.getByRole("button", { name: "Thực hiện copy" }).click();
  await expect(copyModal).toBeHidden();
  await expect(page.getByText(/Đã copy 2 khoản chi phí cố định/)).toBeVisible();

  // Delete expense
  const delRow = page.getByRole("row", { name: /Mua hộp gỗ đựng ấm/ });
  await delRow.getByRole("button", { name: "Xóa" }).click();
  await confirmDialog(page, "Xác nhận xóa", "Xác nhận xóa khoản chi phí?");
  await expect(page.getByRole("row", { name: /Mua hộp gỗ đựng ấm/ })).toHaveCount(0);
  await expect(
    page.locator('[data-ui-toast="ok"]').filter({ hasText: "Đã xóa khoản chi phí" })
  ).toContainText('"Mua hộp gỗ đựng ấm"');

  // Tab 5: Revenue Export (.xlsx blob download + BR-FIN-08 note + 422 limit exceeded)
  await page.getByRole("tab", { name: "Xuất dữ liệu doanh thu" }).click();
  await expect(page.getByText(/Căn cứ ghi nhận do kế toán xác nhận/)).toBeVisible();
  await page.getByLabel("Năm báo cáo").fill("2026");
  await selectCustomOption(page, "Tháng báo cáo", "11");
  await page.getByRole("button", { name: "Tải báo cáo Excel (.xlsx)" }).click();
  await expect(page.getByText(/doanh-thu-2026-11\.xlsx/)).toBeVisible();

  const blobAudit = await page.evaluate(() => {
    const win = window as unknown as { __createdObjectUrls?: string[]; __revokedObjectUrls?: string[] };
    return {
      created: win.__createdObjectUrls?.length ?? 0,
      revoked: win.__revokedObjectUrls?.length ?? 0
    };
  });
  expect(blobAudit.created).toBe(1);
  expect(blobAudit.revoked).toBe(1);

  // Trigger 422 export_limit_exceeded
  await page.getByLabel("Năm báo cáo").fill("2099");
  await selectCustomOption(page, "Tháng báo cáo", "");
  await page.getByRole("button", { name: "Tải báo cáo Excel (.xlsx)" }).click();
  await expect(
    page.getByRole("tabpanel", { name: "Xuất dữ liệu doanh thu" }).getByRole("alert")
  ).toContainText("50.000 dòng");
});

test("month picker works by keyboard alone", async ({ page }) => {
  await mockFinanceBackend(page, fullFinanceAuth);
  await page.goto("/finance");
  await page.getByRole("tab", { name: "Chi phí vận hành" }).click();
  await page.getByRole("button", { name: "Copy chi phí cố định tháng" }).click();
  const copyModal = getModal(page, "Copy chi phí cố định sang tháng mới");
  await pickMonth(copyModal, "Tháng nguồn (YYYY-MM)", "2026-10");
  const trigger = copyModal.getByLabel("Tháng nguồn (YYYY-MM)");
  // The closing picker hands the focus back a moment later; reopening before that would close it again.
  await expect(trigger).toBeFocused();
  await page.keyboard.press("Enter");
  const picker = page.locator('[data-ui-picker-content="true"]');
  await expect(picker).toBeVisible();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(picker.getByRole("button", { name: /Chọn nhanh năm/ })).toBeFocused();
  await page.keyboard.press("Enter");
  await picker.getByRole("button", { name: "2026", exact: true }).focus();
  await page.keyboard.press("ArrowLeft");
  await expect(picker.getByRole("button", { name: "2025", exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect.poll(() => picker.evaluate(node => node.contains(document.activeElement) && document.activeElement !== node)).toBe(true);
  await picker.getByRole("button", { name: "Tháng 05/2025", exact: true }).focus();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(picker).toBeHidden();
  await expect(trigger).toContainText("Tháng 08/2025");
  await expect(trigger).toBeFocused();
});

test("GAP-P4-07 finance.read only (without costs.read or finance.write) fires zero 403 cost requests while Cashflow/Customers/Export/Expenses read-only work", async ({ page }) => {
  const mock = await mockFinanceBackend(page, financeReadOnlyAuth);
  await page.goto("/finance");

  // Tab 1 P&L gated cleanly, 0 requests fired
  await expect(page.getByText(/Báo cáo Lãi \/ Lỗ yêu cầu quyền xem giá vốn/)).toBeVisible();

  // Tab 2 Channels gated, Cashflow works!
  await page.getByRole("tab", { name: "Kênh & Dòng tiền" }).click();
  await expect(page.getByText(/Báo cáo Kênh \/ Nguồn yêu cầu quyền xem giá vốn/)).toBeVisible();
  await expect(page.getByText("16.550.000 ₫", { exact: true })).toBeVisible();

  // Tab 3 Products & Slow-stock gated, Customers works!
  await page.getByRole("tab", { name: "Sản phẩm & Khách hàng" }).click();
  await expect(page.getByText(/Báo cáo Sản phẩm yêu cầu quyền xem giá vốn/)).toBeVisible();
  await expect(page.getByText("40,0%", { exact: true }).first()).toBeVisible();

  // Tab 4 Expenses read-only (no write buttons)
  await page.getByRole("tab", { name: "Chi phí vận hành" }).click();
  await expect(page.getByText("Chạy tin giới thiệu ấm tử sa")).toBeVisible();
  await expect(page.getByRole("button", { name: "Thêm chi phí" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Copy chi phí cố định tháng" })).toHaveCount(0);

  // Tab 5 Export works without costs.read
  await page.getByRole("tab", { name: "Xuất dữ liệu doanh thu" }).click();
  await expect(page.getByRole("button", { name: "Tải báo cáo Excel (.xlsx)" })).toBeEnabled();

  // Zero calls to costs.read endpoints
  const costPaths = [
    "/api/v1/admin/reports/pnl",
    "/api/v1/admin/reports/channels",
    "/api/v1/admin/reports/products",
    "/api/v1/admin/reports/slow-stock"
  ];
  expect(mock.calls.filter(c => costPaths.includes(c.path))).toHaveLength(0);
});

test("GAP-P4-07 finance.write only accesses /finance, defaults to Expenses, fires zero GET 403s, and creates/copies expenses", async ({ page }) => {
  const mock = await mockFinanceBackend(page, financeWriteOnlyAuth);
  await page.goto("/");

  // Navigation & Dashboard show /finance with updated description
  const nav = page.getByRole("navigation", { name: "Điều hướng chính" });
  await expect(nav.getByRole("link", { name: "Báo cáo" })).toHaveAttribute("href", "/finance");
  const financeCard = page.getByRole("link", { name: /Tài chính Báo cáo lãi lỗ, kênh, dòng tiền, chi phí và xuất Excel/ });
  await expect(financeCard).toBeVisible();
  await financeCard.click();

  await expect(page).toHaveURL(/\/finance$/);
  await expect(page.getByRole("tab", { name: "Chi phí vận hành" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByText(/Xem danh sách chi phí yêu cầu quyền xem báo cáo tài chính/)).toBeVisible();

  // Create expense works with finance.write only
  await page.getByRole("button", { name: "Thêm chi phí" }).click();
  const createExpenseModal = getModal(page, "Thêm khoản chi phí mới");
  await expect(createExpenseModal).toBeVisible();
  await selectCustomOption(createExpenseModal, "Nhóm chi phí", "fixed");
  await createExpenseModal.getByLabel("Số tiền (VND)").fill("2500000");
  await pickDate(createExpenseModal, "Ngày phát sinh (giờ VN)", "2026-11-01");
  await createExpenseModal.getByLabel("Mô tả chi phí").fill("Điện nước tháng 11");
  await createExpenseModal.getByRole("button", { name: "Lưu chi phí" }).click();
  await expect(createExpenseModal).toBeHidden();
  await expect(page.getByText("Điện nước tháng 11")).toBeVisible();

  // Copy fixed month works with finance.write only
  await page.getByRole("button", { name: "Copy chi phí cố định tháng" }).click();
  const copyModal = getModal(page, "Copy chi phí cố định sang tháng mới");
  await expect(copyModal).toBeVisible();
  await pickMonth(copyModal, "Tháng nguồn (YYYY-MM)", "2026-10");
  await pickMonth(copyModal, "Tháng đích (YYYY-MM)", "2026-11");
  await copyModal.getByRole("button", { name: "Thực hiện copy" }).click();
  await expect(copyModal).toBeHidden();
  await expect(page.getByText(/Đã copy 2 khoản chi phí cố định/)).toBeVisible();

  // Zero GET calls to finance reports or expenses list
  const forbiddenGets = mock.calls.filter(
    c => c.method === "GET" && (c.path.startsWith("/api/v1/admin/reports/") || c.path === "/api/v1/admin/expenses")
  );
  expect(forbiddenGets).toHaveLength(0);
});

test("P4-06 remediation: pagination resets to page 1 on period/includeBackfilled change and reload error clears across edit dialogs", async ({ page }) => {
  const mock = await mockFinanceBackend(page, fullFinanceAuth, {
    simulateFirstPatchConflict: true,
    pagedProductsAndExpenses: true,
    failFirstExpenseGet: true
  });
  await page.goto("/finance");

  // 1. Products tab: move to page 2, toggle includeBackfilled -> resets to page 1 (zero page=2 call for new scope)
  await page.getByRole("tab", { name: "Sản phẩm & Khách hàng" }).click();
  const productsSection = page.locator('section[aria-labelledby="finance-products-heading"]');
  await expect(productsSection.getByRole("status").first()).toContainText("Trang 1 / 2");
  await productsSection.getByRole("button", { name: "Trang sau" }).click();
  await expect(productsSection.getByRole("status").first()).toContainText("Trang 2 / 2");
  await expect(productsSection.getByText("Ấm Tử Sa Chu Nê 180ml (Trang 2)")).toBeVisible();

  await page.getByLabel("Gồm đơn lịch sử").check();
  await expect(productsSection.getByRole("status").first()).toContainText("Trang 1 / 2");
  await expect(productsSection.getByText("Ấm Tử Sa Chu Nê 180ml", { exact: true })).toBeVisible();
  expect(
    mock.calls.some(
      c => c.path === "/api/v1/admin/reports/products" && c.search.includes("includeBackfilled=true") && c.search.includes("page=2")
    )
  ).toBe(false);

  // Move to page 2 again, switch period to Year 2025 (totalItems = 1) -> resets to Trang 1 / 1 with data visible
  await productsSection.getByRole("button", { name: "Trang sau" }).click();
  await expect(productsSection.getByRole("status").first()).toContainText("Trang 2 / 2");
  await showYear2025(page);
  await expect(productsSection.getByRole("status").first()).toContainText("Trang 1 / 1");
  await expect(productsSection.getByText("Ấm Tử Sa Chu Nê 180ml", { exact: true })).toBeVisible();
  expect(
    mock.calls.some(
      c => c.path === "/api/v1/admin/reports/products" && c.search.includes("from=2025-01-01") && c.search.includes("page=2")
    )
  ).toBe(false);

  // 2. Expenses tab: switch back to Month (25 items -> 2 pages), go to page 2, switch to Year 2025 (1 item) -> resets to Trang 1 / 1
  await showThisMonth(page);
  await page.getByRole("tab", { name: "Chi phí vận hành" }).click();
  const expensesPanel = page.getByRole("tabpanel", { name: "Chi phí vận hành" });
  await expect(expensesPanel.getByRole("status").first()).toContainText("Trang 1 / 2");
  await expensesPanel.getByRole("button", { name: "Trang sau" }).click();
  await expect(expensesPanel.getByRole("status").first()).toContainText("Trang 2 / 2");
  await expect(expensesPanel.getByText("Chi phí trang 2")).toBeVisible();

  await showYear2025(page);
  await expect(expensesPanel.getByRole("status").first()).toContainText("Trang 1 / 1");
  await expect(expensesPanel.getByText("Chạy tin giới thiệu ấm tử sa")).toBeVisible();
  expect(
    mock.calls.some(
      c => c.path === "/api/v1/admin/expenses" && c.search.includes("from=2025-01-01") && c.search.includes("page=2")
    )
  ).toBe(false);

  // 3. Expenses edit dialog: 409 conflict -> reload fails -> close -> open another expense clears stale reload error
  await showThisMonth(page);
  const firstRow = expensesPanel.getByRole("row", { name: /Chạy tin giới thiệu ấm tử sa/ });
  await firstRow.getByRole("button", { name: "Sửa" }).click();
  const dialog = getModal(page, "Chỉnh sửa khoản chi phí");
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("Số tiền (VND)").fill("1800000");
  await dialog.getByRole("button", { name: "Lưu thay đổi" }).click();
  await expect(dialog.getByText(/Xung đột phiên bản \(409\)/)).toBeVisible();
  await dialog.getByRole("button", { name: "Tải lại bản mới nhất" }).click();
  await expect(dialog.getByText(/Lỗi tải lại bản ghi chi phí|Không thể xử lý|đã xảy ra lỗi/i)).toBeVisible();
  await dialog.getByRole("button", { name: "Hủy" }).click();
  await expect(dialog).toBeHidden();

  const secondRow = expensesPanel.getByRole("row", { name: /Thuê không gian phòng trà/ });
  await secondRow.getByRole("button", { name: "Sửa" }).click();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("alert")).toHaveCount(0);
});

for (const viewport of [
  { width: 1440, height: 900 },
  { width: 768, height: 1024 },
  { width: 390, height: 844 }
]) {
  test(`Finance workspace passes WCAG 2.1 AA axe-core and has zero horizontal overflow at ${viewport.width}x${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await mockFinanceBackend(page, fullFinanceAuth);
    await page.goto("/finance");
    await expect(page.getByRole("alert").filter({ hasText: "Lãi chưa chính xác" })).toBeVisible();

    for (const tabName of [
      "Lãi / Lỗ",
      "Kênh & Dòng tiền",
      "Sản phẩm & Khách hàng",
      "Chi phí vận hành",
      "Xuất dữ liệu doanh thu"
    ]) {
      await page.getByRole("tab", { name: tabName }).click();
      // Wait for tab panel to become visible and settle
      await expect(page.getByRole("tabpanel")).toBeVisible();

      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
      expect(overflow, `Horizontal overflow on tab "${tabName}" at ${viewport.width}px`).toBe(false);

      const axe = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
        .analyze();
      expect(axe.violations, `Axe violations on tab "${tabName}" at ${viewport.width}px`).toEqual([]);
    }
  });
}

test("xuất báo cáo tài chính chỉ dùng lựa chọn đang hiện trên màn hình", async ({ page }) => {
  await mockFinanceBackend(page, fullFinanceAuth);
  const exports: URL[] = [];
  await page.route("**/api/v1/admin/reports/finance-export*", async route => {
    exports.push(new URL(route.request().url()));
    await route.fulfill({ status: 200, contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", headers: { "content-disposition": 'attachment; filename="bao-cao-tai-chinh_x.xlsx"' }, body: "xlsx" });
  });
  await page.goto("/finance");
  await page.getByLabel("Gồm đơn lịch sử").check();
  await page.getByRole("button", { name: "Xuất báo cáo" }).click();
  await expect.poll(() => exports.length).toBe(1);
  expect(exports[0].searchParams.get("includeBackfilled")).toBe("true");

  await page.getByRole("tab", { name: "Chi phí vận hành" }).click();
  await expect(page.getByLabel("Gồm đơn lịch sử")).toHaveCount(0);
  await page.getByRole("button", { name: "Xuất báo cáo" }).click();
  await expect.poll(() => exports.length).toBe(2);
  expect(exports[1].searchParams.get("includeBackfilled")).toBe("false");
});
