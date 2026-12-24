"use client";

import { memo, useCallback, useMemo, type ReactNode } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  Calendar,
  ChartNoAxesCombined,
  ClipboardPlus,
  Clock,
  CreditCard,
  FileText,
  HeartHandshake,
  LayoutDashboard,
  Megaphone,
  Package,
  PackagePlus,
  Plus,
  RefreshCw,
  SearchCheck,
  Settings,
  ShieldCheck,
  ShoppingBag,
  TrendingUp,
  UserPlus,
  UserRoundCog,
  Users,
  Warehouse
} from "lucide-react";
import { LIVE_REFRESH_MS, type Auth } from "../../lib/api";
import { cn } from "../../lib/cn";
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
  type DashboardMonthlyRevenueSummary,
  type DashboardOrdersSummary,
  type DashboardPaymentsSummary,
  type DashboardView
} from "../../lib/dashboard-api";
import { visibleNavigation } from "../../lib/navigation";
import { productRoute } from "../../lib/products-api";
import { useAdmin } from "../providers";
import {
  Badge,
  Button,
  buttonClassName,
  EmptyState,
  FormErrorBanner,
  SectionCard,
  SectionCardBody,
  SectionCardFooter,
  SectionCardHeader,
  StatusBadge,
  useToast
} from "../ui/index";

const workspaceIcons = {
  home: LayoutDashboard,
  package: Package,
  warehouse: Warehouse,
  orders: ShoppingBag,
  users: Users,
  megaphone: Megaphone,
  file: FileText,
  search: SearchCheck,
  chart: ChartNoAxesCombined,
  settings: Settings,
  staff: UserRoundCog
};

function workspaceDescription(path: string): string {
  switch (path) {
    case "/catalog":
      return "Quản lý sản phẩm và danh mục";
    case "/inventory":
      return "Tồn kho, sổ kho, phiếu nhập và kiểm kê";
    case "/orders":
      return "Tạo đơn, giao hàng và đối soát";
    case "/customers":
      return "Danh sách khách, hồ sơ 360°, hẹn chăm sóc và import";
    case "/marketing":
      return "Chiến dịch Zalo, liên kết theo dõi, giới thiệu & mã giảm giá";
    case "/content":
      return "Bài viết, trang, tác giả và chuyển hướng";
    case "/seo":
      return "SEO Audit, điểm SEO và xử lý lỗi 404";
    case "/finance":
      return "Báo cáo lãi lỗ, kênh, dòng tiền, chi phí và xuất Excel";
    default:
      return "Chưa triển khai";
  }
}

const percentFormatter = new Intl.NumberFormat("vi-VN", {
  maximumFractionDigits: 1
});

function parseIsoDateUtcMs(dateIso: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateIso);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const ms = Date.UTC(year, month - 1, day);
  return Number.isNaN(ms) ? null : ms;
}

function computeVietnamMonthProgress(
  vietnamDate: string,
  fromDateVn: string,
  toDateVn: string
): { elapsedDays: number; totalDays: number; percent: number } | null {
  const currentMs = parseIsoDateUtcMs(vietnamDate);
  const fromMs = parseIsoDateUtcMs(fromDateVn);
  const toMs = parseIsoDateUtcMs(toDateVn);
  if (currentMs === null || fromMs === null || toMs === null || toMs < fromMs) {
    return null;
  }
  const dayMs = 86_400_000;
  const totalDays = Math.round((toMs - fromMs) / dayMs) + 1;
  const rawElapsed = Math.round((currentMs - fromMs) / dayMs) + 1;
  const elapsedDays = Math.min(totalDays, Math.max(0, rawElapsed));
  const percent = totalDays > 0 ? Math.round((elapsedDays / totalDays) * 100) : 0;
  return { elapsedDays, totalDays, percent };
}

interface QuickActionItem {
  readonly id: string;
  readonly href: string;
  readonly label: string;
  readonly variant: "primary" | "outline";
  readonly icon: ReactNode;
}

function getQuickActions(permissions: readonly string[]): QuickActionItem[] {
  const perms = new Set(permissions);
  const actions: QuickActionItem[] = [];

  if (perms.has("orders.write")) {
    actions.push({
      id: "quick-new-order",
      href: "/orders/new",
      label: "Tạo đơn nhanh",
      variant: "primary",
      icon: <Plus size={14} aria-hidden="true" />
    });
  }
  if (perms.has("catalog.write")) {
    actions.push({
      id: "quick-new-product",
      href: "/catalog/products/new",
      label: "Thêm sản phẩm",
      variant: "outline",
      icon: <PackagePlus size={14} aria-hidden="true" />
    });
  }
  if (perms.has("inventory.read") && perms.has("inventory.write")) {
    actions.push({
      id: "quick-new-receipt",
      href: "/inventory/receipts/new",
      label: "Tạo phiếu nhập",
      variant: "outline",
      icon: <ClipboardPlus size={14} aria-hidden="true" />
    });
  }
  if (perms.has("customers.write")) {
    actions.push({
      id: "quick-new-customer",
      href: "/customers/new",
      label: "Thêm khách hàng",
      variant: "outline",
      icon: <UserPlus size={14} aria-hidden="true" />
    });
  }
  if (
    perms.has("finance.read") ||
    perms.has("finance.write") ||
    perms.has("marketing.spend")
  ) {
    actions.push({
      id: "quick-open-finance",
      href: "/finance",
      label: "Mở báo cáo tài chính",
      variant: "outline",
      icon: <ChartNoAxesCombined size={14} aria-hidden="true" />
    });
  }

  return actions;
}

type KpiTone = "default" | "highlight" | "warn" | "danger";

const KPI_TONE_STYLES: Record<
  KpiTone,
  {
    border: string;
    accentBar: string;
    iconBox: string;
    value: string;
  }
> = {
  default: {
    border: "border-[var(--border)] hover:border-[var(--primary-border)]",
    accentBar: "",
    iconBox: "bg-[var(--accent)] text-[var(--fg-2)]",
    value: "text-[var(--fg)]"
  },
  highlight: {
    border: "border-[var(--primary-border)] hover:border-[var(--primary)]",
    accentBar: "border-l-[3px] border-l-[var(--primary)]",
    iconBox: "bg-[var(--primary-soft)] text-[var(--primary-ink)]",
    value: "text-[var(--primary-ink)]"
  },
  warn: {
    border: "border-[var(--warn)]/60 hover:border-[var(--warn)]",
    accentBar: "border-l-[3px] border-l-[var(--warn)]",
    iconBox: "bg-[var(--warn-bg)] text-[var(--warn-fg)]",
    value: "text-[var(--warn-fg)]"
  },
  danger: {
    border: "border-[var(--bad)]/45 hover:border-[var(--bad)]",
    accentBar: "border-l-[3px] border-l-[var(--bad)]",
    iconBox: "bg-[var(--bad-bg)] text-[var(--bad-fg)]",
    value: "text-[var(--bad-fg)]"
  }
};

interface KpiLinkCardProps {
  href: string;
  label: string;
  value: string;
  meta: string;
  tone?: KpiTone;
  accentBar?: boolean;
  dangerTint?: boolean;
  horizontal?: boolean;
  icon: ReactNode;
}

const KpiLinkCard = memo(function KpiLinkCard({
  href,
  label,
  value,
  meta,
  tone = "default",
  accentBar = false,
  dangerTint = false,
  horizontal = false,
  icon
}: KpiLinkCardProps) {
  const styles = KPI_TONE_STYLES[tone];
  const surfaceClass =
    tone === "danger" && dangerTint ? "bg-[var(--bad-bg)]/35" : "bg-[var(--bg)]";

  return (
    <Link
      href={href}
      className={cn(
        "group flex min-w-0 rounded-[var(--radius-card)] border p-4 shadow-[var(--shadow-xs)] transition-all hover:shadow-[var(--shadow-sm)]",
        horizontal
          ? "flex-col justify-between gap-3 sm:flex-row sm:items-center"
          : "flex-col justify-between gap-3",
        surfaceClass,
        styles.border,
        accentBar && styles.accentBar
      )}
    >
      <div className="flex min-w-0 items-start justify-between gap-2.5">
        <span className="min-w-0 text-[13px] font-medium leading-5 text-[var(--fg-2)]">
          {label}
        </span>
        <span
          aria-hidden="true"
          className={cn(
            "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[var(--radius-md)] transition-transform group-hover:scale-[1.04]",
            styles.iconBox
          )}
        >
          {icon}
        </span>
      </div>
      <strong
        className={cn(
          "block text-[28px] font-bold leading-none tracking-[-0.025em] tabular-nums",
          styles.value
        )}
      >
        {value}
      </strong>
      <span className="min-w-0 break-words text-[12px] leading-relaxed text-[var(--muted)]">
        {meta}
      </span>
    </Link>
  );
});

const WorkloadDistributionStrip = memo(function WorkloadDistributionStrip({
  orders,
  payments
}: {
  orders: DashboardOrdersSummary | null;
  payments: DashboardPaymentsSummary | null;
}) {
  const segments = useMemo(() => {
    const list: Array<{
      id: string;
      label: string;
      count: number;
      barClass: string;
      dotClass: string;
    }> = [];

    if (orders !== null) {
      list.push(
        {
          id: "urgent",
          label: "Cần xử lý gấp",
          count: orders.pendingConfirmationOrders + orders.needsRefundOrders,
          barClass: "bg-[var(--bad)]",
          dotClass: "bg-[var(--bad)]"
        },
        {
          id: "fulfillment",
          label: "Đóng gói & giao",
          count: orders.confirmedOrders,
          barClass: "bg-[var(--primary)]",
          dotClass: "bg-[var(--primary)]"
        }
      );
    }

    if (orders !== null || payments !== null) {
      list.push({
        id: "settlement",
        label: "Chờ thu & đối soát",
        count:
          (orders?.awaitingBankTransferOrders ?? 0) +
          (payments?.unsettledCodCount ?? 0),
        barClass: "bg-[var(--tea)]",
        dotClass: "bg-[var(--tea)]"
      });
    }

    return list;
  }, [orders, payments]);

  const totalCount = segments.reduce((sum, item) => sum + item.count, 0);

  const hasPendingCashAmounts =
    payments !== null &&
    (payments.unsettledCodAmountVnd != null ||
      payments.awaitingBankTransferAmountVnd != null);
  const totalPendingCashVnd = hasPendingCashAmounts
    ? (payments?.unsettledCodAmountVnd ?? 0) +
      (payments?.awaitingBankTransferAmountVnd ?? 0)
    : 0;

  return (
    <div className="min-w-0 rounded-[var(--radius)] border border-[var(--border-soft)] bg-[var(--canvas)] px-3.5 py-3">
      <div
        aria-hidden="true"
        className="flex h-2 w-full overflow-hidden rounded-full bg-[var(--border-soft)]"
      >
        {totalCount > 0 ? (
          segments.map((segment) =>
            segment.count > 0 ? (
              <span
                key={segment.id}
                className={cn(
                  "h-full transition-all first:rounded-l-full last:rounded-r-full",
                  segment.barClass
                )}
                style={{
                  width: `${(segment.count / totalCount) * 100}%`,
                  minWidth: "6px"
                }}
              />
            ) : null
          )
        ) : (
          <span className="h-full w-full rounded-full bg-[var(--primary-border)]" />
        )}
      </div>

      <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[12px] text-[var(--fg-2)]">
        {segments.map((segment) => (
          <span key={segment.id} className="inline-flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className={cn("h-2 w-2 shrink-0 rounded-full", segment.dotClass)}
            />
            <span className="text-[var(--muted)]">{segment.label}:</span>
            <strong className="font-semibold text-[var(--fg)] tabular-nums">
              {formatCount(segment.count)}
            </strong>
          </span>
        ))}
      </div>

      {hasPendingCashAmounts && totalPendingCashVnd > 0 && (
        <p className="mt-2.5 border-t border-[var(--border-soft)] pt-2 text-[12.5px] font-medium text-[var(--fg-2)] tabular-nums">
          Tổng tiền chờ thu &amp; đối soát:{" "}
          <span className="font-semibold text-[var(--tea)]">
            {formatVnd(totalPendingCashVnd)}
          </span>
        </p>
      )}
    </div>
  );
});

const RevenueCompositionChart = memo(function RevenueCompositionChart({
  revenue
}: {
  revenue: DashboardMonthlyRevenueSummary;
}) {
  const grossMerchandise = Math.max(0, revenue.grossMerchandiseVnd);
  const shippingFee = Math.max(0, revenue.shippingFeeVnd);
  const refunds = Math.max(0, revenue.refundsVnd);
  const grossInflow = grossMerchandise + shippingFee;
  const isNegative = revenue.netRevenueVnd < 0;
  const absNet = Math.abs(revenue.netRevenueVnd);
  const maxScale = Math.max(grossInflow, refunds, absNet, 1);
  const hasAnyValue = grossInflow > 0 || refunds > 0 || absNet > 0;

  const trackWidth = 360;
  const toWidth = (value: number) =>
    hasAnyValue && value > 0
      ? Math.max(3, Math.min(trackWidth, (value / maxScale) * trackWidth))
      : 0;

  const r1Width = toWidth(grossMerchandise);
  const sWidth =
    hasAnyValue && shippingFee > 0
      ? Math.max(3, Math.min(trackWidth - r1Width, (shippingFee / maxScale) * trackWidth))
      : 0;
  const nrWidth = !isNegative ? toWidth(revenue.netRevenueVnd) : 0;
  const rfWidth = isNegative
    ? toWidth(refunds)
    : hasAnyValue && refunds > 0
      ? Math.max(3, Math.min(trackWidth - nrWidth, (refunds / maxScale) * trackWidth))
      : 0;
  const rfStart = isNegative ? 0 : nrWidth;
  const gap = !isNegative && nrWidth > 0 && rfWidth > 4 ? 2 : 0;

  const chartSummary = `Cấu thành doanh thu thuần: tiền hàng R1 ${formatVnd(revenue.grossMerchandiseVnd)}, cộng phí vận chuyển S ${formatVnd(revenue.shippingFeeVnd)}, trừ hoàn tiền RF ${formatVnd(revenue.refundsVnd)}, bằng doanh thu thuần NR ${formatVnd(revenue.netRevenueVnd)}`;

  return (
    <div className="min-w-0 space-y-2 rounded-[var(--radius)] border border-[var(--border-soft)] bg-[var(--canvas)] px-3.5 py-3">
      <svg
        viewBox="0 0 360 44"
        role="img"
        aria-label={chartSummary}
        className="block h-11 w-full overflow-visible"
        preserveAspectRatio="none"
      >
        {/* Row 1: Gross inflow (R1 + S) */}
        <rect
          x={0}
          y={4}
          width={trackWidth}
          height={12}
          rx={6}
          fill="var(--border-soft)"
        />
        {r1Width > 0 && (
          <rect
            x={0}
            y={4}
            width={r1Width}
            height={12}
            rx={6}
            fill="var(--primary)"
          />
        )}
        {sWidth > 0 && (
          <rect
            x={r1Width + (r1Width > 0 && sWidth > 4 ? 1.5 : 0)}
            y={4}
            width={Math.max(2, sWidth - (r1Width > 0 && sWidth > 4 ? 1.5 : 0))}
            height={12}
            rx={4}
            fill="var(--ok)"
          />
        )}

        {/* Row 2: Net revenue (NR) & refund deduction (RF) */}
        <rect
          x={0}
          y={24}
          width={trackWidth}
          height={12}
          rx={6}
          fill="var(--border-soft)"
        />
        {!isNegative && nrWidth > 0 && (
          <rect
            x={0}
            y={24}
            width={nrWidth}
            height={12}
            rx={6}
            fill="var(--primary-active-bar)"
          />
        )}
        {rfWidth > 0 && (
          <rect
            x={rfStart + gap}
            y={24}
            width={Math.max(2, rfWidth - gap)}
            height={12}
            rx={isNegative ? 6 : 4}
            fill={isNegative ? "var(--bad)" : "var(--tea)"}
          />
        )}

        {!isNegative && nrWidth > 0 && rfWidth > 0 && (
          <line
            x1={nrWidth}
            y1={2}
            x2={nrWidth}
            y2={38}
            stroke="var(--border)"
            strokeWidth={1.25}
            strokeDasharray="2 2"
          />
        )}
      </svg>

      <div
        aria-hidden="true"
        className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11.5px] text-[var(--muted)]"
      >
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-[var(--primary)]" />
            R1
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-[var(--ok)]" />
            + S
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              className={cn(
                "h-2 w-2 rounded-full",
                isNegative ? "bg-[var(--bad)]" : "bg-[var(--tea)]"
              )}
            />
            − RF
          </span>
        </div>
        <span className="inline-flex items-center gap-1.5 font-medium text-[var(--fg-2)]">
          <span
            className={cn(
              "h-2 w-2 rounded-full",
              isNegative ? "bg-[var(--bad)]" : "bg-[var(--primary-active-bar)]"
            )}
          />
          → NR
        </span>
      </div>
    </div>
  );
});

const MonthlyRevenueDeck = memo(function MonthlyRevenueDeck({
  revenue,
  vietnamDate,
  colSpanClass,
  isRefetching
}: {
  revenue: DashboardMonthlyRevenueSummary;
  vietnamDate: string;
  colSpanClass: string;
  isRefetching: boolean;
}) {
  const monthProgress = useMemo(
    () =>
      computeVietnamMonthProgress(
        vietnamDate,
        revenue.fromDateVn,
        revenue.toDateVn
      ),
    [revenue.fromDateVn, revenue.toDateVn, vietnamDate]
  );

  const grossInflow = revenue.grossMerchandiseVnd + revenue.shippingFeeVnd;
  const avgOrderR1Vnd =
    revenue.deliveredOrdersCount > 0
      ? Math.round(revenue.grossMerchandiseVnd / revenue.deliveredOrdersCount)
      : null;
  const refundRateLabel =
    revenue.deliveredOrdersCount > 0 && grossInflow > 0
      ? `${percentFormatter.format((revenue.refundsVnd / grossInflow) * 100)}%`
      : null;

  return (
    <section
      className={cn(
        "flex min-w-0 flex-col gap-3 transition-opacity",
        colSpanClass,
        isRefetching && "opacity-65"
      )}
      aria-labelledby="dashboard-revenue-heading"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2
          id="dashboard-revenue-heading"
          className="text-[17px] font-semibold tracking-[-0.015em] text-[var(--fg)]"
        >
          Doanh thu {formatVietnamMonth(revenue.month)}
        </h2>
        <Link
          href="/finance"
          className="inline-flex items-center gap-1 text-[13px] font-medium text-[var(--primary-hover)] transition-colors hover:text-[var(--primary-ink)] hover:underline"
        >
          <span>Chi tiết P&amp;L</span>
          <ArrowRight size={14} aria-hidden="true" />
        </Link>
      </div>

      <SectionCard className="flex flex-1 flex-col overflow-hidden">
        <SectionCardHeader className="bg-[var(--canvas)]">
          <div className="flex min-w-0 items-center gap-2">
            <span
              aria-hidden="true"
              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[var(--radius-md)] bg-[var(--primary-soft)] text-[var(--primary-ink)]"
            >
              <TrendingUp size={15} />
            </span>
            <span className="text-[13px] font-semibold text-[var(--fg)]">
              Doanh thu thuần (NR)
            </span>
          </div>

          {monthProgress ? (
            <div className="flex items-center gap-2">
              <span className="text-[12px] font-medium text-[var(--fg-2)] tabular-nums">
                Ngày {monthProgress.elapsedDays}/{monthProgress.totalDays}
              </span>
              <span
                aria-hidden="true"
                className="h-1.5 w-14 overflow-hidden rounded-full bg-[var(--border)]"
              >
                <span
                  className="block h-full rounded-full bg-[var(--primary)]"
                  style={{ width: `${monthProgress.percent}%` }}
                />
              </span>
            </div>
          ) : (
            <Badge tone="primary">BR-FIN-01/02</Badge>
          )}
        </SectionCardHeader>

        <SectionCardBody className="flex flex-1 flex-col justify-between gap-4">
          <div className="min-w-0 space-y-1">
            <strong
              className={cn(
                "block break-words text-3xl font-semibold leading-tight tracking-[-0.03em] tabular-nums",
                revenue.netRevenueVnd < 0
                  ? "text-[var(--bad-fg)]"
                  : "text-[var(--primary-ink)]"
              )}
            >
              {formatVnd(revenue.netRevenueVnd)}
            </strong>
            <p className="text-[12px] leading-relaxed text-[var(--muted)]">
              NR = R1 + S − RF · Đơn đã giao giờ VN (không gồm đơn lịch sử, giá vốn hay lãi ròng).
            </p>
          </div>

          <RevenueCompositionChart revenue={revenue} />

          <dl className="m-0 grid min-w-0 grid-cols-2 gap-2.5">
            <div className="min-w-0 rounded-[var(--radius)] border border-[var(--border-soft)] bg-[var(--canvas)] px-3 py-2.5">
              <dt className="text-[12px] font-medium text-[var(--muted)]">
                Tiền hàng (R1)
              </dt>
              <dd className="mt-1 break-words text-[15px] font-bold text-[var(--fg)] tabular-nums sm:text-[16px]">
                {formatVnd(revenue.grossMerchandiseVnd)}
              </dd>
            </div>
            <div className="min-w-0 rounded-[var(--radius)] border border-[var(--border-soft)] bg-[var(--canvas)] px-3 py-2.5">
              <dt className="text-[12px] font-medium text-[var(--muted)]">
                Phí vận chuyển (S)
              </dt>
              <dd className="mt-1 break-words text-[15px] font-bold text-[var(--fg)] tabular-nums sm:text-[16px]">
                {formatVnd(revenue.shippingFeeVnd)}
              </dd>
            </div>
            <div className="min-w-0 rounded-[var(--radius)] border border-[var(--border-soft)] bg-[var(--canvas)] px-3 py-2.5">
              <dt className="text-[12px] font-medium text-[var(--muted)]">
                Hoàn tiền (RF)
              </dt>
              <dd className="mt-1 break-words text-[15px] font-bold text-[var(--fg)] tabular-nums sm:text-[16px]">
                {formatVnd(revenue.refundsVnd)}
              </dd>
            </div>
            <div className="min-w-0 rounded-[var(--radius)] border border-[var(--border-soft)] bg-[var(--canvas)] px-3 py-2.5">
              <dt className="text-[12px] font-medium text-[var(--muted)]">
                Đơn đã giao
              </dt>
              <dd className="mt-1 break-words text-[15px] font-bold text-[var(--fg)] tabular-nums sm:text-[16px]">
                {formatCount(revenue.deliveredOrdersCount)}
              </dd>
            </div>
          </dl>
        </SectionCardBody>

        <SectionCardFooter className="border-[var(--border-soft)] bg-[var(--canvas)] text-[12px] text-[var(--muted)]">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 tabular-nums">
            {avgOrderR1Vnd !== null && (
              <span className="font-medium text-[var(--fg-2)]">
                TB/đơn (R1): {formatVnd(avgOrderR1Vnd)}
              </span>
            )}
            {refundRateLabel !== null && (
              <span className="font-medium text-[var(--fg-2)]">
                Tỷ lệ hoàn: {refundRateLabel}
              </span>
            )}
          </div>
          <span className="tabular-nums">
            Kỳ {formatVietnamDate(revenue.fromDateVn)}–{formatVietnamDate(revenue.toDateVn)} · BR-FIN-01/02
          </span>
        </SectionCardFooter>
      </SectionCard>
    </section>
  );
});

function DashboardSkeleton() {
  return (
    <section
      role="status"
      aria-live="polite"
      aria-busy="true"
      aria-label="Đang tải tổng quan"
      className="min-w-0 space-y-6"
    >
      <span className="sr-only">Đang tải số liệu tổng quan…</span>

      {/* Tier 2 Bento 7 : 5 skeleton */}
      <div className="grid min-w-0 grid-cols-1 gap-5 xl:grid-cols-12">
        <div className="min-w-0 space-y-3 xl:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="h-5 w-44 max-w-full animate-pulse rounded-[var(--radius-sm)] bg-[var(--accent)]" />
            <div className="h-5 w-32 animate-pulse rounded-full bg-[var(--border-soft)]" />
          </div>
          <div className="space-y-2.5 rounded-[var(--radius)] border border-[var(--border-soft)] bg-[var(--canvas)] px-3.5 py-3">
            <div className="h-2 w-full animate-pulse rounded-full bg-[var(--border-soft)]" />
            <div className="flex flex-wrap gap-4">
              <div className="h-3.5 w-28 animate-pulse rounded bg-[var(--border-soft)]" />
              <div className="h-3.5 w-28 animate-pulse rounded bg-[var(--border-soft)]" />
              <div className="h-3.5 w-32 animate-pulse rounded bg-[var(--border-soft)]" />
            </div>
          </div>
          <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
            {Array.from({ length: 2 }).map((_, index) => (
              <div
                key={`top-${index}`}
                className="min-w-0 space-y-3 rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--bg)] p-4"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="h-4 w-32 max-w-[75%] animate-pulse rounded bg-[var(--border-soft)]" />
                  <div className="h-8 w-8 shrink-0 animate-pulse rounded-[var(--radius-md)] bg-[var(--accent)]" />
                </div>
                <div className="h-7 w-14 animate-pulse rounded bg-[var(--accent)]" />
                <div className="h-3.5 w-40 max-w-[85%] animate-pulse rounded bg-[var(--border-soft)]" />
              </div>
            ))}
          </div>
          <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-3">
            {Array.from({ length: 3 }).map((_, index) => (
              <div
                key={`bot-${index}`}
                className="min-w-0 space-y-3 rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--bg)] p-4"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="h-4 w-28 max-w-[75%] animate-pulse rounded bg-[var(--border-soft)]" />
                  <div className="h-8 w-8 shrink-0 animate-pulse rounded-[var(--radius-md)] bg-[var(--accent)]" />
                </div>
                <div className="h-7 w-12 animate-pulse rounded bg-[var(--accent)]" />
                <div className="h-3.5 w-32 max-w-[85%] animate-pulse rounded bg-[var(--border-soft)]" />
              </div>
            ))}
          </div>
        </div>

        <div className="min-w-0 space-y-3 xl:col-span-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="h-5 w-40 max-w-full animate-pulse rounded-[var(--radius-sm)] bg-[var(--accent)]" />
            <div className="h-4 w-24 animate-pulse rounded bg-[var(--border-soft)]" />
          </div>
          <div className="min-w-0 overflow-hidden rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--bg)]">
            <div className="flex items-center justify-between border-b border-[var(--border-soft)] bg-[var(--canvas)] px-4 py-3">
              <div className="h-5 w-36 animate-pulse rounded bg-[var(--border-soft)]" />
              <div className="h-4 w-24 animate-pulse rounded bg-[var(--border-soft)]" />
            </div>
            <div className="space-y-4 p-4">
              <div className="space-y-2">
                <div className="h-9 w-48 max-w-full animate-pulse rounded bg-[var(--accent)]" />
                <div className="h-3.5 w-60 max-w-full animate-pulse rounded bg-[var(--border-soft)]" />
              </div>
              <div className="h-16 w-full animate-pulse rounded-[var(--radius)] bg-[var(--canvas)]" />
              <div className="grid min-w-0 grid-cols-2 gap-2.5">
                {Array.from({ length: 4 }).map((_, index) => (
                  <div
                    key={index}
                    className="min-w-0 space-y-2 rounded-[var(--radius)] border border-[var(--border-soft)] bg-[var(--canvas)] px-3 py-2.5"
                  >
                    <div className="h-3 w-20 max-w-full animate-pulse rounded bg-[var(--border-soft)]" />
                    <div className="h-5 w-24 max-w-full animate-pulse rounded bg-[var(--accent)]" />
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Tier 3 alerts row skeleton */}
      <div className="space-y-3">
        <div className="h-5 w-52 max-w-full animate-pulse rounded-[var(--radius-sm)] bg-[var(--accent)]" />
        <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: 4 }).map((_, index) => (
            <div
              key={`alert-${index}`}
              className="min-w-0 space-y-3 rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--bg)] p-4"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="h-4 w-32 max-w-[75%] animate-pulse rounded bg-[var(--border-soft)]" />
                <div className="h-8 w-8 shrink-0 animate-pulse rounded-[var(--radius-md)] bg-[var(--accent)]" />
              </div>
              <div className="h-7 w-14 animate-pulse rounded bg-[var(--accent)]" />
              <div className="h-3.5 w-40 max-w-[85%] animate-pulse rounded bg-[var(--border-soft)]" />
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

export function DashboardScreen({ auth }: { auth: Auth }) {
  const { api } = useAdmin();
  const toast = useToast();
  const dashboardApi = useMemo(
    () => new DashboardApi(api, auth.user.id),
    [api, auth.user.id]
  );
  const permissionsSignature = useMemo(
    () => [...auth.user.permissions].sort().join("|"),
    [auth.user.permissions]
  );
  const canWritePayments = auth.user.permissions.includes("payments.write");
  const quickActions = useMemo(
    () => getQuickActions(auth.user.permissions),
    [auth.user.permissions]
  );
  const workspaceItems = useMemo(
    () =>
      visibleNavigation(auth.user.permissions).filter(
        (item) => item.path !== "/"
      ),
    [auth.user.permissions]
  );

  const dashboard = useQuery<DashboardView>({
    queryKey: [...dashboardKey, auth.user.id, permissionsSignature],
    queryFn: ({ signal }) => dashboardApi.get(signal),
    staleTime: DASHBOARD_STALE_TIME_MS,
    gcTime: DASHBOARD_GC_TIME_MS,
    refetchInterval: LIVE_REFRESH_MS,
    refetchOnWindowFocus: false
  });

  const handleManualRefresh = useCallback(async () => {
    const result = await dashboard.refetch();
    if (result.isError) {
      toast.error(
        "Không thể làm mới tổng quan",
        "Vui lòng kiểm tra kết nối và thử lại."
      );
    } else {
      toast.success("Đã cập nhật số liệu tổng quan");
    }
  }, [dashboard, toast]);

  const data = dashboard.data;
  const hasSections = data ? hasAnyDashboardSection(data) : false;
  const isRefetching = dashboard.isFetching && !dashboard.isPending;

  const hasOrdersOrPayments =
    data !== undefined && (data.orders !== null || data.payments !== null);
  const hasMonthlyRevenue =
    data !== undefined && data.monthlyRevenue !== null;
  const hasBothDeckPanels = hasOrdersOrPayments && hasMonthlyRevenue;

  const ordersColSpanClass = hasBothDeckPanels
    ? "xl:col-span-7"
    : "xl:col-span-12";
  const revenueColSpanClass = hasBothDeckPanels
    ? "xl:col-span-5"
    : "xl:col-span-12";

  const totalOpenTasks = data
    ? (data.orders?.pendingConfirmationOrders ?? 0) +
      (data.orders?.confirmedOrders ?? 0) +
      (data.orders?.awaitingBankTransferOrders ?? 0) +
      (data.orders?.needsRefundOrders ?? 0) +
      (data.payments?.unsettledCodCount ?? 0)
    : 0;

  const alertCardCount = data
    ? (data.inventory !== null ? 2 : 0) +
      (data.customerCare !== null ? 1 : 0) +
      (data.operations !== null ? 1 : 0)
    : 0;

  const alertGridClass =
    alertCardCount === 1
      ? "grid min-w-0 max-w-xl grid-cols-1 gap-3"
      : alertCardCount === 2
        ? "grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2"
        : alertCardCount === 3
          ? "grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-3"
          : "grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4";

  return (
    <div className="min-w-0 space-y-6">
      {/* Tier 1 — Editorial Command Header + RBAC Quick Actions Bar */}
      <header className="relative min-w-0 overflow-hidden rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--bg)] shadow-[var(--shadow-xs)]">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-20 bg-gradient-to-r from-[var(--primary-soft)]/55 via-transparent to-[var(--tea-soft)]/30"
        />

        {isRefetching && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 z-10 h-[2px] overflow-hidden bg-[var(--primary-soft)]"
          >
            <div className="ui-progress-bar h-full w-1/3 rounded-full bg-[var(--primary)]" />
          </div>
        )}

        <div className="relative flex min-w-0 flex-col gap-3.5 p-5 sm:flex-row sm:items-end sm:justify-between">
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[var(--primary)]">
                Tổng quan vận hành
              </span>
              {data && (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-soft)] bg-[var(--canvas)] px-2.5 py-0.5 text-[11.5px] font-medium text-[var(--fg-2)] tabular-nums">
                  <Calendar
                    size={12}
                    aria-hidden="true"
                    className="text-[var(--primary)]"
                  />
                  Ngày {formatVietnamDate(data.vietnamDate)} · Giờ VN
                </span>
              )}
            </div>

            <h1 className="break-words text-[22px] font-bold leading-tight tracking-[-0.02em] text-[var(--fg)] sm:text-[26px]">
              Chào {auth.user.displayName},
            </h1>
            <p className="text-[13.5px] leading-relaxed text-[var(--muted)]">
              Theo dõi nhanh đơn hàng, tồn kho, chăm sóc khách và doanh thu theo quyền truy cập hiện tại.
            </p>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2.5">
            {data && (
              <p className="text-[12px] font-medium text-[var(--muted)] tabular-nums">
                Cập nhật lúc{" "}
                <time
                  dateTime={data.generatedAtUtc}
                  className="font-semibold text-[var(--fg-2)]"
                >
                  {formatUpdatedTime(data.generatedAtUtc)}
                </time>
              </p>
            )}
            <Button
              type="button"
              variant="outline"
              size="md"
              onClick={() => {
                void handleManualRefresh();
              }}
              disabled={dashboard.isFetching}
            >
              <RefreshCw
                size={15}
                aria-hidden="true"
                className={dashboard.isFetching ? "animate-spin" : undefined}
              />
              <span>{dashboard.isFetching ? "Đang làm mới…" : "Làm mới"}</span>
            </Button>
          </div>
        </div>

        {quickActions.length > 0 && (
          <div className="relative flex min-w-0 flex-wrap items-center gap-2 border-t border-[var(--border-soft)] bg-[var(--canvas)]/70 px-5 py-3">
            <span className="mr-1 text-[11.5px] font-semibold uppercase tracking-[0.08em] text-[var(--muted)]">
              Thao tác nhanh
            </span>
            {quickActions.map((action) => (
              <Link
                key={action.id}
                href={action.href}
                className={buttonClassName({
                  variant: action.variant,
                  size: "sm"
                })}
              >
                {action.icon}
                <span>{action.label}</span>
              </Link>
            ))}
          </div>
        )}
      </header>

      {dashboard.isPending && <DashboardSkeleton />}

      {dashboard.isError && (
        <SectionCard aria-label="Lỗi tải tổng quan">
          <SectionCardBody className="space-y-3">
            <FormErrorBanner error={dashboard.error} />
            <div>
              <Button
                type="button"
                variant="primary"
                size="md"
                onClick={() => {
                  void dashboard.refetch();
                }}
              >
                Thử lại
              </Button>
            </div>
          </SectionCardBody>
        </SectionCard>
      )}

      {data && !hasSections && (
        <SectionCard aria-label="Phạm vi tổng quan">
          <SectionCardBody className="flex items-start gap-3">
            <span
              aria-hidden="true"
              className="mt-0.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--primary-soft)] text-[var(--primary-ink)]"
            >
              <ShieldCheck size={18} />
            </span>
            <p className="min-w-0 text-[13.5px] leading-relaxed text-[var(--fg-2)]">
              Không có chỉ số vận hành hiển thị theo quyền hiện tại. Bạn có thể truy cập các khu vực làm việc bên dưới.
            </p>
          </SectionCardBody>
        </SectionCard>
      )}

      {/* Tier 2 — Asymmetric Executive Command Deck (7 : 5 or full 12) */}
      {data && (hasOrdersOrPayments || hasMonthlyRevenue) && (
        <div className="grid min-w-0 grid-cols-1 gap-5 xl:grid-cols-12">
          {hasOrdersOrPayments && (
            <section
              className={cn(
                "flex min-w-0 flex-col gap-3 transition-opacity",
                ordersColSpanClass,
                isRefetching && "opacity-65"
              )}
              aria-labelledby="dashboard-orders-heading"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2
                  id="dashboard-orders-heading"
                  className="text-[17px] font-semibold tracking-[-0.015em] text-[var(--fg)]"
                >
                  Đơn hàng và thanh toán
                </h2>
                <Badge
                  tone={totalOpenTasks > 0 ? "primary" : "ok"}
                  showDot
                >
                  {totalOpenTasks > 0
                    ? `${formatCount(totalOpenTasks)} đầu việc cần xử lý`
                    : "Đã xử lý gọn"}
                </Badge>
              </div>

              <WorkloadDistributionStrip
                orders={data.orders}
                payments={data.payments}
              />

              {data.orders !== null && data.payments !== null && (
                <div className="flex min-w-0 flex-1 flex-col gap-3">
                  {/* Priority row: 2 cards */}
                  <div className="grid min-w-0 flex-1 grid-cols-1 gap-3 sm:grid-cols-2">
                    <KpiLinkCard
                      href="/orders?status=pending"
                      label="Đơn chờ xác nhận"
                      value={formatCount(data.orders.pendingConfirmationOrders)}
                      meta="Đơn COD hoặc đã thanh toán chờ xử lý"
                      tone={
                        data.orders.pendingConfirmationOrders > 0
                          ? "highlight"
                          : "default"
                      }
                      accentBar={data.orders.pendingConfirmationOrders > 0}
                      icon={<ArrowUpRight size={17} />}
                    />

                    <KpiLinkCard
                      href="/orders?flag=needs_refund"
                      label="Đơn cần hoàn tiền"
                      value={formatCount(data.orders.needsRefundOrders)}
                      meta="Đơn hủy, giao thất bại, thu thừa hoặc duyệt trả hàng"
                      tone={
                        data.orders.needsRefundOrders > 0 ? "danger" : "default"
                      }
                      accentBar={data.orders.needsRefundOrders > 0}
                      dangerTint={data.orders.needsRefundOrders > 0}
                      icon={<AlertTriangle size={17} />}
                    />
                  </div>

                  {/* Operations & Settlement row: 3 cards */}
                  <div className="grid min-w-0 flex-1 grid-cols-1 gap-3 sm:grid-cols-3">
                    <KpiLinkCard
                      href="/orders?status=confirmed"
                      label="Đơn chờ đóng gói / giao"
                      value={formatCount(data.orders.confirmedOrders)}
                      meta="Đã xác nhận, sẵn sàng tạo vận đơn"
                      tone="default"
                      icon={<ArrowUpRight size={17} />}
                    />

                    <KpiLinkCard
                      href={
                        canWritePayments
                          ? "/orders/settlements?type=bank_transfer"
                          : "/orders?status=pending"
                      }
                      label="Đơn chờ chuyển khoản"
                      value={formatCount(data.orders.awaitingBankTransferOrders)}
                      meta={
                        data.payments.awaitingBankTransferAmountVnd != null
                          ? `Còn chờ thu: ${formatVnd(data.payments.awaitingBankTransferAmountVnd)}`
                          : "Kiểm tra đối soát chuyển khoản"
                      }
                      tone={
                        data.orders.awaitingBankTransferOrders > 0
                          ? "warn"
                          : "default"
                      }
                      icon={<Clock size={17} />}
                    />

                    <KpiLinkCard
                      href={
                        canWritePayments
                          ? "/orders/settlements?type=cod"
                          : "/orders"
                      }
                      label="COD chờ đối soát"
                      value={formatCount(data.payments.unsettledCodCount)}
                      meta={
                        data.payments.unsettledCodAmountVnd != null
                          ? `Tổng COD chờ về: ${formatVnd(data.payments.unsettledCodAmountVnd)}`
                          : "Khoản thu hộ đang chờ nhà vận chuyển đối soát"
                      }
                      tone={
                        data.payments.unsettledCodCount > 0
                          ? "warn"
                          : "default"
                      }
                      icon={<CreditCard size={17} />}
                    />
                  </div>
                </div>
              )}

              {data.orders !== null && data.payments === null && (
                <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
                  <KpiLinkCard
                    href="/orders?status=pending"
                    label="Đơn chờ xác nhận"
                    value={formatCount(data.orders.pendingConfirmationOrders)}
                    meta="Đơn COD hoặc đã thanh toán chờ xử lý"
                    tone={
                      data.orders.pendingConfirmationOrders > 0
                        ? "highlight"
                        : "default"
                    }
                    accentBar={data.orders.pendingConfirmationOrders > 0}
                    icon={<ArrowUpRight size={17} />}
                  />

                  <KpiLinkCard
                    href="/orders?flag=needs_refund"
                    label="Đơn cần hoàn tiền"
                    value={formatCount(data.orders.needsRefundOrders)}
                    meta="Đơn hủy, giao thất bại, thu thừa hoặc duyệt trả hàng"
                    tone={
                      data.orders.needsRefundOrders > 0 ? "danger" : "default"
                    }
                    accentBar={data.orders.needsRefundOrders > 0}
                    dangerTint={data.orders.needsRefundOrders > 0}
                    icon={<AlertTriangle size={17} />}
                  />

                  <KpiLinkCard
                    href="/orders?status=confirmed"
                    label="Đơn chờ đóng gói / giao"
                    value={formatCount(data.orders.confirmedOrders)}
                    meta="Đã xác nhận, sẵn sàng tạo vận đơn"
                    tone="default"
                    icon={<ArrowUpRight size={17} />}
                  />

                  <KpiLinkCard
                    href={
                      canWritePayments
                        ? "/orders/settlements?type=bank_transfer"
                        : "/orders?status=pending"
                    }
                    label="Đơn chờ chuyển khoản"
                    value={formatCount(data.orders.awaitingBankTransferOrders)}
                    meta="Kiểm tra đối soát chuyển khoản"
                    tone={
                      data.orders.awaitingBankTransferOrders > 0
                        ? "warn"
                        : "default"
                    }
                    icon={<Clock size={17} />}
                  />
                </div>
              )}

              {data.orders === null && data.payments !== null && (
                <div className="grid min-w-0 grid-cols-1 gap-3">
                  <KpiLinkCard
                    href={
                      canWritePayments
                        ? "/orders/settlements?type=cod"
                        : "/orders"
                    }
                    label="COD chờ đối soát"
                    value={formatCount(data.payments.unsettledCodCount)}
                    meta={
                      data.payments.unsettledCodAmountVnd != null
                        ? `Tổng COD chờ về: ${formatVnd(data.payments.unsettledCodAmountVnd)}`
                        : "Khoản thu hộ đang chờ nhà vận chuyển đối soát"
                    }
                    tone={
                      data.payments.unsettledCodCount > 0 ? "warn" : "default"
                    }
                    horizontal
                    icon={<CreditCard size={17} />}
                  />
                </div>
              )}
            </section>
          )}

          {data.monthlyRevenue !== null && (
            <MonthlyRevenueDeck
              revenue={data.monthlyRevenue}
              vietnamDate={data.vietnamDate}
              colSpanClass={revenueColSpanClass}
              isRefetching={isRefetching}
            />
          )}
        </div>
      )}

      {/* Tier 3 — Adaptive Alerts & Operations Row */}
      {data && alertCardCount > 0 && (
        <section
          className={cn(
            "min-w-0 space-y-3 transition-opacity",
            isRefetching && "opacity-65"
          )}
          aria-labelledby="dashboard-alerts-heading"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2
              id="dashboard-alerts-heading"
              className="text-[17px] font-semibold tracking-[-0.015em] text-[var(--fg)]"
            >
              Kho hàng, chăm sóc và vận hành
            </h2>
            <span className="text-[12.5px] text-[var(--muted)]">
              Cảnh báo cần theo dõi trong ngày
            </span>
          </div>

          <div className={alertGridClass}>
            {data.inventory !== null && (
              <>
                <KpiLinkCard
                  href="/inventory"
                  label="Biến thể tồn kho thấp"
                  value={formatCount(data.inventory.lowStockCount)}
                  meta="Mở trang kho để xem chi tiết ngưỡng tồn thấp"
                  tone={data.inventory.lowStockCount > 0 ? "warn" : "default"}
                  accentBar={data.inventory.lowStockCount > 0}
                  icon={<Warehouse size={17} />}
                />

                <KpiLinkCard
                  href="/inventory"
                  label="Lệch đối soát kho"
                  value={formatCount(data.inventory.inventoryMismatchCount)}
                  meta={
                    data.inventory.inventoryMismatchCount > 0
                      ? "Cần kiểm tra lệch sổ kho / giữ hàng ngay"
                      : "Sổ kho khớp hoàn toàn với tồn thực tế"
                  }
                  tone={
                    data.inventory.inventoryMismatchCount > 0
                      ? "danger"
                      : "default"
                  }
                  accentBar={data.inventory.inventoryMismatchCount > 0}
                  dangerTint={data.inventory.inventoryMismatchCount > 0}
                  icon={<AlertTriangle size={17} />}
                />
              </>
            )}

            {data.customerCare !== null && (
              <KpiLinkCard
                href="/customers/follow-ups"
                label="Hẹn chăm sóc hôm nay"
                value={formatCount(data.customerCare.followUpsDueTodayCount)}
                meta="Gồm lịch hẹn quá hạn và đến hạn trong ngày"
                tone={
                  data.customerCare.followUpsDueTodayCount > 0
                    ? "highlight"
                    : "default"
                }
                accentBar={data.customerCare.followUpsDueTodayCount > 0}
                icon={<HeartHandshake size={17} />}
              />
            )}

            {data.operations !== null && (
              <div
                role="group"
                aria-label="Trạng thái outbox hệ thống"
                className={cn(
                  "flex min-w-0 flex-col justify-between gap-3 rounded-[var(--radius-card)] border p-4 shadow-[var(--shadow-xs)]",
                  data.operations.deadOutboxCount > 0
                    ? "border-[var(--bad)]/45 border-l-[3px] border-l-[var(--bad)] bg-[var(--bad-bg)]/35"
                    : "border-[var(--border)] bg-[var(--bg)]"
                )}
              >
                <div className="flex min-w-0 items-start justify-between gap-2.5">
                  <span className="min-w-0 text-[13px] font-medium leading-5 text-[var(--fg-2)]">
                    Sự cố hệ thống (Outbox dead)
                  </span>
                  <span
                    aria-hidden="true"
                    className={cn(
                      "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[var(--radius-md)]",
                      data.operations.deadOutboxCount > 0
                        ? "bg-[var(--bad-bg)] text-[var(--bad-fg)]"
                        : "bg-[var(--ok-bg)] text-[var(--ok-fg)]"
                    )}
                  >
                    <AlertTriangle size={17} />
                  </span>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <strong
                    className={cn(
                      "text-[28px] font-bold leading-none tracking-[-0.025em] tabular-nums",
                      data.operations.deadOutboxCount > 0
                        ? "text-[var(--bad-fg)]"
                        : "text-[var(--fg)]"
                    )}
                  >
                    {formatCount(data.operations.deadOutboxCount)}
                  </strong>
                  <StatusBadge
                    label={
                      data.operations.deadOutboxCount > 0
                        ? "Cần kiểm tra"
                        : "Ổn định"
                    }
                    tone={data.operations.deadOutboxCount > 0 ? "bad" : "ok"}
                  />
                </div>
                <span className="min-w-0 break-words text-[12px] leading-relaxed text-[var(--muted)]">
                  {data.operations.deadOutboxCount > 0
                    ? "Có sự kiện dừng sau tối đa lần thử — cần kiểm tra kỹ thuật"
                    : "Hệ thống sự kiện vận hành bình thường"}
                </span>
              </div>
            )}
          </div>
        </section>
      )}

      {/* Tier 4 — Compact Horizontal Workspace Launcher */}
      <section
        className="min-w-0 space-y-3"
        aria-labelledby="dashboard-workspaces-heading"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2
            id="dashboard-workspaces-heading"
            className="text-[17px] font-semibold tracking-[-0.015em] text-[var(--fg)]"
          >
            Khu vực làm việc
          </h2>
          <Badge tone="neu">
            {workspaceItems.length} khu vực được cấp quyền
          </Badge>
        </div>

        {workspaceItems.length ? (
          <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {workspaceItems.map((item) => {
              const Icon = workspaceIcons[item.icon];
              return (
                <Link
                  key={item.path}
                  href={item.path === "/catalog" ? productRoute : item.path}
                  className="group flex min-w-0 items-center gap-3.5 rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--bg)] px-4 py-3.5 shadow-[var(--shadow-xs)] transition-all hover:border-[var(--primary-border)] hover:shadow-[var(--shadow-sm)]"
                >
                  <span
                    aria-hidden="true"
                    className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-[var(--radius)] bg-[var(--primary-soft)] text-[var(--primary-ink)] transition-colors group-hover:bg-[var(--primary)] group-hover:text-white"
                  >
                    <Icon size={19} />
                  </span>
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <h3 className="truncate text-[14.5px] font-semibold leading-snug text-[var(--fg)] group-hover:text-[var(--primary-ink)]">
                      {item.label}
                    </h3>
                    <p className="line-clamp-2 text-[12px] leading-snug text-[var(--muted)]">
                      {workspaceDescription(item.path)}
                    </p>
                  </div>
                  <ArrowUpRight
                    size={16}
                    aria-hidden="true"
                    className="shrink-0 text-[var(--muted)] transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-[var(--primary)]"
                  />
                </Link>
              );
            })}
          </div>
        ) : (
          <EmptyState
            icon={<ShieldCheck size={22} />}
            title="Chưa có khu vực được cấp quyền"
            description="Liên hệ người quản lý để được hỗ trợ."
          />
        )}
      </section>
    </div>
  );
}
