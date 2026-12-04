import assert from "node:assert/strict";
import test from "node:test";
import { AdminApi, ApiError } from "../src/lib/api";
import {
  DASHBOARD_GC_TIME_MS,
  DASHBOARD_STALE_TIME_MS,
  DashboardApi,
  dashboardKey,
  formatCount,
  formatUpdatedTime,
  formatVietnamDate,
  formatVietnamMonth,
  formatVnd,
  hasAnyDashboardSection,
  parseOrdersDeepLink,
  parseSettlementDeepLink,
  type DashboardView
} from "../src/lib/dashboard-api";

const NativeRequest = globalThis.Request;
globalThis.Request = class extends NativeRequest {
  constructor(input: RequestInfo | URL, init?: RequestInit) {
    super(typeof input === "string" ? new URL(input, "https://admin.example.invalid") : input, init);
  }
};

const emptyNullDashboard: DashboardView = {
  generatedAtUtc: "2026-11-15T03:00:00Z",
  vietnamDate: "2026-11-15",
  orders: null,
  payments: null,
  inventory: null,
  customerCare: null,
  monthlyRevenue: null,
  operations: null
};

test("DashboardApi fetches /api/v1/admin/dashboard with credentials include and no-store", async () => {
  const requests: Request[] = [];
  const sample: DashboardView = {
    ...emptyNullDashboard,
    orders: { pendingConfirmationOrders: 3, confirmedOrders: 2, awaitingBankTransferOrders: 1, needsRefundOrders: 1 },
    payments: { unsettledCodCount: 4, unsettledCodAmountVnd: null, awaitingBankTransferAmountVnd: null }
  };
  const admin = new AdminApi((async (request: Request) => {
    requests.push(request);
    return Response.json(sample, { headers: { "Cache-Control": "no-store" } });
  }) as typeof fetch);

  const api = new DashboardApi(admin, "staff-1");
  const result = await api.get();
  assert.equal(requests.length, 1);
  assert.equal(new URL(requests[0].url).pathname, "/api/v1/admin/dashboard");
  assert.equal(requests[0].method, "GET");
  assert.equal(requests[0].credentials, "include");
  assert.equal(requests[0].cache, "no-store");
  assert.deepEqual(result, sample);
  assert.equal(result.payments?.unsettledCodAmountVnd, null);
  assert.equal(result.monthlyRevenue, null);
});

test("DashboardApi rejects non-OK responses with ApiError", async () => {
  const admin = new AdminApi((async () =>
    Response.json({ code: "forbidden" }, { status: 403 })) as typeof fetch);
  const api = new DashboardApi(admin, "staff-1");
  await assert.rejects(api.get(), (error: unknown) => error instanceof ApiError && error.status === 403);
});

test("Dashboard cache constants follow GAP-P216-03 and clearOtherQueries isolation", () => {
  assert.notEqual(dashboardKey[0], "auth");
  assert.equal(DASHBOARD_STALE_TIME_MS, 30_000);
  assert.ok(DASHBOARD_GC_TIME_MS >= DASHBOARD_STALE_TIME_MS);
});

test("parseOrdersDeepLink and parseSettlementDeepLink strictly whitelist non-PII parameters", () => {
  assert.deepEqual(parseOrdersDeepLink({ status: "pending", flag: "needs_refund" }), {
    status: "pending",
    flag: "needs_refund"
  });
  assert.deepEqual(parseOrdersDeepLink({ status: "confirmed" }), {
    status: "confirmed",
    flag: undefined
  });
  // Unknown values and any PII-like `q` parameter must be ignored completely.
  assert.deepEqual(
    parseOrdersDeepLink({ status: "invalid", flag: "secret", q: "0912345678" } as unknown as { status?: string; flag?: string }),
    { status: undefined, flag: undefined }
  );
  assert.equal(parseSettlementDeepLink({ type: "bank_transfer" }), "bank_transfer");
  assert.equal(parseSettlementDeepLink({ type: "cod" }), "cod");
  assert.equal(parseSettlementDeepLink({ type: "unknown" }), "cod");
  assert.equal(parseSettlementDeepLink({}), "cod");
});

test("Dashboard formatting and null-gating helpers preserve negative NR and null sections", () => {
  assert.equal(formatCount(1250), "1.250");
  assert.equal(formatVnd(1_150_000), "1.150.000 ₫");
  assert.equal(formatVnd(0), "0 ₫");
  assert.equal(formatVnd(-250_000), "-250.000 ₫");
  assert.equal(formatVietnamMonth("2026-11"), "Tháng 11/2026");
  assert.equal(formatVietnamDate("2026-11-15"), "15/11/2026");
  assert.match(formatUpdatedTime("2026-11-15T03:00:00Z"), /10:00:00.*15\/11\/2026|15\/11\/2026.*10:00:00/);
  assert.equal(hasAnyDashboardSection(emptyNullDashboard), false);
  assert.equal(hasAnyDashboardSection({ ...emptyNullDashboard, operations: { deadOutboxCount: 0 } }), true);
});
