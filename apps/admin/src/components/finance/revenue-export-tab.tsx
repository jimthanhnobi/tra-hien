"use client";

import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Download, FileSpreadsheet, Info } from "lucide-react";
import { FinanceApi } from "../../lib/finance-api";
import {
  BR_FIN_08_ACCOUNTING_NOTE,
  FINANCE_MAX_YEAR,
  FINANCE_MIN_YEAR,
  getVietnamToday,
  type FinancePermissions
} from "../../lib/finance-utils";
import { Feedback, FormError } from "../ui";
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
  const today = getVietnamToday();
  const [yearInput, setYearInput] = useState(String(today.year));
  const [monthInput, setMonthInput] = useState(String(today.month));
  const [includeBackfilled, setIncludeBackfilled] = useState(false);
  const [validationError, setValidationError] = useState("");
  const [downloadedFile, setDownloadedFile] = useState("");

  const exportMutation = useMutation({
    mutationFn: async (input: { year: number; month?: number; includeBackfilled: boolean }) => {
      return api.downloadRevenueExport(input);
    },
    onSuccess: ({ blob, fileName }) => {
      triggerBlobDownload(blob, fileName);
      setDownloadedFile(fileName);
    }
  });

  if (!permissions.canReadFinance) {
    return (
      <div className="finance-tab-panel" role="tabpanel" id="finance-panel-export" aria-labelledby="finance-tab-export">
        <PermissionGateNotice
          title="Xuất Excel Doanh thu yêu cầu quyền finance.read"
          requiredPermissions={["finance.read"]}
          detail="Tài khoản hiện tại không có quyền finance.read để xuất tệp báo cáo doanh thu."
        />
      </div>
    );
  }

  const handleDownload = (event: React.FormEvent) => {
    event.preventDefault();
    setValidationError("");
    setDownloadedFile("");
    exportMutation.reset();

    const parsedYear = Number(yearInput.trim());
    if (!Number.isInteger(parsedYear) || parsedYear < FINANCE_MIN_YEAR || parsedYear > FINANCE_MAX_YEAR) {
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
    <div className="finance-tab-panel" role="tabpanel" id="finance-panel-export" aria-labelledby="finance-tab-export">
      <div className="finance-section-head">
        <div>
          <h2>Xuất Báo cáo Doanh thu Excel (.xlsx · BR-FIN-08)</h2>
          <p className="hint">
            Đối soát 100% Doanh thu thuần (P&amp;L.NR), theo múi giờ Việt Nam (Asia/Ho_Chi_Minh). Chỉ cần quyền finance.read; tuyệt đối không chứa PII khách hàng hay giá vốn nội bộ.
          </p>
        </div>
      </div>

      <aside className="finance-info-banner" aria-label="Ghi chú kế toán BR-FIN-08">
        <Info size={20} aria-hidden="true" />
        <div>
          <strong>Ghi chú bắt buộc trên tệp xuất (BR-FIN-08):</strong>{" "}
          <span>&ldquo;{BR_FIN_08_ACCOUNTING_NOTE}&rdquo;</span>
          <p className="hint">
            Tệp gồm 3 trang tính: Tổng hợp theo tháng, Doanh thu đơn hàng (kèm cột Ngày thu tiền theo Q6) và Hoàn tiền phát sinh trong kỳ cho đơn kỳ trước. Giới hạn tối đa 50.000 dòng / 32 MiB mỗi lần xuất.
          </p>
        </div>
      </aside>

      {downloadedFile && (
        <Feedback>
          Đã tải xuống tệp báo cáo doanh thu: <strong>{downloadedFile}</strong>.
        </Feedback>
      )}
      {validationError && <div className="alert" role="alert"><p>{validationError}</p></div>}
      {exportMutation.error && <FormError error={exportMutation.error} />}

      <form className="finance-export-card" onSubmit={handleDownload} noValidate>
        <div className="finance-export-head">
          <FileSpreadsheet size={24} aria-hidden="true" />
          <div>
            <h3>Chọn kỳ xuất báo cáo</h3>
            <p className="hint">Chọn theo từng tháng hoặc chọn &ldquo;Cả năm&rdquo; để tải tổng hợp 12 tháng.</p>
          </div>
        </div>

        <div className="finance-form-grid">
          <div className="product-field">
            <label htmlFor="export-year">Năm báo cáo *</label>
            <input
              id="export-year"
              type="number"
              min={FINANCE_MIN_YEAR}
              max={FINANCE_MAX_YEAR}
              value={yearInput}
              onChange={event => setYearInput(event.target.value)}
              disabled={exportMutation.isPending}
              required
            />
          </div>

          <div className="product-field">
            <label htmlFor="export-month">Tháng báo cáo</label>
            <select
              id="export-month"
              value={monthInput}
              onChange={event => setMonthInput(event.target.value)}
              disabled={exportMutation.isPending}
            >
              <option value="">Cả năm (12 tháng)</option>
              {Array.from({ length: 12 }, (_, idx) => idx + 1).map(month => (
                <option key={month} value={String(month)}>
                  Tháng {String(month).padStart(2, "0")}
                </option>
              ))}
            </select>
          </div>
        </div>

        <label className="order-check" htmlFor="export-include-backfilled">
          <input
            id="export-include-backfilled"
            type="checkbox"
            checked={includeBackfilled}
            onChange={event => setIncludeBackfilled(event.target.checked)}
            disabled={exportMutation.isPending}
          />
          <span>Bao gồm đơn lịch sử (backfill)</span>
        </label>

        <div className="finance-actions">
          <button type="submit" className="button" disabled={exportMutation.isPending}>
            <Download size={17} aria-hidden="true" />
            <span>{exportMutation.isPending ? "Đang tạo tệp Excel…" : "Tải báo cáo Excel (.xlsx)"}</span>
          </button>
        </div>
      </form>
    </div>
  );
}
