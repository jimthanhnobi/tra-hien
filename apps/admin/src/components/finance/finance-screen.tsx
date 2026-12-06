"use client";

import { useMemo, useState } from "react";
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
import { PnlTab } from "./pnl-tab";
import { ChannelsCashflowTab } from "./channels-cashflow-tab";
import { ProductsCustomersTab } from "./products-customers-tab";
import { ExpensesTab } from "./expenses-tab";
import { RevenueExportTab } from "./revenue-export-tab";

const FINANCE_TABS: readonly { id: FinanceTabId; label: string }[] = [
  { id: "pnl", label: "Lãi / Lỗ (P&L)" },
  { id: "channels-cashflow", label: "Kênh & Dòng tiền" },
  { id: "products-customers", label: "Sản phẩm, Tồn chậm & Khách hàng" },
  { id: "expenses", label: "Chi phí" },
  { id: "export", label: "Xuất Excel" }
] as const;

export function FinanceScreen({ user }: { user: Auth["user"] }) {
  const { api } = useAdmin();
  const financeApi = useMemo(() => new FinanceApi(api, user.id), [api, user.id]);
  const permissions = useMemo(() => resolveFinancePermissions(user.permissions), [user.permissions]);

  const today = useMemo(() => getVietnamToday(), []);
  const initialPeriod = useMemo(
    () => buildMonthPeriod(today.ym) ?? { from: `${today.year}-01-01`, to: `${today.year + 1}-01-01`, endInclusive: `${today.year}-12-31`, label: `Năm ${today.year}` },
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

  const handleApplyCustom = (event: React.FormEvent) => {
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
    <section className="finance-workspace">
      <div className="page-heading">
        <span className="eyebrow">TÀI CHÍNH &amp; BÁO CÁO</span>
        <h1>Báo cáo tài chính &amp; Quản lý chi phí</h1>
        <p>
          Số liệu ghi nhận theo múi giờ Việt Nam (Asia/Ho_Chi_Minh), khoảng nửa mở [từ ngày, đến ngày) theo chuẩn BR-FIN-01..08.
        </p>
      </div>

      <div className="finance-tabs" role="tablist" aria-label="Các mục tài chính">
        {FINANCE_TABS.map(tab => (
          <button
            key={tab.id}
            id={`finance-tab-${tab.id}`}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.id}
            aria-controls={`finance-panel-${tab.id}`}
            className={`customer-segment-button ${activeTab === tab.id ? "is-active" : ""}`}
            onClick={() => setActiveTab(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {showPeriodBar && (
        <section className="finance-period-bar" aria-label="Bộ chọn kỳ báo cáo theo giờ Việt Nam">
          <div className="finance-period-modes" role="group" aria-label="Loại kỳ báo cáo">
            <button
              type="button"
              className={`button secondary ${periodMode === "month" ? "is-selected-preset" : ""}`}
              aria-pressed={periodMode === "month"}
              onClick={() => handleModeChange("month")}
            >
              Theo tháng
            </button>
            <button
              type="button"
              className={`button secondary ${periodMode === "year" ? "is-selected-preset" : ""}`}
              aria-pressed={periodMode === "year"}
              onClick={() => handleModeChange("year")}
            >
              Theo năm
            </button>
            <button
              type="button"
              className={`button secondary ${periodMode === "custom" ? "is-selected-preset" : ""}`}
              aria-pressed={periodMode === "custom"}
              onClick={() => handleModeChange("custom")}
            >
              Tùy chọn
            </button>
          </div>

          <div className="finance-period-inputs">
            {periodMode === "month" && (
              <label className="finance-inline-field" htmlFor="finance-period-month">
                <span>Chọn tháng (giờ VN)</span>
                <input
                  id="finance-period-month"
                  type="month"
                  value={selectedMonth}
                  onChange={event => handleMonthChange(event.target.value)}
                />
              </label>
            )}

            {periodMode === "year" && (
              <label className="finance-inline-field" htmlFor="finance-period-year">
                <span>Chọn năm (giờ VN)</span>
                <input
                  id="finance-period-year"
                  type="number"
                  min={FINANCE_MIN_YEAR}
                  max={FINANCE_MAX_YEAR}
                  value={selectedYear}
                  onChange={event => handleYearChange(event.target.value)}
                />
              </label>
            )}

            {periodMode === "custom" && (
              <form className="finance-custom-range" onSubmit={handleApplyCustom}>
                <label className="finance-inline-field" htmlFor="finance-custom-start">
                  <span>Từ ngày (gồm ngày này)</span>
                  <input
                    id="finance-custom-start"
                    type="date"
                    value={customStart}
                    onChange={event => setCustomStart(event.target.value)}
                  />
                </label>
                <label className="finance-inline-field" htmlFor="finance-custom-end">
                  <span>Đến ngày (gồm ngày này)</span>
                  <input
                    id="finance-custom-end"
                    type="date"
                    value={customEnd}
                    onChange={event => setCustomEnd(event.target.value)}
                  />
                </label>
                <button type="submit" className="button">
                  Áp dụng kỳ
                </button>
              </form>
            )}

            {activeTab !== "expenses" && (
              <label className="order-check" htmlFor="finance-include-backfilled">
                <input
                  id="finance-include-backfilled"
                  type="checkbox"
                  checked={includeBackfilled}
                  onChange={event => setIncludeBackfilled(event.target.checked)}
                />
                <span>Gồm đơn lịch sử (backfill)</span>
              </label>
            )}
          </div>

          <p className="finance-period-summary">
            Kỳ đang xem: <strong>{period.label}</strong> ({formatVietnamDate(period.from)} – {formatVietnamDate(period.endInclusive)}, giờ VN · API [{period.from}, {period.to}))
          </p>
          {periodError && <p className="field-error" role="alert">{periodError}</p>}
        </section>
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
    </section>
  );
}
