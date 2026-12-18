"use client";

import { useMemo, useState, type FormEvent } from "react";
import { useMutation } from "@tanstack/react-query";
import { Download, FileSpreadsheet, Info, Loader2 } from "lucide-react";
import { FinanceApi } from "../../lib/finance-api";
import {
  BR_FIN_08_ACCOUNTING_NOTE,
  FINANCE_MAX_YEAR,
  FINANCE_MIN_YEAR,
  getVietnamToday,
  type FinancePermissions
} from "../../lib/finance-utils";
import {
  Alert,
  Button,
  CheckboxField,
  FormErrorBanner,
  FormField,
  Input,
  SectionCard,
  SectionCardBody,
  SectionCardFooter,
  SectionCardHeader,
  Select,
  useToast,
  type SelectOption
} from "../ui/index";
import { PermissionGateNotice } from "./finance-shared";

function triggerBlobDownload(blob: Blob, fileName: string) {
  const objectUrl = URL.createObjectURL(blob);
  try {
    const anchor = document.createElement("a");
    anchor.href = objectUrl;
    anchor.download = fileName;
    anchor.rel = "noopener";
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function RevenueExportTab({
  api,
  permissions
}: {
  api: FinanceApi;
  permissions: FinancePermissions;
}) {
  const toast = useToast();
  const today = useMemo(() => getVietnamToday(), []);
  const [yearInput, setYearInput] = useState(String(today.year));
  const [monthInput, setMonthInput] = useState(String(today.month));
  const [includeBackfilled, setIncludeBackfilled] = useState(false);
  const [validationError, setValidationError] = useState("");

  const monthOptions = useMemo<SelectOption[]>(
    () => [
      { value: "", label: "Cả năm (12 tháng)" },
      ...Array.from({ length: 12 }, (_, idx) => {
        const month = idx + 1;
        return {
          value: String(month),
          label: `Tháng ${String(month).padStart(2, "0")}`
        };
      })
    ],
    []
  );

  const exportMutation = useMutation({
    mutationFn: async (input: { year: number; month?: number; includeBackfilled: boolean }) => {
      return api.downloadRevenueExport(input);
    },
    onSuccess: ({ blob, fileName }) => {
      triggerBlobDownload(blob, fileName);
      toast.success("Đã tải xuống tệp báo cáo doanh thu", fileName);
    }
  });

  if (!permissions.canReadFinance) {
    return (
      <div
        className="min-w-0 space-y-4"
        role="tabpanel"
        id="finance-panel-export"
        aria-label="Xuất dữ liệu doanh thu"
      >
        <PermissionGateNotice
          title="Xuất Excel Doanh thu yêu cầu quyền finance.read"
          requiredPermissions={["finance.read"]}
          detail="Tài khoản hiện tại không có quyền finance.read để xuất tệp báo cáo doanh thu."
        />
      </div>
    );
  }

  const handleDownload = (event: FormEvent) => {
    event.preventDefault();
    setValidationError("");
    exportMutation.reset();

    const parsedYear = Number(yearInput.trim());
    if (
      !Number.isInteger(parsedYear) ||
      parsedYear < FINANCE_MIN_YEAR ||
      parsedYear > FINANCE_MAX_YEAR
    ) {
      setValidationError(`Năm phải là số nguyên từ ${FINANCE_MIN_YEAR} đến ${FINANCE_MAX_YEAR}.`);
      return;
    }

    let parsedMonth: number | undefined;
    if (monthInput !== "") {
      parsedMonth = Number(monthInput);
      if (!Number.isInteger(parsedMonth) || parsedMonth < 1 || parsedMonth > 12) {
        setValidationError("Tháng phải từ 1 đến 12 hoặc chọn Cả năm.");
        return;
      }
    }

    exportMutation.mutate({
      year: parsedYear,
      month: parsedMonth,
      includeBackfilled
    });
  };

  return (
    <div
      className="min-w-0 space-y-4"
      role="tabpanel"
      id="finance-panel-export"
      aria-label="Xuất dữ liệu doanh thu"
    >
      <div className="min-w-0">
        <h2 className="text-[16px] font-semibold text-[var(--fg)]">
          Xuất Báo cáo Doanh thu Excel (.xlsx · BR-FIN-08)
        </h2>
        <p className="mt-0.5 text-[12.5px] text-[var(--muted)]">
          Đối soát 100% Doanh thu thuần (P&amp;L.NR), theo múi giờ Việt Nam (Asia/Ho_Chi_Minh). Chỉ
          cần quyền finance.read; tuyệt đối không chứa PII khách hàng hay giá vốn nội bộ.
        </p>
      </div>

      <aside aria-label="Ghi chú kế toán BR-FIN-08" className="min-w-0">
        <Alert tone="info" icon={<Info size={18} aria-hidden="true" />}>
          <p className="text-[13px] leading-relaxed">
            <strong className="font-semibold">Ghi chú bắt buộc trên tệp xuất (BR-FIN-08):</strong>{" "}
            <span>&ldquo;{BR_FIN_08_ACCOUNTING_NOTE}&rdquo;</span>
          </p>
          <p className="mt-1 text-[12.5px] leading-relaxed opacity-90">
            Tệp gồm 3 trang tính: Tổng hợp theo tháng, Doanh thu đơn hàng (kèm cột Ngày thu tiền
            theo Q6) và Hoàn tiền phát sinh trong kỳ cho đơn kỳ trước. Giới hạn tối đa 50.000 dòng /
            32 MiB mỗi lần xuất.
          </p>
        </Alert>
      </aside>

      {validationError && (
        <Alert tone="bad" role="alert">
          {validationError}
        </Alert>
      )}
      {exportMutation.error && <FormErrorBanner error={exportMutation.error} />}

      <SectionCard className="min-w-0">
        <form onSubmit={handleDownload} noValidate>
          <SectionCardHeader>
            <div className="flex min-w-0 items-center gap-3">
              <span
                aria-hidden="true"
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[var(--radius)] bg-[var(--primary-soft)] text-[var(--primary)]"
              >
                <FileSpreadsheet size={19} />
              </span>
              <div className="min-w-0">
                <h3 className="text-[14px] font-semibold text-[var(--fg)]">
                  Chọn kỳ xuất báo cáo
                </h3>
                <p className="text-[12px] text-[var(--muted)]">
                  Chọn theo từng tháng hoặc chọn &ldquo;Cả năm&rdquo; để tải tổng hợp 12 tháng.
                </p>
              </div>
            </div>
          </SectionCardHeader>

          <SectionCardBody className="space-y-4">
            <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2">
              <FormField id="export-year" label="Năm báo cáo" required>
                <Input
                  id="export-year"
                  type="number"
                  min={FINANCE_MIN_YEAR}
                  max={FINANCE_MAX_YEAR}
                  value={yearInput}
                  onChange={(event) => setYearInput(event.target.value)}
                  disabled={exportMutation.isPending}
                  required
                />
              </FormField>

              <FormField id="export-month" label="Tháng báo cáo">
                <Select
                  id="export-month"
                  value={monthInput}
                  onValueChange={setMonthInput}
                  options={monthOptions}
                  searchable={false}
                  disabled={exportMutation.isPending}
                  ariaLabel="Tháng báo cáo"
                />
              </FormField>
            </div>

            <CheckboxField
              id="export-include-backfilled"
              label="Bao gồm đơn lịch sử (backfill)"
              description="Tính thêm các đơn lịch sử được import vào hệ thống trong kỳ báo cáo."
              checked={includeBackfilled}
              onChange={setIncludeBackfilled}
              disabled={exportMutation.isPending}
            />
          </SectionCardBody>

          <SectionCardFooter>
            <span className="text-[12px] text-[var(--muted)]">
              Định dạng xuất: Microsoft Excel (.xlsx)
            </span>
            <Button
              type="submit"
              variant="primary"
              size="md"
              disabled={exportMutation.isPending}
              aria-busy={exportMutation.isPending || undefined}
            >
              {exportMutation.isPending ? (
                <Loader2 size={15} aria-hidden="true" className="animate-spin" />
              ) : (
                <Download size={15} aria-hidden="true" />
              )}
              <span>
                {exportMutation.isPending ? "Đang tạo tệp Excel…" : "Tải báo cáo Excel (.xlsx)"}
              </span>
            </Button>
          </SectionCardFooter>
        </form>
      </SectionCard>
    </div>
  );
}
