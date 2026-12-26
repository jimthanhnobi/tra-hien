"use client";

import { useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  BookOpen,
  CheckCircle2,
  FileSpreadsheet,
  Loader2,
  Play,
  Upload
} from "lucide-react";
import { cn } from "../../lib/cn";
import { InventoryApi, type OpeningResult } from "../../lib/inventory-api";
import {
  canApplyOpeningImport,
  formatInt,
  formatVnDateTime,
  isUuid,
  openingApplyError,
  openingApplyResult,
  openingDryRunSuccess,
  openingImportInitialState,
  openingLikelyRecorded,
  openingSelectFile,
  shortVariantId,
  writeUnsettled,
  type OpeningImportState
} from "../../lib/inventory-forms";
import { useProductNavigationGuard } from "../products/product-navigation";
import { useAdmin } from "../providers";
import {
  Alert,
  Badge,
  Button,
  ConfirmDialog,
  CopyableText,
  FormErrorBanner,
  RowContextMenu,
  RowContextMenuButton,
  SectionCard,
  SectionCardBody,
  SectionCardHeader,
  buttonClassName,
  useRowContextMenu,
  useToast,
  type RowContextMenuItem
} from "../ui/index";

export function OpeningImportPanel() {
  const { api: admin, queries } = useAdmin();
  const api = useMemo(() => new InventoryApi(admin), [admin]);
  const toast = useToast();

  const [state, setState] = useState<OpeningImportState>(openingImportInitialState);
  const [pending, setPending] = useState<"dryRun" | "apply" | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const rowContextMenu = useRowContextMenu<OpeningResult["rows"][number]>();
  const busy = useRef(false);

  const canApply = canApplyOpeningImport(state);
  useProductNavigationGuard(
    Boolean(state.previewToken && !state.applied),
    pending !== null
  );

  async function runDryRun() {
    if (busy.current || !state.file) return;
    busy.current = true;
    setPending("dryRun");
    setState((prev) => ({ ...prev, error: undefined }));
    try {
      const result = await api.openingImport(state.file, { dryRun: true });
      setState((prev) => openingDryRunSuccess(prev, result));
      if (Number(result.invalidRows) > 0) {
        toast.warning(
          "Chạy thử hoàn tất với dòng lỗi",
          `${formatInt(result.validRows)} hợp lệ · ${formatInt(result.invalidRows)} lỗi`
        );
      } else {
        toast.info(
          "Chạy thử hợp lệ",
          `${formatInt(result.validRows)} dòng sẵn sàng áp dụng trong 30 phút.`
        );
      }
    } catch (error) {
      setState((prev) => ({
        ...prev,
        previewToken: null,
        previewExpiresAt: null,
        error
      }));
      toast.error("Thao tác nhập tồn đầu kỳ thất bại");
    } finally {
      busy.current = false;
      setPending(null);
    }
  }

  async function runApply() {
    if (busy.current || !state.file || !state.previewToken) return;
    busy.current = true;
    setPending("apply");
    setState((prev) => ({ ...prev, error: undefined }));
    try {
      const result = await api.openingImport(state.file, {
        dryRun: false,
        previewToken: state.previewToken
      });
      setState((prev) => openingApplyResult(prev, result));
      if (result.committed) {
        void queries.invalidateQueries({ queryKey: ["inventory"] });
        toast.success(
          "Đã áp dụng nhập tồn đầu kỳ",
          `Đã ghi sổ kho cho ${formatInt(result.validRows)} dòng biến thể.`
        );
      } else {
        toast.warning(
          "Không ghi thêm dòng nào",
          "Xem lý do ở bảng bên dưới."
        );
      }
    } catch (error) {
      setState((prev) => openingApplyError(prev, error));
      if (writeUnsettled(error, false)) {
        toast.warning("Chưa rõ kết quả", "Có thể tồn đầu kỳ đã được ghi. Bấm áp dụng lại để kiểm tra, hệ thống không ghi hai lần.");
      } else {
        toast.error("Thao tác nhập tồn đầu kỳ thất bại");
      }
    } finally {
      busy.current = false;
      setPending(null);
      setConfirmOpen(false);
    }
  }

  const likelyRecorded = openingLikelyRecorded(state);
  const invalidRowsCount = Number(state.result?.invalidRows ?? 0);

  const activeRowMenu = useMemo(() => {
    const row = rowContextMenu.state?.payload;
    if (!row) return null;
    const errorSummary =
      row.errors.length > 0
        ? row.errors
            .map((err) => `${err.column}: ${err.message} (${err.code})`)
            .join("; ")
        : "";
    const items: RowContextMenuItem[] = [
      ...(row.sku
        ? [
            {
              id: "copy-sku",
              label: "Sao chép SKU",
              hint: row.sku,
              copyValue: row.sku,
              copyLabel: "SKU"
            }
          ]
        : []),
      ...(row.variantId
        ? [
            {
              id: "copy-variant-id",
              label: "Sao chép mã biến thể",
              hint: shortVariantId(row.variantId),
              copyValue: row.variantId,
              copyLabel: "mã biến thể"
            }
          ]
        : []),
      ...(errorSummary
        ? [
            {
              id: "copy-errors",
              label: "Sao chép chi tiết lỗi",
              copyValue: errorSummary,
              copyLabel: "chi tiết lỗi"
            }
          ]
        : []),
      ...(row.variantId && isUuid(row.variantId)
        ? [
            {
              id: "open-movements",
              label: "Xem sổ kho",
              href: `/inventory/${row.variantId}/movements`,
              icon: <BookOpen size={14} aria-hidden="true" className="opacity-70" />,
              dividerBefore: true
            }
          ]
        : [])
    ];
    return {
      title: row.sku || `Dòng ${row.row}`,
      items
    };
  }, [rowContextMenu.state]);

  return (
    <div className="space-y-5">
      <SectionCard aria-labelledby="opening-import-heading">
        <SectionCardHeader>
          <div>
            <h2
              id="opening-import-heading"
              className="text-[16px] font-semibold leading-6 text-[var(--fg)]"
            >
              Nhập tồn đầu kỳ từ tệp CSV / XLSX
            </h2>
            <p className="mt-0.5 text-[13px] text-[var(--muted)]">
              Kiểm tra dữ liệu qua bước chạy thử trước khi ghi nhận tồn
              đầu kỳ vào sổ kho.
            </p>
          </div>
        </SectionCardHeader>

        <SectionCardBody className="space-y-4">
          <div className="flex flex-wrap items-center gap-2 rounded-[var(--radius)] border border-[var(--border-soft)] bg-[var(--canvas)] px-3.5 py-2.5 text-xs text-[var(--fg-2)]">
            <span className="font-medium text-[var(--muted)]">
              Cột bắt buộc:
            </span>
            <code className="rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--bg)] px-1.5 py-0.5 font-mono text-[11.5px] font-semibold text-[var(--fg)]">
              sku
            </code>
            <code className="rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--bg)] px-1.5 py-0.5 font-mono text-[11.5px] font-semibold text-[var(--fg)]">
              quantity
            </code>
            <code className="rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--bg)] px-1.5 py-0.5 font-mono text-[11.5px] font-semibold text-[var(--fg)]">
              unit_cost_vnd
            </code>
            <span className="font-medium text-[var(--muted)]">Nhập bằng tệ thì thêm:</span>
            <code className="rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--bg)] px-1.5 py-0.5 font-mono text-[11.5px] font-semibold text-[var(--fg)]">
              unit_cost_cny
            </code>
            <code className="rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--bg)] px-1.5 py-0.5 font-mono text-[11.5px] font-semibold text-[var(--fg)]">
              exchange_rate
            </code>
            <span className="text-[var(--muted)]">
              (giá tệ và tỷ giá, số lẻ dùng dấu chấm; khi đó để trống unit_cost_vnd, máy tự nhân)
            </span>
            <span aria-hidden="true" className="text-[var(--faint)]">
              ·
            </span>
            <Badge tone="neu">Tối đa 5 MiB</Badge>
            <Badge tone="neu">Tối đa 500 dòng</Badge>
            <span className="text-[var(--muted)]">
              Chỉ áp dụng cho biến thể chưa phát sinh giao dịch kho.
            </span>
          </div>

          <div className="rounded-[var(--radius-card)] border border-dashed border-[var(--border)] bg-[var(--canvas)]/75 p-4 transition-colors hover:border-[var(--primary)]/50">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
              <div
                aria-hidden="true"
                className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg)] text-[var(--primary)]"
              >
                {state.file ? (
                  <FileSpreadsheet size={19} />
                ) : (
                  <Upload size={18} />
                )}
              </div>

              <div className="min-w-0 flex-1 space-y-2">
                <label
                  htmlFor="opening-import-file"
                  className="block text-[13.5px] font-medium leading-5 text-[var(--fg)]"
                >
                  Tệp tồn đầu kỳ (.csv, .xlsx)
                </label>

                <input
                  id="opening-import-file"
                  type="file"
                  accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                  disabled={pending !== null}
                  onChange={(event) => {
                    const selected = event.target.files?.[0] ?? null;
                    setState((prev) => openingSelectFile(prev, selected));
                  }}
                  className="block w-full cursor-pointer text-[13px] text-[var(--fg-2)] file:mr-3 file:cursor-pointer file:rounded-[var(--radius-md)] file:border file:border-[var(--border)] file:bg-[var(--bg)] file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-[var(--fg)] file:transition-colors hover:file:bg-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-55"
                />

                <div className="flex flex-wrap items-center gap-1 text-[12.5px] text-[var(--muted)]">
                  {state.file ? (
                    <>
                      <span>Đã chọn tệp:</span>
                      <CopyableText
                        variant="inline-hover"
                        value={state.file.name}
                        label="tên tệp"
                        textClassName="font-semibold text-[var(--fg)]"
                      />
                      <span>
                        ({formatInt(state.file.size)} byte). Đổi tệp sẽ tự động hủy
                        mã xem trước cũ.
                      </span>
                    </>
                  ) : (
                    <span>Chọn tệp để chạy thử trước khi áp dụng.</span>
                  )}
                </div>
              </div>
            </div>
          </div>

          <FormErrorBanner error={state.error} />

          {likelyRecorded && (
            <Alert
              tone="warn"
              role="alert"
              title="Có thể lần trước đã ghi xong"
              action={
                <Link href="/inventory" className={buttonClassName({ variant: "outline", size: "sm" })}>
                  Xem tồn kho
                </Link>
              }
            >
              <p>
                Lần áp dụng trước bị mất kết nối, và mọi dòng trong tệp nay đều đã có trong sổ kho.
                Hãy xem sổ kho trước, đừng điều chỉnh tay thêm lần nữa.
              </p>
            </Alert>
          )}

          {state.result && !state.result.dryRun && !state.result.committed && !likelyRecorded && (
            <Alert tone="bad" role="alert" title="Chưa thể ghi tồn đầu kỳ">
              <p>
                Chưa thể ghi tồn đầu kỳ do dữ liệu kho thay đổi sau bước chạy thử (
                {formatInt(state.result.invalidRows)} dòng lỗi). Vui lòng kiểm tra
                bảng lỗi bên dưới, chỉnh tệp và chạy thử lại.
              </p>
            </Alert>
          )}

          {state.previewToken && state.previewExpiresAt && (
            <Alert tone="info" role="status" title="Mã xem trước đang có hiệu lực">
              <p>
                Kiểm tra hợp lệ{" "}
                <strong className="font-semibold">
                  {formatInt(state.result?.validRows ?? 0)}
                </strong>{" "}
                dòng. Mã xem trước có hiệu lực đến{" "}
                <strong className="font-semibold tabular-nums">
                  {formatVnDateTime(new Date(state.previewExpiresAt).toISOString())}
                </strong>{" "}
                (tối đa 30 phút).
              </p>
            </Alert>
          )}

          <div className="flex flex-wrap items-center gap-2.5 border-t border-[var(--border-soft)] pt-4">
            <Button
              variant="outline"
              size="md"
              disabled={!state.file || pending !== null}
              aria-busy={pending === "dryRun" || undefined}
              onClick={() => void runDryRun()}
            >
              {pending === "dryRun" ? (
                <Loader2 size={14} className="animate-spin" aria-hidden="true" />
              ) : (
                <Play size={14} aria-hidden="true" />
              )}
              <span>
                {pending === "dryRun" ? "Đang chạy thử…" : "Chạy thử"}
              </span>
            </Button>

            <Button
              variant="primary"
              size="md"
              disabled={!canApply || pending !== null}
              onClick={() => setConfirmOpen(true)}
            >
              <CheckCircle2 size={14} aria-hidden="true" />
              <span>Áp dụng nhập tồn đầu kỳ</span>
            </Button>
          </div>
        </SectionCardBody>
      </SectionCard>

      {state.result && (
        <SectionCard
          aria-labelledby="opening-import-result-heading"
          className="overflow-hidden"
        >
          <SectionCardHeader>
            <h2
              id="opening-import-result-heading"
              className="text-[15px] font-semibold leading-5 text-[var(--fg)]"
            >
              Chi tiết kiểm tra từng dòng ({formatInt(state.result.rows.length)}{" "}
              dòng)
            </h2>
            <Badge
              tone={
                state.result.committed
                  ? "ok"
                  : state.result.dryRun
                    ? invalidRowsCount > 0
                      ? "warn"
                      : "info"
                    : "bad"
              }
            >
              {state.result.committed
                ? "Đã ghi vào sổ kho"
                : state.result.dryRun
                  ? "Kết quả chạy thử"
                  : "Chưa ghi (có lỗi)"}
            </Badge>
          </SectionCardHeader>

          <div className="grid grid-cols-1 gap-3 border-b border-[var(--border-soft)] bg-[var(--canvas)]/60 p-4 sm:grid-cols-3">
            <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg)] px-3.5 py-3">
              <span className="block text-xs font-medium text-[var(--muted)]">
                Dòng hợp lệ
              </span>
              <strong className="mt-1 block text-[20px] font-bold leading-7 tabular-nums text-[var(--ok-fg)]">
                {formatInt(state.result.validRows)}
              </strong>
            </div>

            <div
              className={cn(
                "rounded-[var(--radius)] border px-3.5 py-3",
                invalidRowsCount > 0
                  ? "border-[var(--bad)]/35 bg-[var(--bad-bg)]/70"
                  : "border-[var(--border)] bg-[var(--bg)]"
              )}
            >
              <span
                className={cn(
                  "block text-xs font-medium",
                  invalidRowsCount > 0
                    ? "text-[var(--bad-fg)]"
                    : "text-[var(--muted)]"
                )}
              >
                Dòng lỗi
              </span>
              <strong
                className={cn(
                  "mt-1 block text-[20px] font-bold leading-7 tabular-nums",
                  invalidRowsCount > 0
                    ? "text-[var(--bad-fg)]"
                    : "text-[var(--fg)]"
                )}
              >
                {formatInt(state.result.invalidRows)}
              </strong>
            </div>

            <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg)] px-3.5 py-3">
              <span className="block text-xs font-medium text-[var(--muted)]">
                Trạng thái
              </span>
              <strong className="mt-1 block text-[15px] font-semibold leading-7 text-[var(--fg)]">
                {state.result.committed
                  ? "Đã ghi vào sổ kho"
                  : state.result.dryRun
                    ? "Kết quả chạy thử"
                    : "Chưa ghi (có lỗi)"}
              </strong>
            </div>
          </div>

          <div
            className="hidden w-full overflow-x-auto md:block"
            role="region"
            aria-label="Chi tiết từng dòng nhập tồn đầu kỳ"
            tabIndex={0}
          >
            <table className="w-full border-collapse text-left text-sm">
              <caption className="sr-only">
                Chi tiết kiểm tra từng dòng ({state.result.rows.length} dòng)
              </caption>
              <thead>
                <tr className="h-10 border-b border-[var(--border)] bg-[var(--head)]">
                  <th
                    scope="col"
                    className="w-12 whitespace-nowrap py-2 pl-4 pr-2 text-center text-[13px] font-medium text-[var(--fg)]"
                  >
                    STT
                  </th>
                  <th
                    scope="col"
                    className="whitespace-nowrap px-2.5 py-2 text-[13px] font-medium text-[var(--fg)]"
                  >
                    Dòng tệp
                  </th>
                  <th
                    scope="col"
                    className="whitespace-nowrap px-2.5 py-2 text-[13px] font-medium text-[var(--fg)]"
                  >
                    SKU
                  </th>
                  <th
                    scope="col"
                    className="whitespace-nowrap px-2.5 py-2 text-[13px] font-medium text-[var(--fg)]"
                  >
                    Kết quả
                  </th>
                  <th
                    scope="col"
                    className="whitespace-nowrap py-2 pl-2.5 pr-4 text-[13px] font-medium text-[var(--fg)]"
                  >
                    Lỗi theo cột
                  </th>
                </tr>
              </thead>
              <tbody>
                {state.result.rows.length === 0 ? (
                  <tr>
                    <td
                      colSpan={5}
                      className="px-4 py-10 text-center text-sm text-[var(--muted)]"
                    >
                      Tệp không có dòng dữ liệu.
                    </td>
                  </tr>
                ) : (
                  state.result.rows.map((row, idx) => {
                    const hasRowErrors = row.errors.length > 0;
                    return (
                      <tr
                        key={`${row.row}-${row.sku ?? ""}-${idx}`}
                        onContextMenu={(event) =>
                          rowContextMenu.handleContextMenu(event, row)
                        }
                        className={cn(
                          "group/row border-b border-[var(--border-soft)] last:border-b-0 transition-colors hover:bg-[var(--canvas)]",
                          hasRowErrors &&
                            "bg-[var(--bad-bg)]/45 hover:bg-[var(--bad-bg)]/55"
                        )}
                      >
                        <td className="w-12 py-2.5 pl-4 pr-2 text-center align-top text-[12.5px] font-medium tabular-nums text-[var(--muted)]">
                          {idx + 1}
                        </td>
                        <td className="whitespace-nowrap px-2.5 py-2.5 align-top text-[13px] tabular-nums text-[var(--fg-2)]">
                          {row.row}
                        </td>
                        <td className="whitespace-nowrap px-2.5 py-2.5 align-top">
                          {row.sku ? (
                            <CopyableText
                              variant="code-badge"
                              size="xs"
                              value={row.sku}
                              label="SKU"
                            />
                          ) : (
                            <span className="text-xs italic text-[var(--faint)]">
                              Thiếu SKU
                            </span>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-2.5 py-2.5 align-top">
                          <Badge tone={hasRowErrors ? "bad" : "ok"}>
                            {hasRowErrors ? "Lỗi" : "Hợp lệ"}
                          </Badge>
                        </td>
                        <td className="py-2.5 pl-2.5 pr-4 align-top text-[12.5px]">
                          {!hasRowErrors ? (
                            <span className="text-[var(--faint)]">Không có</span>
                          ) : (
                            <ul className="m-0 list-disc space-y-1 pl-4 text-[var(--bad-fg)]">
                              {row.errors.map((err, errIdx) => (
                                <li key={`${err.column}-${err.code}-${errIdx}`}>
                                  <strong className="font-semibold">
                                    {err.column}:
                                  </strong>{" "}
                                  {err.message}{" "}
                                  <span className="font-mono text-[11.5px] opacity-80">
                                    ({err.code})
                                  </span>
                                </li>
                              ))}
                            </ul>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          <div className="divide-y divide-[var(--border-soft)] md:hidden">
            {state.result.rows.length === 0 ? (
              <p className="px-4 py-10 text-center text-sm text-[var(--muted)]">
                Tệp không có dòng dữ liệu.
              </p>
            ) : (
              state.result.rows.map((row, idx) => {
                const hasRowErrors = row.errors.length > 0;
                return (
                  <div
                    key={`${row.row}-${row.sku ?? ""}-${idx}`}
                    onContextMenu={(event) =>
                      rowContextMenu.handleContextMenu(event, row)
                    }
                    className={cn(
                      "space-y-2 p-3.5",
                      hasRowErrors && "bg-[var(--bad-bg)]/35"
                    )}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            data-mobile-row-number={idx + 1}
                            className="inline-flex items-center rounded-[5px] border border-[var(--border-soft)] bg-[var(--canvas)] px-1.5 py-0.5 font-mono text-[11px] font-medium leading-4 tabular-nums text-[var(--muted)]"
                          >
                            #{idx + 1}
                          </span>
                          <span className="text-xs tabular-nums text-[var(--muted)]">
                            Dòng {row.row}
                          </span>
                          <Badge tone={hasRowErrors ? "bad" : "ok"}>
                            {hasRowErrors ? "Lỗi" : "Hợp lệ"}
                          </Badge>
                        </div>
                        <div>
                          {row.sku ? (
                            <CopyableText
                              variant="code-badge"
                              size="xs"
                              value={row.sku}
                              label="SKU"
                            />
                          ) : (
                            <span className="text-xs italic text-[var(--faint)]">
                              Thiếu SKU
                            </span>
                          )}
                        </div>
                      </div>
                      <RowContextMenuButton
                        ariaLabel={`Tùy chọn sao chép dòng ${idx + 1}`}
                        onOpen={(anchor) =>
                          rowContextMenu.openAtElement(anchor, row)
                        }
                      />
                    </div>

                    {hasRowErrors ? (
                      <ul className="m-0 list-disc space-y-1 pl-4 text-xs text-[var(--bad-fg)]">
                        {row.errors.map((err, errIdx) => (
                          <li key={`${err.column}-${err.code}-${errIdx}`}>
                            <strong className="font-semibold">
                              {err.column}:
                            </strong>{" "}
                            {err.message}{" "}
                            <span className="font-mono text-[11px] opacity-80">
                              ({err.code})
                            </span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-xs text-[var(--faint)]">Không có lỗi</p>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </SectionCard>
      )}

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={(nextOpen) => {
          if (!nextOpen && pending !== "apply") {
            setConfirmOpen(false);
          }
        }}
        title="Xác nhận áp dụng nhập tồn đầu kỳ?"
        description={
          <p>
            Hệ thống sẽ ghi tồn đầu kỳ cho toàn bộ{" "}
            <strong className="font-semibold text-[var(--fg)]">
              {formatInt(state.result?.validRows ?? 0)}
            </strong>{" "}
            dòng hợp lệ từ tệp{" "}
            <strong className="font-semibold text-[var(--fg)]">
              {state.file?.name}
            </strong>
            . Mã xem trước chỉ có hiệu lực trong 30 phút và gắn với đúng tệp vừa
            chạy thử.
          </p>
        }
        confirmLabel="Áp dụng nhập tồn đầu kỳ"
        tone="primary"
        busy={pending === "apply"}
        onConfirm={() => {
          void runApply();
        }}
      />

      <RowContextMenu
        open={Boolean(rowContextMenu.state && activeRowMenu)}
        position={rowContextMenu.state?.position ?? null}
        title={activeRowMenu?.title}
        items={activeRowMenu?.items ?? []}
        onClose={rowContextMenu.close}
      />
    </div>
  );
}
