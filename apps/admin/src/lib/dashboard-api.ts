import type { components } from "@teapremium/api-client";
import { AdminApi, ApiError } from "./api";
import type { OrderQuery } from "./orders-api";

type Schemas = components["schemas"];
export type DashboardView = Schemas["DashboardView"];
export type DashboardOrdersSummary = Schemas["DashboardOrdersSummary"];
export type DashboardPaymentsSummary = Schemas["DashboardPaymentsSummary"];
export type DashboardInventorySummary = Schemas["DashboardInventorySummary"];
export type DashboardCustomerCareSummary = Schemas["DashboardCustomerCareSummary"];
export type DashboardMonthlyRevenueSummary = Schemas["DashboardMonthlyRevenueSummary"];
export type DashboardOperationsSummary = Schemas["DashboardOperationsSummary"];

// Must NOT start with "auth" so AdminRuntime.clearOtherQueries() automatically purges dashboard data on logout / 401 / identity or permission change.
export const dashboardKey = ["dashboard"] as const;
export const DASHBOARD_STALE_TIME_MS = 30_000;
export const DASHBOARD_GC_TIME_MS = 60_000;

const ALLOWED_ORDER_STATUSES = new Set<NonNullable<OrderQuery["status"]>>([
  "pending",
  "confirmed",
  "shipping",
  "delivered",
  "delivery_failed",
  "cancelled"
]);

const ALLOWED_ORDER_FLAGS = new Set<NonNullable<OrderQuery["flag"]>>([
  "needs_refund",
  "overpaid",
  "expiring"
]);

export type OrderDeepLinkFilters = {
  status?: NonNullable<OrderQuery["status"]>;
  flag?: NonNullable<OrderQuery["flag"]>;
};

export type SettlementTabType = "cod" | "bank_transfer";

/**
 * Strictly whitelists structured non-PII URL filters for /orders.
 * Never reads or forwards free-text search terms (`q`) from the URL.
 */
export function parseOrdersDeepLink(params: { status?: string; flag?: string }): OrderDeepLinkFilters {
  const status = params.status && ALLOWED_ORDER_STATUSES.has(params.status as NonNullable<OrderQuery["status"]>)
    ? (params.status as NonNullable<OrderQuery["status"]>)
    : undefined;
  const flag = params.flag && ALLOWED_ORDER_FLAGS.has(params.flag as NonNullable<OrderQuery["flag"]>)
    ? (params.flag as NonNullable<OrderQuery["flag"]>)
    : undefined;
  return { status, flag };
}

export function parseSettlementDeepLink(params: { type?: string }): SettlementTabType {
  return params.type === "bank_transfer" ? "bank_transfer" : "cod";
}

function required<T>(data: T | undefined): T {
  if (data === undefined) throw new ApiError(502, {});
  return data;
}

export class DashboardApi {
  private readonly client;
  constructor(admin: AdminApi, readonly actorId: string) {
    this.client = admin.forActor(actorId);
  }

  async get(signal?: AbortSignal): Promise<DashboardView> {
    return required((await this.client.GET("/api/v1/admin/dashboard", { signal })).data);
  }
}

const integerFormatter = new Intl.NumberFormat("vi-VN");

export function formatCount(value: number): string {
  return integerFormatter.format(value);
}

export function formatVnd(value: number): string {
  const prefix = value < 0 ? "-" : "";
  return `${prefix}${integerFormatter.format(Math.abs(value))} ₫`;
}

export function formatVietnamMonth(month: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(month);
  if (!match) return month;
  return `Tháng ${Number(match[2])}/${match[1]}`;
}

export function formatVietnamDate(dateIso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateIso);
  if (!match) return dateIso;
  return `${match[3]}/${match[2]}/${match[1]}`;
}

export function formatUpdatedTime(isoUtc: string): string {
  const date = new Date(isoUtc);
  if (Number.isNaN(date.getTime())) return isoUtc;
  return new Intl.DateTimeFormat("vi-VN", {
    timeZone: "Asia/Ho_Chi_Minh",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    day: "2-digit",
    month: "2-digit",
    year: "numeric"
  }).format(date);
}

export function hasAnyDashboardSection(data: DashboardView): boolean {
  return Boolean(
    data.orders
    || data.payments
    || data.inventory
    || data.customerCare
    || data.monthlyRevenue
    || data.operations
  );
}
