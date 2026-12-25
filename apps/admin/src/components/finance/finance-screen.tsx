"use client";

import { useMemo, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Download, Loader2 } from "lucide-react";
import type { Auth } from "../../lib/api";
import { saveBlob } from "../../lib/download";
import { FinanceApi } from "../../lib/finance-api";
import {
  defaultFinanceTab,
  getVietnamToday,
  resolveFinancePermissions,
  type FinancePeriod,
  type FinanceTabId
} from "../../lib/finance-utils";
import { currentSelection, periodQuery, resolvePeriod, type ReportSelection } from "../../lib/report-period";
import { useAdmin } from "../providers";
import { ReportPeriodPicker } from "../reports/period-picker";
import {
  Badge,
  Button,
  CheckboxField,
  FormErrorBanner,
  PageHeader,
  SegmentedTabs,
  useToast,
  type SegmentedTabItem
} from "../ui/index";
import { PnlTab } from "./pnl-tab";
import { ChannelsCashflowTab } from "./channels-cashflow-tab";
import { ProductsCustomersTab } from "./products-customers-tab";
import { ExpensesTab } from "./expenses-tab";
import { RevenueExportTab } from "./revenue-export-tab";

const FINANCE_TABS: readonly SegmentedTabItem[] = [
  { value: "pnl", label: "Lãi / Lỗ" },
  { value: "channels-cashflow", label: "Kênh & Dòng tiền" },
  { value: "products-customers", label: "Sản phẩm & Khách hàng" },
  { value: "expenses", label: "Chi phí vận hành" },
  { value: "export", label: "Xuất dữ liệu doanh thu" }
] as const;

export function FinanceScreen({ user }: { user: Auth["user"] }) {
  const { api } = useAdmin();
  const financeApi = useMemo(() => new FinanceApi(api, user.id), [api, user.id]);
  const permissions = useMemo(() => resolveFinancePermissions(user.permissions), [user.permissions]);

  const toast = useToast();
  const [activeTab, setActiveTab] = useState<FinanceTabId>(() => defaultFinanceTab(permissions));
  const [selection, setSelection] = useState<ReportSelection>(() => currentSelection("month", getVietnamToday().isoDate));
  const [includeBackfilled, setIncludeBackfilled] = useState(false);
  // An impossible date keeps the last good period on screen; the picker says what is wrong.
  const resolved = resolvePeriod(selection);
  const [period, setPeriod] = useState<FinancePeriod>(() => ("period" in resolved ? resolved.period : { from: "", to: "", endInclusive: "", label: "" }));

  function changeSelection(next: ReportSelection) {
    setSelection(next);
    const result = resolvePeriod(next);
    if ("period" in result) setPeriod(result.period);
  }

  const offersBackfilled = activeTab !== "expenses";
  const exportFile = useMutation({
    mutationFn: () => financeApi.downloadFinanceExport({
      ...periodQuery(selection),
      // Only what the bar shows: the expenses tab has no such choice.
      includeBackfilled: offersBackfilled && includeBackfilled
    }),
    onSuccess: ({ blob, fileName }) => {
      saveBlob(blob, fileName);
      toast.success("Đã tải báo cáo tài chính", fileName);
    },
    onError: () => toast.error("Chưa xuất được báo cáo", "Xem thông báo trên màn hình.")
  });

  const showPeriodBar = activeTab !== "export";

  return (
    <div className="min-w-0 space-y-5">
      <PageHeader
        title="Báo cáo tài chính & Quản lý chi phí"
        description="Doanh thu tính theo ngày giao hàng thành công, giờ Việt Nam."
        badge={<Badge tone="primary">Tài chính</Badge>}
        actions={
          permissions.canViewCostReports && showPeriodBar ? (
            <Button variant="primary" size="md" disabled={exportFile.isPending || !("period" in resolved)} onClick={() => exportFile.mutate()}>
              {exportFile.isPending ? <Loader2 size={15} aria-hidden="true" className="animate-spin" /> : <Download size={15} aria-hidden="true" />}
              <span>{exportFile.isPending ? "Đang tạo tệp…" : "Xuất báo cáo"}</span>
            </Button>
          ) : undefined
        }
      />
      {exportFile.error && <FormErrorBanner error={exportFile.error} />}

      <div className="min-w-0">
        <SegmentedTabs
          items={FINANCE_TABS}
          value={activeTab}
          onChange={(next) => setActiveTab(next as FinanceTabId)}
          ariaLabel="Các mục báo cáo tài chính"
        />
      </div>

      {showPeriodBar && (
        <ReportPeriodPicker value={selection} onChange={changeSelection}>
          {offersBackfilled && (
            <CheckboxField
              id="finance-include-backfilled"
              label="Gồm đơn lịch sử"
              checked={includeBackfilled}
              onChange={setIncludeBackfilled}
            />
          )}
        </ReportPeriodPicker>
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
