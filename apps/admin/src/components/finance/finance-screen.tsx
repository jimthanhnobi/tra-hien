"use client";

import { useMemo, useState, type FormEvent } from "react";
import { Calendar } from "lucide-react";
import type { Auth } from "../../lib/api";
import { FinanceApi } from "../../lib/finance-api";
import {
  FINANCE_MAX_YEAR,
  FINANCE_MIN_YEAR,
  buildCustomPeriod,
  buildMonthPeriod,
  buildYearPeriod,
  defaultFinanceTab,
  formatVietnamDate,
  getVietnamToday,
  resolveFinancePermissions,
  type FinancePeriod,
  type FinanceTabId,
  type PeriodMode
} from "../../lib/finance-utils";
import { useAdmin } from "../providers";
import {
  Alert,
  Badge,
  Button,
  CheckboxField,
  DatePicker,
  Input,
  MonthPicker,
  PageHeader,
  SectionCard,
  SectionCardBody,
  SegmentedTabs,
  type SegmentedTabItem
} from "../ui/index";
import { PnlTab } from "./pnl-tab";
import { ChannelsCashflowTab } from "./channels-cashflow-tab";
import { ProductsCustomersTab } from "./products-customers-tab";
import { ExpensesTab } from "./expenses-tab";
import { RevenueExportTab } from "./revenue-export-tab";

const FINANCE_TABS: readonly SegmentedTabItem[] = [
  { value: "pnl", label: "Lãi / Lỗ (P&L)" },
  { value: "channels-cashflow", label: "Kênh & Dòng tiền" },
  { value: "products-customers", label: "Sản phẩm & Khách hàng" },
  { value: "expenses", label: "Chi phí vận hành" },
  { value: "export", label: "Xuất dữ liệu doanh thu" }
] as const;

const PERIOD_MODE_TABS: readonly SegmentedTabItem[] = [
  { value: "month", label: "Theo tháng" },
  { value: "year", label: "Theo năm" },
  { value: "custom", label: "Tùy chọn" }
] as const;

export function FinanceScreen({ user }: { user: Auth["user"] }) {
  const { api } = useAdmin();
  const financeApi = useMemo(() => new FinanceApi(api, user.id), [api, user.id]);
  const permissions = useMemo(() => resolveFinancePermissions(user.permissions), [user.permissions]);

  const today = useMemo(() => getVietnamToday(), []);
  const initialPeriod = useMemo(
    () =>
      buildMonthPeriod(today.ym) ?? {
        from: `${today.year}-01-01`,
        to: `${today.year + 1}-01-01`,
        endInclusive: `${today.year}-12-31`,
        label: `Năm ${today.year}`
      },
    [today]
  );

  const [activeTab, setActiveTab] = useState<FinanceTabId>(() => defaultFinanceTab(permissions));
  const [periodMode, setPeriodMode] = useState<PeriodMode>("month");
  const [selectedMonth, setSelectedMonth] = useState(today.ym);
  const [selectedYear, setSelectedYear] = useState(String(today.year));
  const [customStart, setCustomStart] = useState(initialPeriod.from);
  const [customEnd, setCustomEnd] = useState(initialPeriod.endInclusive);
  const [periodError, setPeriodError] = useState("");
  const [period, setPeriod] = useState<FinancePeriod>(initialPeriod);
  const [includeBackfilled, setIncludeBackfilled] = useState(false);

  const handleModeChange = (mode: PeriodMode) => {
    setPeriodMode(mode);
    setPeriodError("");
    if (mode === "month") {
      const next = buildMonthPeriod(selectedMonth);
      if (next) setPeriod(next);
    } else if (mode === "year") {
      const parsed = Number(selectedYear);
      const next = buildYearPeriod(parsed);
      if (next) setPeriod(next);
    } else {
      const res = buildCustomPeriod(customStart, customEnd);
      if ("period" in res) setPeriod(res.period);
      else setPeriodError(res.error);
    }
  };

  const handleMonthChange = (ym: string) => {
    setSelectedMonth(ym);
    setPeriodError("");
    const next = buildMonthPeriod(ym);
    if (next) {
      setPeriod(next);
    } else {
      setPeriodError("Tháng báo cáo không hợp lệ (định dạng YYYY-MM, năm 2000–2100).");
    }
  };

  const handleYearChange = (rawYear: string) => {
    setSelectedYear(rawYear);
    setPeriodError("");
    const parsed = Number(rawYear);
    const next = buildYearPeriod(parsed);
    if (next) {
      setPeriod(next);
    } else {
      setPeriodError(`Năm báo cáo phải từ ${FINANCE_MIN_YEAR} đến ${FINANCE_MAX_YEAR}.`);
    }
  };

  const handleApplyCustom = (event: FormEvent) => {
    event.preventDefault();
    const res = buildCustomPeriod(customStart, customEnd);
    if ("period" in res) {
      setPeriodError("");
      setPeriod(res.period);
    } else {
      setPeriodError(res.error);
    }
  };

  const showPeriodBar = activeTab !== "export";

  return (
    <div className="min-w-0 space-y-5">
      <PageHeader
        title="Báo cáo tài chính & Quản lý chi phí"
        description="Số liệu ghi nhận theo múi giờ Việt Nam (Asia/Ho_Chi_Minh), khoảng nửa mở [từ ngày, đến ngày) theo chuẩn BR-FIN-01..08."
        badge={<Badge tone="primary">Tài chính</Badge>}
      />

      <div className="min-w-0">
        <SegmentedTabs
          items={FINANCE_TABS}
          value={activeTab}
          onChange={(next) => setActiveTab(next as FinanceTabId)}
          ariaLabel="Các mục báo cáo tài chính"
        />
      </div>

      {showPeriodBar && (
        <SectionCard aria-label="Bộ chọn kỳ báo cáo theo giờ Việt Nam" className="min-w-0">
          <SectionCardBody className="space-y-3 p-3.5 sm:p-4">
            <div className="flex flex-col gap-3 lg:flex-row lg:flex-wrap lg:items-end lg:justify-between">
              <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
                <div className="min-w-0">
                  <SegmentedTabs
                    items={PERIOD_MODE_TABS}
                    value={periodMode}
                    onChange={(next) => handleModeChange(next as PeriodMode)}
                    ariaLabel="Loại kỳ báo cáo"
                  />
                </div>

                {periodMode === "month" && (
                  <div className="flex min-w-0 flex-col gap-1 sm:w-[190px]">
                    <label
                      htmlFor="finance-period-month"
                      className="text-[12px] font-medium text-[var(--muted)]"
                    >
                      Chọn tháng (giờ VN)
                    </label>
                    <MonthPicker
                      id="finance-period-month"
                      size="sm"
                      clearable={false}
                      value={selectedMonth}
                      onValueChange={handleMonthChange}
                    />
                  </div>
                )}

                {periodMode === "year" && (
                  <div className="flex min-w-0 flex-col gap-1 sm:w-[150px]">
                    <label
                      htmlFor="finance-period-year"
                      className="text-[12px] font-medium text-[var(--muted)]"
                    >
                      Chọn năm (giờ VN)
                    </label>
                    <Input
                      id="finance-period-year"
                      type="number"
                      size="sm"
                      min={FINANCE_MIN_YEAR}
                      max={FINANCE_MAX_YEAR}
                      value={selectedYear}
                      onChange={(event) => handleYearChange(event.target.value)}
                    />
                  </div>
                )}

                {periodMode === "custom" && (
                  <form
                    className="flex min-w-0 flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-end"
                    onSubmit={handleApplyCustom}
                  >
                    <div className="flex min-w-0 flex-col gap-1 sm:w-[165px]">
                      <label
                        htmlFor="finance-custom-start"
                        className="text-[12px] font-medium text-[var(--muted)]"
                      >
                        Từ ngày (gồm ngày này)
                      </label>
                      <DatePicker
                        id="finance-custom-start"
                        size="sm"
                        clearable={false}
                        max={customEnd || undefined}
                        value={customStart}
                        onValueChange={setCustomStart}
                      />
                    </div>
                    <div className="flex min-w-0 flex-col gap-1 sm:w-[165px]">
                      <label
                        htmlFor="finance-custom-end"
                        className="text-[12px] font-medium text-[var(--muted)]"
                      >
                        Đến ngày (gồm ngày này)
                      </label>
                      <DatePicker
                        id="finance-custom-end"
                        size="sm"
                        clearable={false}
                        min={customStart || undefined}
                        value={customEnd}
                        onValueChange={setCustomEnd}
                      />
                    </div>
                    <div className="shrink-0">
                      <Button type="submit" variant="primary" size="md">
                        Áp dụng kỳ
                      </Button>
                    </div>
                  </form>
                )}
              </div>

              {activeTab !== "expenses" && (
                <div className="shrink-0 pb-1">
                  <CheckboxField
                    id="finance-include-backfilled"
                    label="Gồm đơn lịch sử (backfill)"
                    checked={includeBackfilled}
                    onChange={setIncludeBackfilled}
                  />
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-[var(--border-soft)] pt-2.5 text-[12.5px] text-[var(--muted)]">
              <Calendar size={14} aria-hidden="true" className="shrink-0 text-[var(--primary)]" />
              <span className="min-w-0 break-words">
                Kỳ đang xem:{" "}
                <strong className="font-semibold text-[var(--fg)]">{period.label}</strong> (
                <span className="tabular-nums">
                  {formatVietnamDate(period.from)} – {formatVietnamDate(period.endInclusive)}
                </span>
                , giờ VN · API{" "}
                <code className="rounded bg-[var(--canvas)] px-1 py-0.5 font-mono text-[11.5px] text-[var(--fg-2)]">
                  [{period.from}, {period.to})
                </code>
                )
              </span>
            </div>

            {periodError && (
              <Alert tone="bad" role="alert">
                {periodError}
              </Alert>
            )}
          </SectionCardBody>
        </SectionCard>
      )}

      {activeTab === "pnl" && (
        <PnlTab
          api={financeApi}
          permissions={permissions}
          period={period}
          includeBackfilled={includeBackfilled}
        />
      )}
      {activeTab === "channels-cashflow" && (
        <ChannelsCashflowTab
          api={financeApi}
          permissions={permissions}
          period={period}
          includeBackfilled={includeBackfilled}
        />
      )}
      {activeTab === "products-customers" && (
        <ProductsCustomersTab
          api={financeApi}
          permissions={permissions}
          period={period}
          includeBackfilled={includeBackfilled}
        />
      )}
      {activeTab === "expenses" && (
        <ExpensesTab api={financeApi} permissions={permissions} period={period} />
      )}
      {activeTab === "export" && (
        <RevenueExportTab api={financeApi} permissions={permissions} />
      )}
    </div>
  );
}
