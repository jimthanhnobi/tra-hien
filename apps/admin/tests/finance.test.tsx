import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { AdminApi, ApiError } from "../src/lib/api";
import { hasNavigationPermission, visibleNavigation } from "../src/lib/navigation";
import { FinanceApi, financeQueryKeys } from "../src/lib/finance-api";
import {
  BR_FIN_08_ACCOUNTING_NOTE,
  buildCashflowChartBars,
  buildChannelChartBars,
  buildCustomPeriod,
  buildMonthPeriod,
  buildPnlWaterfallBars,
  buildRevenueExportFallbackFilename,
  buildYearPeriod,
  defaultFinanceTab,
  evaluateCompleteness,
  formatCompactVnd,
  formatSignedVnd,
  formatVnd,
  getVietnamToday,
  parseContentDispositionFilename,
  previousVietnamMonth,
  resolveFinancePermissions,
  validateExpenseForm,
  type CashflowReportView,
  type PnlReportView
} from "../src/lib/finance-utils";
import { CompletenessBanner, PermissionGateNotice } from "../src/components/finance/finance-shared";

const NativeRequest = globalThis.Request;
globalThis.Request = class extends NativeRequest {
  constructor(input: RequestInfo | URL, init?: RequestInit) {
    super(typeof input === "string" ? new URL(input, "https://admin.example.invalid") : input, init);
  }
};

test("P4-06 navigation: /finance grants access to finance.read OR finance.write and denies others", () => {
  assert.equal(hasNavigationPermission(["finance.read", "finance.write"], ["finance.read"]), true);
  assert.equal(hasNavigationPermission(["finance.read", "finance.write"], ["finance.write"]), true);
  assert.equal(hasNavigationPermission(["finance.read", "finance.write"], ["costs.read", "orders.read"]), false);

  assert.ok(visibleNavigation(["finance.read"]).some(item => item.path === "/finance"));
  assert.ok(visibleNavigation(["finance.write"]).some(item => item.path === "/finance"));
  assert.ok(visibleNavigation(["marketing.spend"]).some(item => item.path === "/finance"));
  assert.ok(!visibleNavigation(["costs.read"]).some(item => item.path === "/finance"));
});

test("GAP-P4-08 Vietnam timezone period helpers prevent UTC day drift and emit half-open [from, to)", () => {
  // 2026-10-31 17:30 UTC == 2026-11-01 00:30 Asia/Ho_Chi_Minh
  const vnNov1 = getVietnamToday(new Date("2026-10-31T17:30:00Z"));
  assert.equal(vnNov1.isoDate, "2026-11-01");
  assert.equal(vnNov1.ym, "2026-11");

  // 2026-10-31 16:59:59 UTC == 2026-10-31 23:59:59 Asia/Ho_Chi_Minh
  const vnOct31 = getVietnamToday(new Date("2026-10-31T16:59:59Z"));
  assert.equal(vnOct31.isoDate, "2026-10-31");
  assert.equal(vnOct31.ym, "2026-10");

  assert.deepEqual(buildMonthPeriod("2026-11"), {
    from: "2026-11-01",
    to: "2026-12-01",
    endInclusive: "2026-11-30",
    label: "Tháng 11/2026"
  });
  assert.deepEqual(buildMonthPeriod("2026-12"), {
    from: "2026-12-01",
    to: "2027-01-01",
    endInclusive: "2026-12-31",
    label: "Tháng 12/2026"
  });
  assert.equal(buildMonthPeriod("2024-02")?.endInclusive, "2024-02-29");
  assert.equal(previousVietnamMonth("2026-01"), "2025-12");

  assert.deepEqual(buildYearPeriod(2026), {
    from: "2026-01-01",
    to: "2027-01-01",
    endInclusive: "2026-12-31",
    label: "Năm 2026"
  });

  const customOk = buildCustomPeriod("2026-11-01", "2026-11-15");
  assert.ok("period" in customOk);
  assert.equal(customOk.period.from, "2026-11-01");
  assert.equal(customOk.period.to, "2026-11-16");

  const customReverse = buildCustomPeriod("2026-11-15", "2026-11-01");
  assert.ok("error" in customReverse);

  const customTooLong = buildCustomPeriod("2020-01-01", "2026-01-01");
  assert.ok("error" in customTooLong);
});

test("GAP-P4-07 permission gating matrix isolates costs.read, finance.read, and finance.write", () => {
  const full = resolveFinancePermissions(["finance.read", "finance.write", "costs.read"]);
  assert.equal(full.canViewCostReports, true);
  assert.equal(full.canViewReadReports, true);
  assert.equal(full.canWriteFinance, true);
  assert.equal(defaultFinanceTab(full), "pnl");

  const readOnly = resolveFinancePermissions(["finance.read"]);
  assert.equal(readOnly.canViewCostReports, false);
  assert.equal(readOnly.canViewReadReports, true);
  assert.equal(readOnly.canWriteFinance, false);
  assert.equal(defaultFinanceTab(readOnly), "pnl");

  const writeOnly = resolveFinancePermissions(["finance.write"]);
  assert.equal(writeOnly.canViewCostReports, false);
  assert.equal(writeOnly.canViewReadReports, false);
  assert.equal(writeOnly.canWriteFinance, true);
  assert.equal(writeOnly.canSpendMarketing, false);
  assert.equal(writeOnly.canManageAnyExpense, true);
  assert.equal(defaultFinanceTab(writeOnly), "expenses");

  const spendOnly = resolveFinancePermissions(["marketing.spend"]);
  assert.equal(spendOnly.canWriteFinance, false);
  assert.equal(spendOnly.canSpendMarketing, true);
  assert.equal(spendOnly.canManageAnyExpense, true);
  assert.equal(defaultFinanceTab(spendOnly), "expenses");
});

test("BR-FIN-03 & G16 completeness evaluation distinguishes core warning from auxiliary failed shipments", () => {
  const completeWithG16 = evaluateCompleteness({
    isComplete: true,
    missingOrderLineCostCount: 0,
    missingMovementCostCount: 0,
    missingShippingCostCount: 0,
    unsettledCodOrdersCount: 0,
    staleShippingOrdersCount: 0,
    unreturnedFailedShipmentsCount: 2,
    warningMessage: null,
    warnings: []
  });
  assert.equal(completeWithG16.isIncomplete, false);
  assert.equal(completeWithG16.coreItems.length, 0);
  assert.equal(completeWithG16.unreturnedFailedShipmentsCount, 2);

  const incomplete = evaluateCompleteness({
    isComplete: false,
    missingOrderLineCostCount: 1,
    missingMovementCostCount: 0,
    missingShippingCostCount: 3,
    unsettledCodOrdersCount: 2,
    staleShippingOrdersCount: 1,
    unreturnedFailedShipmentsCount: 1,
    warningMessage: "Lãi chưa chính xác",
    warnings: ["missing_shipping_cost"]
  });
  assert.equal(incomplete.isIncomplete, true);
  assert.equal(incomplete.warningMessage, "Lãi chưa chính xác");
  assert.equal(incomplete.coreItems.length, 4);

  const html = renderToStaticMarkup(
    <CompletenessBanner
      completeness={{
        isComplete: false,
        missingOrderLineCostCount: 1,
        missingMovementCostCount: 0,
        missingShippingCostCount: 2,
        unsettledCodOrdersCount: 0,
        staleShippingOrdersCount: 0,
        unreturnedFailedShipmentsCount: 1,
        warningMessage: "Lãi chưa chính xác",
        warnings: []
      }}
    />
  );
  assert.match(html, /Lãi chưa chính xác/);
  assert.match(html, /Lưu ý thêm:/);
  assert.doesNotMatch(html, /BR-|G16/);
  assert.match(html, /chưa tính giá vốn của số hàng này/);

  const gateHtml = renderToStaticMarkup(
    <PermissionGateNotice title="Cần quyền giá vốn" requiredPermissions={["finance.read", "costs.read"]} detail="Thiếu quyền" />
  );
  assert.match(gateHtml, /Xem giá vốn/);
  assert.doesNotMatch(gateHtml, /costs\.read/);
});

test("Signed VND formatting and pure SVG chart math handle negative values and all-zero safely", () => {
  assert.equal(formatVnd(-250_000), "-250.000 ₫");
  assert.equal(formatSignedVnd(500_000), "+500.000 ₫");
  assert.equal(formatSignedVnd(-500_000), "-500.000 ₫");
  assert.equal(formatSignedVnd(0), "0 ₫");
  assert.match(formatCompactVnd(-1_500_000), /^-1,5 tr$/);

  const samplePnl: PnlReportView = {
    fromDate: "2026-11-01",
    toDate: "2026-12-01",
    generatedAtUtc: "2026-11-15T03:00:00Z",
    includeBackfilled: false,
    deliveredOrdersCount: 5,
    grossMerchandiseVnd: 10_000_000,
    shippingFeeRevenueVnd: 200_000,
    refundsVnd: 500_000,
    netRevenueVnd: 9_700_000,
    soldCogsVnd: 6_000_000,
    returnRestockCogsVnd: 300_000,
    cogsVnd: 5_700_000,
    grossProfitVnd: 4_000_000,
    operatingCostVnd: 1_200_000,
    operatingCostBreakdown: {
      shipmentShippingCostVnd: 500_000,
      shipmentReturnCostVnd: 50_000,
      codSettlementFeesVnd: 50_000,
      replacementOutCostVnd: 100_000,
      replacementReturnedCostVnd: 0,
      damageMovementCostVnd: 0,
      adjustmentStocktakeNetCostVnd: 0,
      lostShipmentNetCostVnd: 0,
      costCorrectionNetVnd: 0,
      operatingExpensesVnd: 500_000
    },
    contributionMargin1Vnd: 2_800_000,
    marketingExpenseVnd: 1_500_000,
    contributionMargin2Vnd: 1_300_000,
    fixedAndOtherExpenseVnd: 2_000_000,
    netProfitVnd: -700_000,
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

  const bars = buildPnlWaterfallBars(samplePnl);
  assert.equal(bars.length, 9);
  assert.equal(bars[0].code, "NR");
  assert.equal(bars[0].heightRatio, 1);
  assert.equal(bars[8].code, "NP");
  assert.equal(bars[8].tone, "negative");
  assert.equal(bars[8].value, -700_000);

  const zeroPnl: PnlReportView = {
    ...samplePnl,
    netRevenueVnd: 0,
    cogsVnd: 0,
    grossProfitVnd: 0,
    operatingCostVnd: 0,
    contributionMargin1Vnd: 0,
    marketingExpenseVnd: 0,
    contributionMargin2Vnd: 0,
    fixedAndOtherExpenseVnd: 0,
    netProfitVnd: 0
  };
  const zeroBars = buildPnlWaterfallBars(zeroPnl);
  assert.ok(zeroBars.every(bar => Number.isFinite(bar.heightRatio) && bar.heightRatio === 0));

  const channelBars = buildChannelChartBars([
    {
      key: "zalo_personal",
      deliveredOrdersCount: 3,
      grossMerchandiseVnd: 4_000_000,
      shippingFeeRevenueVnd: 100_000,
      refundsVnd: 0,
      netRevenueVnd: 4_100_000,
      soldCogsVnd: 2_500_000,
      returnRestockCogsVnd: 0,
      cogsVnd: 2_500_000,
      grossProfitVnd: 1_600_000,
      marketingExpenseVnd: 2_000_000,
      profitAfterMarketingVnd: -400_000
    }
  ]);
  assert.equal(channelBars[0].primaryRatio, 1);
  assert.equal(channelBars[0].secondaryValue, -400_000);

  const cashflowSample: CashflowReportView = {
    fromDate: "2026-11-01",
    toDate: "2026-12-01",
    generatedAtUtc: "2026-11-15T03:00:00Z",
    bankTransferInflowVnd: 3_000_000,
    bankTransferPaymentsCount: 2,
    cashInflowVnd: 500_000,
    cashPaymentsCount: 1,
    codSettlementGrossVnd: 2_000_000,
    codSettlementFeeVnd: 40_000,
    codSettlementNetReceivedVnd: 1_960_000,
    codSettlementsCount: 1,
    totalCashInflowVnd: 5_460_000,
    totalCashOutflowVnd: 300_000,
    netCashflowVnd: 5_160_000,
    pendingCodAmountVnd: 1_200_000,
    pendingCodPaymentsCount: 2,
    expensesInPeriodVnd: 2_500_000,
    refundBreakdown: {
      refundsCount: 1,
      returnVnd: 300_000,
      adjustmentVnd: 0,
      overpaymentVnd: 0,
      cancellationVnd: 0,
      bankTransferVnd: 300_000,
      cashVnd: 0
    }
  };
  const cfBars = buildCashflowChartBars(cashflowSample);
  assert.equal(cfBars.length, 4);
  assert.equal(cfBars[0].primaryRatio, 1);
});

test("BR-FIN-08 export filename parser extracts ASCII filename safely and rejects traversal", () => {
  assert.equal(BR_FIN_08_ACCOUNTING_NOTE, "Căn cứ ghi nhận do kế toán xác nhận");
  assert.equal(buildRevenueExportFallbackFilename(2026, 11), "doanh-thu-2026-11.xlsx");
  assert.equal(buildRevenueExportFallbackFilename(2026, null), "doanh-thu-2026.xlsx");

  assert.equal(
    parseContentDispositionFilename('attachment; filename="doanh-thu-2026-11.xlsx"', 2026, 11),
    "doanh-thu-2026-11.xlsx"
  );
  assert.equal(
    parseContentDispositionFilename("attachment; filename=doanh-thu-2026.xlsx", 2026),
    "doanh-thu-2026.xlsx"
  );
  assert.equal(
    parseContentDispositionFilename('attachment; filename="../../etc/passwd.xlsx"', 2026, 5),
    "doanh-thu-2026-05.xlsx"
  );
  assert.equal(
    parseContentDispositionFilename('attachment; filename="bad;name.exe"', 2026, 5),
    "doanh-thu-2026-05.xlsx"
  );
  assert.equal(parseContentDispositionFilename(null, 2026, 3), "doanh-thu-2026-03.xlsx");
});

test("Expense form validation enforces fixed day 01, marketing channel requirement, and positive integer VND", () => {
  const fixedWrongDay = validateExpenseForm({
    category: "fixed",
    subcategory: "Mặt bằng",
    amountVnd: "5000000",
    incurredOn: "2026-11-15",
    channel: "",
    description: "Thuê cửa hàng tháng 11"
  });
  assert.ok("errors" in fixedWrongDay);
  assert.match(fixedWrongDay.errors.incurredOn ?? "", /mùng 01/);

  const marketingMissingChannel = validateExpenseForm({
    category: "marketing",
    subcategory: "",
    amountVnd: "1000000",
    incurredOn: "2026-11-10",
    channel: "",
    description: "Chạy quảng cáo"
  });
  assert.ok("errors" in marketingMissingChannel);
  assert.match(marketingMissingChannel.errors.channel ?? "", /bắt buộc/);

  const decimalRejected = validateExpenseForm({
    category: "packaging",
    subcategory: "",
    amountVnd: "150.5",
    incurredOn: "2026-11-10",
    channel: "",
    description: "Hộp giấy"
  });
  assert.ok("errors" in decimalRejected);
  assert.match(decimalRejected.errors.amountVnd ?? "", /số nguyên dương/i);

  for (const badAmount of ["150,5", "0", "-100", "1e5", "   ", "150 000"]) {
    const res = validateExpenseForm({
      category: "packaging",
      subcategory: "",
      amountVnd: badAmount,
      incurredOn: "2026-11-10",
      channel: "",
      description: "Hộp giấy"
    });
    assert.ok("errors" in res, `Expected "${badAmount}" to be rejected`);
    assert.ok(res.errors.amountVnd, `Expected amountVnd error for "${badAmount}"`);
  }

  const validSimpleAmount = validateExpenseForm({
    category: "packaging",
    subcategory: "",
    amountVnd: "150000",
    incurredOn: "2026-11-10",
    channel: "",
    description: "Hộp giấy"
  });
  assert.ok("payload" in validSimpleAmount);
  assert.equal(validSimpleAmount.payload.amountVnd, 150_000);

  const valid = validateExpenseForm({
    category: "fixed",
    subcategory: "Mặt bằng",
    amountVnd: "5000000",
    incurredOn: "2026-11-01",
    channel: "",
    description: "Thuê cửa hàng tháng 11"
  });
  assert.ok("payload" in valid);
  assert.equal(valid.payload.amountVnd, 5_000_000);
  assert.equal(valid.payload.channel, null);
});

test("FinanceApi sends CSRF, Idempotency-Key, rowVersion, blob download, and maps 422 export_limit_exceeded", async () => {
  assert.notEqual(financeQueryKeys.root[0], "auth");

  const requests: Request[] = [];
  const admin = new AdminApi((async (request: Request) => {
    requests.push(request);
    const url = new URL(request.url);
    if (url.pathname === "/api/v1/admin/auth/csrf") {
      return Response.json({ token: "csrf-fin-1", actorId: "staff-fin" });
    }
    if (url.pathname === "/api/v1/admin/expenses/fixed/copy-from-month") {
      return Response.json({
        sourceMonth: "2026-10",
        targetMonth: "2026-11",
        targetIncurredOn: "2026-11-01",
        copiedCount: 2,
        skippedDuplicateCount: 1,
        totalCopiedAmountVnd: 8_000_000,
        createdIds: ["id-1", "id-2"]
      });
    }
    if (url.pathname === "/api/v1/admin/reports/revenue-export") {
      if (url.searchParams.get("year") === "2099") {
        return Response.json(
          { code: "export_limit_exceeded", title: "Vượt giới hạn xuất" },
          { status: 422 }
        );
      }
      return new Response(new Uint8Array([80, 75, 3, 4]), {
        status: 200,
        headers: {
          "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": 'attachment; filename="doanh-thu-2026-11.xlsx"'
        }
      });
    }
    return Response.json({ code: "not_found" }, { status: 404 });
  }) as typeof fetch);

  const financeApi = new FinanceApi(admin, "staff-fin");
  const copied = await financeApi.copyFixedExpenses(
    { sourceMonth: "2026-10", targetMonth: "2026-11" },
    "11111111-1111-4111-8111-111111111111"
  );
  assert.equal(copied.copiedCount, 2);
  const copyReq = requests.find(r => new URL(r.url).pathname.endsWith("/copy-from-month"));
  assert.equal(copyReq?.headers.get("Idempotency-Key"), "11111111-1111-4111-8111-111111111111");
  assert.equal(copyReq?.headers.get("X-CSRF-TOKEN"), "csrf-fin-1");

  const exported = await financeApi.downloadRevenueExport({ year: 2026, month: 11, includeBackfilled: false });
  assert.equal(exported.fileName, "doanh-thu-2026-11.xlsx");
  assert.equal(exported.blob.size, 4);

  await assert.rejects(
    financeApi.downloadRevenueExport({ year: 2099 }),
    (error: unknown) =>
      error instanceof ApiError
      && error.status === 422
      && error.code === "export_limit_exceeded"
      && /50\.000 dòng/.test(error.message)
  );
});
