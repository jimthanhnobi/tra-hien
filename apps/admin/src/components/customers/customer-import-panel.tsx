"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import Link from "next/link";
import type { ColumnDef, PaginationState } from "@tanstack/react-table";
import {
  FileSpreadsheet,
  Loader2,
  Upload,
  UserRound
} from "lucide-react";
import {
  CustomersApi,
  customersRootKey,
  type CustomerImportRow
} from "../../lib/customers-api";
import {
  canApplyCustomerImport,
  countImportWarnings,
  customerImportApplyResult,
  customerImportDryRunSuccess,
  customerImportInitialState,
  customerImportSelectFile,
  formatInt,
  formatPhoneDisplay,
  importReasonLabels,
  importRowStatusLabels,
  importWarningLabels,
  isUuid,
  toLocalPhone,
  type CustomerImportState,
  type ImportRowFilter
} from "../../lib/customers-forms";
import { useProductNavigationGuard } from "../products/product-navigation";
import { useAdmin } from "../providers";
import {
  Alert,
  Badge,
  Button,
  ConfirmDialog,
  CopyableText,
  DataTable,
  FormErrorBanner,
  FormField,
  RowContextMenuButton,
  SectionCard,
  SectionCardBody,
  SectionCardFooter,
  SectionCardHeader,
  SegmentedTabs,
  buttonClassName,
  useToast,
  type RowContextMenuItem,
  type SegmentedTabItem
} from "../ui/index";

export function CustomerImportPanel() {
  const { api: admin, queries } = useAdmin();
  const api = useMemo(() => new CustomersApi(admin), [admin]);
  const toast = useToast();

  const [state, setState] = useState<CustomerImportState>(customerImportInitialState);
  const [rowFilter, setRowFilter] = useState<ImportRowFilter>("all");
  const [pagination, setPagination] = useState<PaginationState>({ pageIndex: 0, pageSize: 20 });
  const [confirmApplyOpen, setConfirmApplyOpen] = useState(false);
  const [pending, setPending] = useState<"dryRun" | "apply" | null>(null);
  const busy = useRef(false);

  const canApply = canApplyCustomerImport(state);
  useProductNavigationGuard(Boolean(state.previewed && !state.applied), pending !== null);

  const warningStats = useMemo(() => countImportWarnings(state.result), [state.result]);

  const filteredRows = useMemo<CustomerImportRow[]>(() => {
    const rows = state.result?.rows ?? [];
    switch (rowFilter) {
      case "ready":
        return rows.filter((r) => r.status === "would_import" || r.status === "imported");
      case "skipped":
        return rows.filter((r) => r.status === "skipped");
      case "error":
        return rows.filter((r) => r.status === "error");
      case "warnings":
        return rows.filter((r) => r.warnings.length > 0);
      default:
        return rows;
    }
  }, [state.result, rowFilter]);

  const pagedRows = useMemo(() => {
    const start = pagination.pageIndex * pagination.pageSize;
    return filteredRows.slice(start, start + pagination.pageSize);
  }, [filteredRows, pagination]);

  async function runDryRun() {
    if (busy.current || !state.file) return;
    busy.current = true;
    setPending("dryRun");
    setState((prev) => ({ ...prev, error: undefined }));
    try {
      const result = await api.importCustomers(state.file, true);
      setState((prev) => customerImportDryRunSuccess(prev, result));
      setRowFilter("all");
      setPagination((prev) => ({ ...prev, pageIndex: 0 }));
      if (Number(result.summary.errorCount) > 0) {
        toast.warning(
          "Chạy thử phát hiện dòng lỗi",
          `${formatInt(result.summary.errorCount)} dòng cần chỉnh sửa trước khi nhập dữ liệu.`
        );
      } else {
        toast.info(
          "Đã hoàn tất chạy thử (Dry-run)",
          `Sẵn sàng nhập ${formatInt(result.summary.readyCount)} khách hàng, bỏ qua ${formatInt(result.summary.skippedCount)} dòng trùng.`
        );
      }
    } catch (error) {
      setState((prev) => ({ ...prev, previewed: false, error }));
    } finally {
      busy.current = false;
      setPending(null);
    }
  }

  async function runApply() {
    if (busy.current || !state.file || !canApply) return;
    busy.current = true;
    setPending("apply");
    setState((prev) => ({ ...prev, error: undefined }));
    try {
      const result = await api.importCustomers(state.file, false);
      setState((prev) => customerImportApplyResult(prev, result));
      setConfirmApplyOpen(false);
      setPagination((prev) => ({ ...prev, pageIndex: 0 }));
      if (result.summary.committed) {
        await queries.invalidateQueries({ queryKey: customersRootKey });
        toast.success(
          `Đã nhập ${formatInt(result.summary.importedCount)} khách hàng mới`,
          `Bỏ qua ${formatInt(result.summary.skippedCount)} dòng trùng, tạo ${formatInt(result.summary.createdTagsCount)} nhãn mới và ${formatInt(result.summary.createdInteractionsCount)} ghi chú.`
        );
      } else {
        toast.error(
          "Chưa thể ghi dữ liệu import",
          `Còn ${formatInt(result.summary.errorCount)} dòng lỗi — không có hồ sơ nào được tạo.`
        );
      }
    } catch (error) {
      setState((prev) => ({ ...prev, previewed: false, error }));
      setConfirmApplyOpen(false);
    } finally {
      busy.current = false;
      setPending(null);
    }
  }

  const getRowContextMenu = useCallback((row: CustomerImportRow) => {
    const localPhone = toLocalPhone(row.normalizedPhone);
    const linkedCustomerId =
      row.customerId && isUuid(row.customerId)
        ? row.customerId
        : row.existingCustomerId && isUuid(row.existingCustomerId)
          ? row.existingCustomerId
          : null;

    const items: RowContextMenuItem[] = [
      ...(row.customerCode
        ? [
            {
              id: "copy-code",
              label: "Sao chép mã khách hàng",
              hint: row.customerCode,
              copyValue: row.customerCode,
              copyLabel: "mã khách hàng"
            }
          ]
        : []),
      ...(localPhone
        ? [
            {
              id: "copy-phone",
              label: "Sao chép SĐT chuẩn hóa",
              hint: formatPhoneDisplay(row.normalizedPhone),
              copyValue: localPhone,
              copyLabel: "số điện thoại"
            }
          ]
        : []),
      ...(linkedCustomerId
        ? [
            {
              id: "open-customer",
              label: row.customerId ? "Mở hồ sơ mới" : "Mở hồ sơ có sẵn",
              href: `/customers/${linkedCustomerId}`,
              icon: <UserRound size={14} aria-hidden="true" />,
              dividerBefore: Boolean(row.customerCode || localPhone)
            }
          ]
        : [])
    ];

    if (items.length === 0) return null;
    return { title: `Dòng ${row.row}`, items };
  }, []);

  const columns = useMemo<ColumnDef<CustomerImportRow>[]>(
    () => [
      {
        id: "sourceRow",
        header: "Dòng tệp",
        meta: { align: "center" as const },
        cell: ({ row: { original: row } }) => (
          <span className="font-mono text-xs font-medium text-[var(--fg-2)] tabular-nums">
            #{row.row}
          </span>
        )
      },
      {
        id: "status",
        header: "Trạng thái",
        cell: ({ row: { original: row } }) => {
          const tone =
            row.status === "error"
              ? "bad"
              : row.status === "skipped"
                ? "warn"
                : "ok";
          return (
            <Badge tone={tone} showDot>
              {importRowStatusLabels[row.status] ?? row.status}
            </Badge>
          );
        }
      },
      {
        id: "phone",
        header: "SĐT chuẩn hóa",
        cell: ({ row: { original: row } }) => {
          const localPhone = toLocalPhone(row.normalizedPhone);
          if (!localPhone) {
            return <span className="text-xs text-[var(--muted)]">Không có SĐT</span>;
          }
          return (
            <CopyableText
              variant="code-badge"
              size="xs"
              tone="primary"
              value={localPhone}
              displayText={formatPhoneDisplay(row.normalizedPhone)}
              label="SĐT chuẩn hóa"
            />
          );
        }
      },
      {
        id: "reason",
        header: "Hồ sơ / Lý do",
        cell: ({ row: { original: row } }) => {
          const linkedCustomerId =
            row.customerId && isUuid(row.customerId)
              ? row.customerId
              : row.existingCustomerId && isUuid(row.existingCustomerId)
                ? row.existingCustomerId
                : null;
          return (
            <div className="min-w-[180px] max-w-[300px] space-y-1 text-xs">
              <p className="text-[var(--fg)]">
                {importReasonLabels[row.reasonCode] ?? row.reasonCode}
              </p>
              <div className="flex flex-wrap items-center gap-1.5">
                {row.customerCode && (
                  <CopyableText
                    variant="code-badge"
                    size="xs"
                    value={row.customerCode}
                    label="mã khách hàng"
                  />
                )}
                {row.duplicateOfRow !== null && row.duplicateOfRow !== undefined && (
                  <span className="text-[var(--muted)]">Trùng với dòng {row.duplicateOfRow}</span>
                )}
                {linkedCustomerId && (
                  <Link
                    className="font-medium text-[var(--primary)] hover:underline"
                    href={`/customers/${linkedCustomerId}`}
                  >
                    {row.customerId ? "Mở hồ sơ mới" : "Mở hồ sơ có sẵn"}
                  </Link>
                )}
              </div>
            </div>
          );
        }
      },
      {
        id: "tagsNote",
        header: "Nhãn & Ghi chú",
        cell: ({ row: { original: row } }) => (
          <div className="flex max-w-[220px] flex-wrap gap-1">
            {row.tags.map((t) => (
              <Badge key={t} tone="neu">
                {t}
              </Badge>
            ))}
            {row.createNoteInteraction && <Badge tone="info">+ Ghi chú</Badge>}
            {row.tags.length === 0 && !row.createNoteInteraction && (
              <span className="text-xs text-[var(--muted)]">Không có</span>
            )}
          </div>
        )
      },
      {
        id: "issues",
        header: "Cảnh báo & Lỗi cột",
        cell: ({ row: { original: row } }) => {
          if (row.warnings.length === 0 && row.errors.length === 0) {
            return <span className="text-xs text-[var(--muted)]">Hợp lệ</span>;
          }
          return (
            <div className="min-w-[200px] max-w-[340px] space-y-1.5 text-xs">
              {row.warnings.length > 0 && (
                <ul className="list-disc space-y-0.5 pl-4 text-[var(--warn-fg)]">
                  {row.warnings.map((code) => (
                    <li key={code}>
                      <strong>{code}:</strong> {importWarningLabels[code] ?? code}
                    </li>
                  ))}
                </ul>
              )}
              {row.errors.length > 0 && (
                <ul className="list-disc space-y-0.5 pl-4 text-[var(--bad-fg)]">
                  {row.errors.map((err, idx) => (
                    <li key={`${err.column}-${err.code}-${idx}`}>
                      <strong>{err.column}:</strong> {err.message} ({err.code})
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        }
      }
    ],
    []
  );

  const summary = state.result?.summary;

  const filterTabs = useMemo<SegmentedTabItem[]>(() => {
    if (!state.result || !summary) return [];
    return [
      { value: "all", label: "Tất cả", count: state.result.rows.length },
      {
        value: "ready",
        label: summary.dryRun ? "Sẽ nhập" : "Đã nhập",
        count: Number(summary.dryRun ? summary.readyCount : summary.importedCount)
      },
      { value: "skipped", label: "Bỏ qua", count: Number(summary.skippedCount) },
      {
        value: "error",
        label: "Lỗi",
        count: Number(summary.errorCount),
        alertDot: Number(summary.errorCount) > 0 ? "bad" : undefined
      },
      {
        value: "warnings",
        label: "Cảnh báo Zalo",
        count: warningStats.zaloOnlyCount,
        alertDot: warningStats.zaloOnlyCount > 0 ? "warn" : undefined
      }
    ];
  }, [state.result, summary, warningStats.zaloOnlyCount]);

  return (
    <section className="min-w-0 space-y-4" aria-label="Import khách hàng cũ">
      <SectionCard>
        <SectionCardHeader>
          <div className="min-w-0">
            <h2 className="text-[15px] font-semibold text-[var(--fg)]">
              Import khách hàng cũ (.csv / .xlsx)
            </h2>
            <p className="mt-0.5 text-xs leading-relaxed text-[var(--muted)]">
              Hỗ trợ tệp CSV UTF-8 hoặc XLSX (sheet duy nhất hoặc tên{" "}
              <code className="font-mono text-[var(--fg-2)]">KhachHang</code>), tối đa 5 MiB và
              2.000 dòng. Cột cho phép:{" "}
              <code className="font-mono text-[var(--fg-2)]">full_name*</code>,{" "}
              <code className="font-mono text-[var(--fg-2)]">phone</code>,{" "}
              <code className="font-mono text-[var(--fg-2)]">zalo_name</code>,{" "}
              <code className="font-mono text-[var(--fg-2)]">customer_group</code>,{" "}
              <code className="font-mono text-[var(--fg-2)]">tags</code>,{" "}
              <code className="font-mono text-[var(--fg-2)]">note</code>,{" "}
              <code className="font-mono text-[var(--fg-2)]">had_purchase</code>. Trùng SĐT sẽ
              được bỏ qua, không ghi đè hồ sơ có sẵn.
            </p>
          </div>
        </SectionCardHeader>

        <SectionCardBody className="space-y-4">
          <FormField
            id="customer-import-file"
            label="Chọn tệp khách hàng cũ (.csv, .xlsx)"
            hint={
              state.file
                ? `Đã chọn tệp: ${state.file.name} (${formatInt(state.file.size)} byte). Đổi tệp sẽ yêu cầu chạy thử lại trước khi nhập.`
                : "Luôn chạy thử (Dry-run) để kiểm tra lỗi, nhãn mới và cảnh báo trùng Zalo trước khi bấm Nhập dữ liệu."
            }
            error={state.fileError ?? undefined}
          >
            <input
              id="customer-import-file"
              type="file"
              accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              disabled={pending !== null}
              onChange={(event) => {
                const selected = event.target.files?.[0] ?? null;
                setState(customerImportSelectFile(selected));
                setRowFilter("all");
                setPagination((prev) => ({ ...prev, pageIndex: 0 }));
              }}
              className="block w-full cursor-pointer rounded-[var(--radius)] border border-[var(--border)] bg-[var(--canvas)] px-3 py-2 text-[13px] text-[var(--fg)] file:mr-3 file:cursor-pointer file:rounded-[var(--radius-md)] file:border file:border-[var(--border)] file:bg-[var(--bg)] file:px-3 file:py-1 file:text-xs file:font-medium file:text-[var(--fg)] hover:file:bg-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-55"
            />
          </FormField>

          <FormErrorBanner error={state.error} />

          {summary && !summary.dryRun && !summary.committed && (
            <Alert tone="bad" role="alert" title="Chưa thể ghi dữ liệu import">
              Còn {formatInt(summary.errorCount)} dòng lỗi (không có hồ sơ nào được tạo). Vui lòng
              sửa tệp theo bảng lỗi bên dưới và chạy thử lại.
            </Alert>
          )}

          {summary &&
            summary.dryRun &&
            Number(summary.errorCount) === 0 &&
            Number(summary.readyCount) === 0 && (
              <Alert tone="warn" role="status">
                Tất cả {formatInt(summary.totalRows)} dòng đều bị bỏ qua do trùng SĐT — không có
                khách hàng mới nào để nhập.
              </Alert>
            )}
        </SectionCardBody>

        <SectionCardFooter>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="md"
              disabled={!state.file || pending !== null}
              onClick={() => void runDryRun()}
            >
              {pending === "dryRun" ? (
                <Loader2 size={15} aria-hidden="true" className="animate-spin" />
              ) : (
                <FileSpreadsheet size={15} aria-hidden="true" />
              )}
              <span>{pending === "dryRun" ? "Đang chạy thử…" : "Chạy thử (Dry-run)"}</span>
            </Button>

            <Button
              variant="primary"
              size="md"
              disabled={!canApply || pending !== null}
              onClick={() => setConfirmApplyOpen(true)}
            >
              {pending === "apply" ? (
                <Loader2 size={15} aria-hidden="true" className="animate-spin" />
              ) : (
                <Upload size={15} aria-hidden="true" />
              )}
              <span>{pending === "apply" ? "Đang nhập…" : "Nhập dữ liệu"}</span>
            </Button>
          </div>
          {summary && (
            <Badge tone={summary.committed ? "ok" : summary.dryRun ? "info" : "warn"} showDot>
              {summary.committed
                ? "Đã ghi vào hệ thống"
                : summary.dryRun
                  ? "Kết quả chạy thử"
                  : "Chưa ghi (committed = false)"}
            </Badge>
          )}
        </SectionCardFooter>
      </SectionCard>

      {state.result && summary && (
        <div className="min-w-0 space-y-4">
          <div className="grid min-w-0 grid-cols-2 gap-3 lg:grid-cols-5">
            <div className="rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--bg)] p-3.5 shadow-[var(--shadow-xs)]">
              <p className="text-xs text-[var(--muted)]">Tổng số dòng</p>
              <p className="mt-1 text-xl font-bold text-[var(--fg)] tabular-nums">
                {formatInt(summary.totalRows)}
              </p>
            </div>
            <div className="rounded-[var(--radius-card)] border border-[var(--primary-border)] bg-[var(--ok-bg)]/50 p-3.5 shadow-[var(--shadow-xs)]">
              <p className="text-xs text-[var(--ok-fg)]">
                {summary.dryRun ? "Sẽ nhập" : "Đã nhập"}
              </p>
              <p className="mt-1 text-xl font-bold text-[var(--ok-fg)] tabular-nums">
                {formatInt(summary.dryRun ? summary.readyCount : summary.importedCount)}
              </p>
            </div>
            <div className="rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--bg)] p-3.5 shadow-[var(--shadow-xs)]">
              <p className="text-xs text-[var(--muted)]">Bỏ qua (trùng SĐT)</p>
              <p className="mt-1 text-xl font-bold text-[var(--fg)] tabular-nums">
                {formatInt(summary.skippedCount)}
              </p>
              <p className="mt-0.5 text-[11px] text-[var(--muted)] tabular-nums">
                File: {formatInt(summary.duplicateInFileCount)} · Hệ thống:{" "}
                {formatInt(summary.existingPhoneSkippedCount)}
              </p>
            </div>
            <div
              className={`rounded-[var(--radius-card)] border p-3.5 shadow-[var(--shadow-xs)] ${
                Number(summary.errorCount) > 0
                  ? "border-[#f5c2c4] bg-[var(--bad-bg)]/70"
                  : "border-[var(--border)] bg-[var(--bg)]"
              }`}
            >
              <p
                className={`text-xs ${
                  Number(summary.errorCount) > 0 ? "text-[var(--bad-fg)]" : "text-[var(--muted)]"
                }`}
              >
                Dòng lỗi
              </p>
              <p
                className={`mt-1 text-xl font-bold tabular-nums ${
                  Number(summary.errorCount) > 0 ? "text-[var(--bad-fg)]" : "text-[var(--fg)]"
                }`}
              >
                {formatInt(summary.errorCount)}
              </p>
            </div>
            <div className="col-span-2 rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--bg)] p-3.5 shadow-[var(--shadow-xs)] lg:col-span-1">
              <p className="text-xs text-[var(--muted)]">Nhãn / Ghi chú</p>
              <p className="mt-1 text-sm font-semibold text-[var(--fg)] tabular-nums">
                {formatInt(summary.newTags.length)} nhãn mới
              </p>
              <p className="mt-0.5 text-[11px] text-[var(--muted)] tabular-nums">
                {formatInt(summary.createdInteractionsCount)} ghi chú tương tác
              </p>
            </div>
          </div>

          {summary.newTags.length > 0 && (
            <Alert
              tone="info"
              role="status"
              title={
                summary.committed
                  ? "Nhãn mới đã tạo tự động"
                  : "Nhãn mới sẽ được tạo tự động khi nhập"
              }
            >
              <div className="mt-1 flex flex-wrap gap-1.5">
                {summary.newTags.map((tagName) => (
                  <Badge key={tagName} tone="primary">
                    {tagName}
                  </Badge>
                ))}
              </div>
            </Alert>
          )}

          {(warningStats.zaloOnlyCount > 0 || warningStats.possibleDuplicateZaloCount > 0) && (
            <Alert
              tone="warn"
              role="status"
              title="Cảnh báo khách chỉ có tên Zalo (không tự gộp/bỏ qua)"
            >
              <ul className="list-disc space-y-1 pl-4 text-xs">
                {warningStats.zaloOnlyCount > 0 && (
                  <li>
                    <strong>{formatInt(warningStats.zaloOnlyCount)} dòng</strong> có cảnh báo{" "}
                    <code className="font-mono">zalo_only_reimport_risk</code> —{" "}
                    {importWarningLabels.zalo_only_reimport_risk}
                  </li>
                )}
                {warningStats.possibleDuplicateZaloCount > 0 && (
                  <li>
                    <strong>{formatInt(warningStats.possibleDuplicateZaloCount)} dòng</strong> có
                    cảnh báo <code className="font-mono">possible_duplicate_zalo_customer</code> —{" "}
                    {importWarningLabels.possible_duplicate_zalo_customer}
                  </li>
                )}
              </ul>
            </Alert>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <SegmentedTabs
              items={filterTabs}
              value={rowFilter}
              onChange={(next) => {
                setRowFilter(next as ImportRowFilter);
                setPagination((prev) => ({ ...prev, pageIndex: 0 }));
              }}
              ariaLabel="Lọc dòng kết quả import"
            />
          </div>

          <DataTable<CustomerImportRow>
            caption={`Chi tiết từng dòng import (${filteredRows.length} / ${state.result.rows.length} dòng)`}
            data={pagedRows}
            columns={columns}
            totalItems={filteredRows.length}
            pagination={pagination}
            onPaginationChange={setPagination}
            getRowId={(row) => String(row.row)}
            showRowNumbers={true}
            getRowContextMenu={getRowContextMenu}
            itemUnitLabel="dòng"
            emptyMessage="Không có dòng nào phù hợp bộ lọc."
            renderMobileCard={(row, meta) => {
              const localPhone = toLocalPhone(row.normalizedPhone);
              const tone =
                row.status === "error"
                  ? "bad"
                  : row.status === "skipped"
                    ? "warn"
                    : "ok";
              const linkedCustomerId =
                row.customerId && isUuid(row.customerId)
                  ? row.customerId
                  : row.existingCustomerId && isUuid(row.existingCustomerId)
                    ? row.existingCustomerId
                    : null;

              return (
                <div className="min-w-0 space-y-2 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge tone="neu">Dòng tệp #{row.row}</Badge>
                      <Badge tone={tone} showDot>
                        {importRowStatusLabels[row.status] ?? row.status}
                      </Badge>
                      {row.customerCode && (
                        <CopyableText
                          variant="code-badge"
                          size="xs"
                          value={row.customerCode}
                          label="mã khách hàng"
                        />
                      )}
                    </div>
                    {meta.openContextMenu && (
                      <RowContextMenuButton
                        ariaLabel={`Tùy chọn dòng ${row.row}`}
                        onOpen={meta.openContextMenu}
                      />
                    )}
                  </div>

                  {localPhone && (
                    <div>
                      <CopyableText
                        variant="code-badge"
                        size="xs"
                        tone="primary"
                        value={localPhone}
                        displayText={formatPhoneDisplay(row.normalizedPhone)}
                        label="SĐT chuẩn hóa"
                      />
                    </div>
                  )}

                  <p className="text-[var(--fg)]">
                    {importReasonLabels[row.reasonCode] ?? row.reasonCode}
                  </p>

                  {row.tags.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {row.tags.map((t) => (
                        <Badge key={t} tone="neu">
                          {t}
                        </Badge>
                      ))}
                    </div>
                  )}

                  {row.warnings.length > 0 && (
                    <ul className="list-disc space-y-0.5 pl-4 text-[var(--warn-fg)]">
                      {row.warnings.map((code) => (
                        <li key={code}>
                          <strong>{code}:</strong> {importWarningLabels[code] ?? code}
                        </li>
                      ))}
                    </ul>
                  )}

                  {row.errors.length > 0 && (
                    <ul className="list-disc space-y-0.5 pl-4 text-[var(--bad-fg)]">
                      {row.errors.map((err, idx) => (
                        <li key={`${err.column}-${err.code}-${idx}`}>
                          <strong>{err.column}:</strong> {err.message} ({err.code})
                        </li>
                      ))}
                    </ul>
                  )}

                  {linkedCustomerId && (
                    <div className="pt-1">
                      <Link
                        className={buttonClassName({ variant: "outline", size: "sm" })}
                        href={`/customers/${linkedCustomerId}`}
                      >
                        {row.customerId ? "Mở hồ sơ mới" : "Mở hồ sơ có sẵn"}
                      </Link>
                    </div>
                  )}
                </div>
              );
            }}
          />
        </div>
      )}

      <ConfirmDialog
        open={confirmApplyOpen}
        onOpenChange={(nextOpen) => {
          if (!nextOpen && pending !== "apply") setConfirmApplyOpen(false);
        }}
        title="Xác nhận nhập danh sách khách hàng cũ?"
        description={
          <>
            Hệ thống sẽ kiểm tra lại và tạo mới khoảng{" "}
            <strong className="text-[var(--fg)]">{formatInt(summary?.readyCount ?? 0)}</strong> hồ
            sơ khách hàng từ tệp <strong className="text-[var(--fg)]">{state.file?.name}</strong>
            {summary && summary.newTags.length > 0
              ? ` cùng ${formatInt(summary.newTags.length)} nhãn mới (${summary.newTags.join(", ")})`
              : ""}
            . Các dòng trùng SĐT sẽ được bỏ qua, không ghi đè dữ liệu cũ.
          </>
        }
        confirmLabel="Nhập dữ liệu"
        tone="primary"
        busy={pending === "apply"}
        onConfirm={() => void runApply()}
      />
    </section>
  );
}
