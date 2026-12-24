"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import Link from "next/link";
import type { ColumnDef, PaginationState } from "@tanstack/react-table";
import {
  Download,
  ExternalLink,
  FileSpreadsheet,
  Loader2,
  Package,
  Upload
} from "lucide-react";
import type { Auth } from "../../lib/api";
import { isLostAnswer } from "../../lib/lost-answer";
import {
  PRODUCT_IMPORT_MAX_COLUMNS,
  PRODUCT_IMPORT_MAX_ROWS,
  PRODUCT_IMPORT_XLSX_SHEET,
  buildProductImportTemplateCsv,
  canApplyProductImport,
  countProductImportWarnings,
  filterProductImportRows,
  flattenProductImportRows,
  formatImportInt,
  formatImportPriceVnd,
  isProductImportRowError,
  productImportApplyResult,
  productImportDryRunSuccess,
  productImportGroupStatusLabels,
  productImportInitialState,
  productImportOperationLabels,
  productImportSelectFile,
  productImportWarningLabels,
  resolveProductImportErrorMessage,
  type FlattenedProductImportRow,
  type ProductImportRowFilter,
  type ProductImportState
} from "../../lib/product-import-forms";
import {
  ProductsApi,
  productIdPattern,
  productRoute,
  productsKey
} from "../../lib/products-api";
import { useAdmin } from "../providers";
import { StatusPage } from "../shell/status-page";
import {
  Alert,
  Badge,
  Button,
  ConfirmDialog,
  CopyableText,
  DataTable,
  FormErrorBanner,
  FormField,
  PageHeader,
  RowContextMenuButton,
  SectionCard,
  SectionCardBody,
  SectionCardFooter,
  SectionCardHeader,
  SegmentedTabs,
  buttonClassName,
  useToast,
  type BadgeTone,
  type RowContextMenuItem,
  type SegmentedTabItem
} from "../ui/index";
import { useProductNavigationGuard } from "./product-navigation";

function resolveStatusTone(status: string): BadgeTone {
  switch (status) {
    case "committed":
      return "ok";
    case "ready":
      return "info";
    case "notProcessed":
      return "warn";
    case "failed":
    case "unknown":
      return "bad";
    default:
      return "neu";
  }
}

export function ProductImportPanel({ user }: { user: Auth["user"] }) {
  const canWrite = user.permissions.includes("catalog.write");
  const canWritePrice = user.permissions.includes("pricing.write");
  const isOwner = user.roles.includes("owner");

  const { api: admin, queries } = useAdmin();
  const api = useMemo(() => new ProductsApi(admin), [admin]);
  const toast = useToast();

  const [state, setState] = useState<ProductImportState>(productImportInitialState);
  const [rowFilter, setRowFilter] = useState<ProductImportRowFilter>("all");
  const [pagination, setPagination] = useState<PaginationState>({ pageIndex: 0, pageSize: 20 });
  const [confirmApplyOpen, setConfirmApplyOpen] = useState(false);
  const [pending, setPending] = useState<"dryRun" | "apply" | null>(null);
  // Name of the file whose real import never answered; kept through later dry runs until an import answers.
  const [lostImport, setLostImport] = useState<string | null>(null);
  const busy = useRef(false);

  const canApply = canApplyProductImport(state);
  useProductNavigationGuard(Boolean(canWrite && state.previewed && !state.applied), pending !== null);

  const allRows = useMemo(() => flattenProductImportRows(state.result), [state.result]);
  const warningStats = useMemo(() => countProductImportWarnings(state.result), [state.result]);

  const filteredRows = useMemo(
    () => filterProductImportRows(allRows, rowFilter),
    [allRows, rowFilter]
  );

  const pagedRows = useMemo(() => {
    const start = pagination.pageIndex * pagination.pageSize;
    return filteredRows.slice(start, start + pagination.pageSize);
  }, [filteredRows, pagination]);

  const handleDownloadTemplate = useCallback(() => {
    const csv = buildProductImportTemplateCsv();
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "mau-import-san-pham.csv";
    anchor.target = "_blank";
    anchor.rel = "noopener noreferrer";
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast.info("Đã tải tệp mẫu CSV", "mau-import-san-pham.csv");
  }, [toast]);

  async function runDryRun() {
    if (busy.current || !state.file) return;
    busy.current = true;
    setPending("dryRun");
    setState((prev) => ({ ...prev, error: undefined }));
    try {
      const result = await api.importProducts(state.file, true);
      setState((prev) => productImportDryRunSuccess(prev, result));
      setRowFilter("all");
      setPagination((prev) => ({ ...prev, pageIndex: 0 }));
      const readyCount = Number(result.summary.ready);
      const failedCount = Number(result.summary.failed);
      if (failedCount > 0 && readyCount > 0) {
        toast.warning(
          "Chạy thử có nhóm hợp lệ và nhóm lỗi",
          `Sẵn sàng tạo nháp ${formatImportInt(readyCount)} nhóm, bỏ qua ${formatImportInt(failedCount)} nhóm lỗi.`
        );
      } else if (failedCount > 0) {
        toast.warning(
          "Chạy thử phát hiện lỗi trên toàn bộ tệp",
          `${formatImportInt(failedCount)} nhóm lỗi cần chỉnh sửa trước khi nhập chính thức.`
        );
      } else {
        toast.info(
          "Đã hoàn tất chạy thử (Dry-run)",
          `Sẵn sàng tạo nháp ${formatImportInt(readyCount)} nhóm sản phẩm (${formatImportInt(result.summary.rows)} dòng).`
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
      const result = await api.importProducts(state.file, false);
      setState((prev) => productImportApplyResult(prev, result));
      setLostImport(null);
      setConfirmApplyOpen(false);
      setPagination((prev) => ({ ...prev, pageIndex: 0 }));
      await queries.invalidateQueries({ queryKey: productsKey });

      const committed = Number(result.summary.committed);
      const failed = Number(result.summary.failed);
      const unknown = Number(result.summary.unknown);
      const notProcessed = Number(result.summary.notProcessed);

      if (unknown > 0 || notProcessed > 0) {
        toast.warning(
          "Import dừng giữa chừng — cần đối chiếu",
          `Đã tạo ${formatImportInt(committed)} nhóm nháp, ${formatImportInt(unknown)} nhóm chưa rõ kết quả và ${formatImportInt(notProcessed)} nhóm chưa xử lý.`
        );
      } else if (committed > 0 && failed > 0) {
        toast.success(
          `Đã tạo ${formatImportInt(committed)} sản phẩm nháp`,
          `Đã bỏ qua ${formatImportInt(failed)} nhóm lỗi theo quy tắc nhập từng phần (BR-CAT-13).`
        );
      } else if (committed > 0) {
        toast.success(
          `Đã tạo ${formatImportInt(committed)} sản phẩm nháp`,
          "Các sản phẩm mới đang ở trạng thái Chưa bán và chưa có tồn kho."
        );
      } else {
        toast.error(
          "Không có sản phẩm nào được tạo",
          `${formatImportInt(failed)} nhóm không hợp lệ khi ghi dữ liệu.`
        );
      }
    } catch (error) {
      const lost = isLostAnswer(error);
      setState((prev) => ({ ...prev, previewed: false, error: lost ? undefined : error }));
      setConfirmApplyOpen(false);
      if (lost) {
        // Groups are saved one by one, so some drafts may already exist.
        setLostImport(state.file.name);
        void queries.invalidateQueries({ queryKey: productsKey });
      }
    } finally {
      busy.current = false;
      setPending(null);
    }
  }

  const getRowContextMenu = useCallback((item: FlattenedProductImportRow) => {
    const validProductId = Boolean(item.productId && productIdPattern.test(item.productId));
    const items: RowContextMenuItem[] = [
      ...(item.groupName
        ? [
            {
              id: "copy-name",
              label: "Sao chép tên sản phẩm",
              copyValue: item.groupName,
              copyLabel: "tên sản phẩm"
            }
          ]
        : []),
      ...(item.sku
        ? [
            {
              id: "copy-sku",
              label: "Sao chép SKU",
              hint: item.sku,
              copyValue: item.sku,
              copyLabel: "SKU"
            }
          ]
        : []),
      ...(item.groupSlug
        ? [
            {
              id: "copy-slug",
              label: "Sao chép product_slug",
              hint: item.groupSlug,
              copyValue: item.groupSlug,
              copyLabel: "product_slug"
            }
          ]
        : []),
      ...(validProductId
        ? [
            {
              id: "open-product",
              label: "Mở chi tiết sản phẩm",
              href: `${productRoute}/${item.productId}`,
              icon: <ExternalLink size={14} aria-hidden="true" />,
              dividerBefore: Boolean(item.groupName || item.sku || item.groupSlug)
            }
          ]
        : [])
    ];
    if (items.length === 0) return null;
    return { title: `Dòng ${item.rowNumber}`, items };
  }, []);

  const columns = useMemo<ColumnDef<FlattenedProductImportRow>[]>(
    () => [
      {
        id: "sourceRow",
        header: "Dòng tệp",
        meta: { align: "center" as const },
        cell: ({ row: { original: item } }) => (
          <span className="font-mono text-xs font-medium text-[var(--fg-2)] tabular-nums">
            #{item.rowNumber}
          </span>
        )
      },
      {
        id: "product",
        header: "Sản phẩm",
        cell: ({ row: { original: item } }) => {
          const validProductId = Boolean(item.productId && productIdPattern.test(item.productId));
          const displayName = item.groupName || "(Thiếu tên sản phẩm)";
          return (
            <div className="min-w-[180px] max-w-[260px] space-y-1">
              {item.groupName ? (
                <CopyableText
                  variant="inline-hover"
                  value={item.groupName}
                  label="tên sản phẩm"
                  className="w-full"
                  displayText={
                    validProductId ? (
                      <Link
                        href={`${productRoute}/${item.productId}`}
                        className="block truncate text-[13px] font-semibold text-[var(--primary)] hover:underline"
                      >
                        {displayName}
                      </Link>
                    ) : (
                      <span className="block truncate text-[13px] font-semibold text-[var(--fg)]">
                        {displayName}
                      </span>
                    )
                  }
                />
              ) : (
                <span className="block text-xs italic text-[var(--muted)]">{displayName}</span>
              )}
              <div className="flex flex-wrap items-center gap-1.5">
                {item.groupSlug ? (
                  <CopyableText
                    variant="code-badge"
                    size="xs"
                    value={item.groupSlug}
                    label="product_slug"
                  />
                ) : (
                  <span className="text-[11px] text-[var(--muted)]">Tự sinh slug</span>
                )}
                {validProductId && (
                  <Link
                    href={`${productRoute}/${item.productId}`}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--primary)] hover:underline"
                  >
                    <span>Mở sản phẩm</span>
                    <ExternalLink size={11} aria-hidden="true" />
                  </Link>
                )}
              </div>
            </div>
          );
        }
      },
      {
        id: "variant",
        header: "Biến thể",
        cell: ({ row: { original: item } }) => (
          <span className="text-xs text-[var(--fg)]">
            {item.variantName || "Mặc định"}
          </span>
        )
      },
      {
        id: "sku",
        header: "SKU",
        cell: ({ row: { original: item } }) => {
          if (item.sku) {
            return (
              <CopyableText
                variant="code-badge"
                size="xs"
                tone="primary"
                value={item.sku}
                label="SKU"
              />
            );
          }
          if (item.generateOnApply) {
            return <Badge tone="info">Tự sinh khi lưu</Badge>;
          }
          return <span className="text-xs text-[var(--muted)]">Chưa xác định</span>;
        }
      },
      {
        id: "price",
        header: "Giá bán",
        meta: { align: "right" as const },
        cell: ({ row: { original: item } }) => (
          <span className="whitespace-nowrap text-xs font-medium text-[var(--fg)] tabular-nums">
            {formatImportPriceVnd(item.priceVnd)}
          </span>
        )
      },
      {
        id: "status",
        header: "Trạng thái",
        cell: ({ row: { original: item } }) => (
          <div className="space-y-1">
            <Badge tone={resolveStatusTone(item.groupStatus)} showDot>
              {productImportGroupStatusLabels[item.groupStatus] ?? item.groupStatus}
            </Badge>
            <p className="text-[11px] text-[var(--muted)]">
              {productImportOperationLabels[item.groupOperation] ?? item.groupOperation}
            </p>
          </div>
        )
      },
      {
        id: "issues",
        header: "Cảnh báo & Lỗi",
        cell: ({ row: { original: item } }) => {
          if (item.warnings.length === 0 && item.errors.length === 0) {
            return <span className="text-xs text-[var(--muted)]">Hợp lệ</span>;
          }
          return (
            <div className="min-w-[200px] max-w-[340px] space-y-1.5 text-xs">
              {item.warnings.length > 0 && (
                <ul className="list-disc space-y-0.5 pl-4 text-[var(--warn-fg)]">
                  {item.warnings.map((code) => (
                    <li key={code}>
                      <strong className="font-mono">{code}:</strong>{" "}
                      {productImportWarningLabels[code] ?? code}
                    </li>
                  ))}
                </ul>
              )}
              {item.errors.length > 0 && (
                <ul className="list-disc space-y-0.5 pl-4 text-[var(--bad-fg)]">
                  {item.errors.map((err, idx) => (
                    <li key={`${err.column}-${err.code}-${idx}`}>
                      <strong className="font-mono">[{err.column}]</strong>{" "}
                      {resolveProductImportErrorMessage(err)}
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
  const readyRowsCount = useMemo(
    () =>
      allRows.filter(
        (item) => item.groupStatus === "ready" || item.groupStatus === "committed"
      ).length,
    [allRows]
  );
  const errorRowsCount = useMemo(
    () => allRows.filter(isProductImportRowError).length,
    [allRows]
  );

  const filterTabs = useMemo<SegmentedTabItem[]>(() => {
    if (!state.result) return [];
    return [
      { value: "all", label: "Tất cả", count: allRows.length },
      { value: "ready", label: "Hợp lệ / Đã tạo", count: readyRowsCount },
      {
        value: "error",
        label: "Lỗi",
        count: errorRowsCount,
        alertDot: errorRowsCount > 0 ? "bad" : undefined
      },
      {
        value: "warnings",
        label: "Cảnh báo",
        count: warningStats.warningRows,
        alertDot: warningStats.warningRows > 0 ? "warn" : undefined
      }
    ];
  }, [state.result, allRows.length, readyRowsCount, errorRowsCount, warningStats.warningRows]);

  if (!canWrite) {
    return <StatusPage status={403} embedded />;
  }

  const readyGroupsCount = Number(summary?.ready ?? 0);
  const committedGroupsCount = Number(summary?.committed ?? 0);
  const failedGroupsCount = Number(summary?.failed ?? 0);
  const unknownGroupsCount = Number(summary?.unknown ?? 0);
  const notProcessedGroupsCount = Number(summary?.notProcessed ?? 0);
  const needsReconciliation = unknownGroupsCount > 0 || notProcessedGroupsCount > 0;

  return (
    <section className="min-w-0 space-y-4" aria-label="Import sản phẩm">
      <PageHeader
        title="Import sản phẩm"
        description="Nhập hàng loạt sản phẩm (ở trạng thái Chưa bán) từ tệp CSV (UTF-8) hoặc Excel (.xlsx) theo từng nhóm product_slug."
        backHref={productRoute}
        backLabel="Về danh sách sản phẩm"
        actions={
          <Button
            type="button"
            variant="outline"
            size="md"
            onClick={handleDownloadTemplate}
          >
            <Download size={15} aria-hidden="true" />
            <span>Tải tệp mẫu CSV</span>
          </Button>
        }
      />

      <SectionCard>
        <SectionCardHeader>
          <div className="min-w-0">
            <h2 className="text-[15px] font-semibold text-[var(--fg)]">
              Hướng dẫn định dạng & quy tắc nhập (BR-CAT-13)
            </h2>
            <p className="mt-0.5 text-xs leading-relaxed text-[var(--muted)]">
              Đọc kỹ giới hạn tệp và phân quyền cột trước khi chạy thử để giảm lỗi theo nhóm.
            </p>
          </div>
        </SectionCardHeader>
        <SectionCardBody className="space-y-3 text-xs leading-relaxed text-[var(--fg-2)]">
          <ul className="list-disc space-y-1.5 pl-4">
            <li>
              Định dạng hỗ trợ: <strong className="text-[var(--fg)]">.csv (UTF-8)</strong> hoặc{" "}
              <strong className="text-[var(--fg)]">.xlsx</strong> (bắt buộc đúng tên sheet{" "}
              <code className="font-mono text-[var(--fg)]">{PRODUCT_IMPORT_XLSX_SHEET}</code>).
              Giới hạn tối đa <strong className="text-[var(--fg)]">5 MiB</strong>,{" "}
              <strong className="text-[var(--fg)]">{formatImportInt(PRODUCT_IMPORT_MAX_ROWS)} dòng</strong>{" "}
              và{" "}
              <strong className="text-[var(--fg)]">{formatImportInt(PRODUCT_IMPORT_MAX_COLUMNS)} cột</strong>.
              Hệ thống chặn công thức Excel và macro.
            </li>
            <li>
              <strong className="text-[var(--fg)]">Chỉ tạo mới ở trạng thái Chưa bán:</strong>{" "}
              không tự mở bán sản phẩm và không tạo tồn kho ban đầu.
            </li>
            <li>
              <strong className="text-[var(--fg)]">Gom nhóm biến thể theo product_slug:</strong>{" "}
              các dòng cùng <code className="font-mono text-[var(--fg)]">product_slug</code> sẽ tạo thành nhiều biến thể của cùng một sản phẩm (các cột cấp sản phẩm như{" "}
              <code className="font-mono text-[var(--fg)]">name</code>,{" "}
              <code className="font-mono text-[var(--fg)]">product_type_code</code> phải giống nhau).
              Nhóm hợp lệ vẫn được nhập ngay cả khi có nhóm khác bị lỗi.
            </li>
            <li>
              Cột bắt buộc: <code className="font-mono text-[var(--fg)]">name</code>,{" "}
              <code className="font-mono text-[var(--fg)]">product_type_code</code>. Thuộc tính động dùng tiền tố{" "}
              <code className="font-mono text-[var(--fg)]">p.&lt;mã&gt;</code> (sản phẩm) hoặc{" "}
              <code className="font-mono text-[var(--fg)]">v.&lt;mã&gt;</code> (biến thể).
            </li>
          </ul>

          <div className="grid min-w-0 gap-2 pt-1 sm:grid-cols-2">
            <div className="flex min-w-0 items-start gap-2 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--canvas)] px-3 py-2">
              <Badge tone={canWritePrice ? "info" : "warn"} className="shrink-0">
                pricing.write
              </Badge>
              <p className="min-w-0 break-words text-xs leading-relaxed text-[var(--fg-2)]">
                {canWritePrice
                  ? "Bạn có quyền điền cột giá bán (price_vnd)."
                  : "Thiếu quyền pricing.write: hãy để trống cột price_vnd để tránh lỗi quyền."}
              </p>
            </div>
            <div className="flex min-w-0 items-start gap-2 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--canvas)] px-3 py-2">
              <Badge tone={isOwner ? "info" : "warn"} className="shrink-0">
                {isOwner ? "owner" : "SKU tự sinh"}
              </Badge>
              <p className="min-w-0 break-words text-xs leading-relaxed text-[var(--fg-2)]">
                {isOwner
                  ? "Vai trò owner được nhập SKU thủ công hoặc để trống cột sku để tự sinh."
                  : "Chỉ vai trò owner được nhập SKU thủ công; hãy để trống cột sku để tự sinh."}
              </p>
            </div>
          </div>
        </SectionCardBody>
      </SectionCard>

      <SectionCard>
        <SectionCardHeader>
          <div className="min-w-0">
            <h2 className="text-[15px] font-semibold text-[var(--fg)]">
              Bước 1 · Chọn tệp & chạy thử (Dry-run)
            </h2>
            <p className="mt-0.5 text-xs leading-relaxed text-[var(--muted)]">
              Luôn chạy thử để kiểm tra kết quả từng nhóm sản phẩm, SKU tự sinh và lỗi từng cột trước khi bấm Nhập chính thức.
            </p>
          </div>
        </SectionCardHeader>

        <SectionCardBody className="space-y-4">
          <FormField
            id="product-import-file"
            label="Chọn tệp sản phẩm (.csv, .xlsx)"
            hint={
              state.file
                ? `Đã chọn tệp: ${state.file.name} (${formatImportInt(state.file.size)} byte). Đổi tệp sẽ yêu cầu chạy thử lại trước khi nhập.`
                : "Chấp nhận tệp .csv (UTF-8) hoặc .xlsx (sheet SanPham), dung lượng từ 1 byte đến 5 MiB."
            }
            error={state.fileError ?? undefined}
          >
            <input
              id="product-import-file"
              type="file"
              accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              disabled={pending !== null}
              onChange={(event) => {
                const selected = event.target.files?.[0] ?? null;
                setState(productImportSelectFile(selected));
                setRowFilter("all");
                setPagination((prev) => ({ ...prev, pageIndex: 0 }));
              }}
              className="block w-full min-w-0 max-w-full cursor-pointer rounded-[var(--radius)] border border-[var(--border)] bg-[var(--canvas)] px-3 py-2 text-[13px] text-[var(--fg)] file:mr-3 file:cursor-pointer file:rounded-[var(--radius-md)] file:border file:border-[var(--border)] file:bg-[var(--bg)] file:px-3 file:py-1 file:text-xs file:font-medium file:text-[var(--fg)] hover:file:bg-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-55"
            />
          </FormField>

          <FormErrorBanner error={state.error} />

          {lostImport && (
            <Alert
              tone="warn"
              role="alert"
              title="Chưa rõ kết quả nhập, có thể đã tạo một phần sản phẩm"
              action={
                <Link href={productRoute} className={buttonClassName({ variant: "outline", size: "sm" })}>
                  <Package size={14} aria-hidden="true" />
                  <span>Mở danh sách sản phẩm</span>
                </Link>
              }
            >
              Không nhận được kết quả khi đang nhập tệp {lostImport}. Hãy đối chiếu các sản phẩm Chưa bán trong danh sách
              và bỏ khỏi tệp những dòng đã có trước khi chạy lại, nếu không có thể tạo trùng.
            </Alert>
          )}

          {summary && !state.applied && readyGroupsCount === 0 && (
            <Alert tone="warn" role="status" title="Không có nhóm sản phẩm hợp lệ để nhập">
              Tất cả {formatImportInt(summary.groups)} nhóm trong tệp đều có lỗi xác thực. Hãy sửa tệp theo bảng chi tiết bên dưới rồi chạy thử lại.
            </Alert>
          )}
        </SectionCardBody>

        <SectionCardFooter>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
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
              type="button"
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
              <span>{pending === "apply" ? "Đang nhập…" : "Nhập chính thức"}</span>
            </Button>
          </div>

          {summary && (
            <Badge tone={state.applied ? (needsReconciliation ? "warn" : "ok") : "info"} showDot>
              {state.applied ? "Kết quả nhập chính thức" : "Kết quả chạy thử"}
            </Badge>
          )}
        </SectionCardFooter>
      </SectionCard>

      {state.result && summary && (
        <div className="min-w-0 space-y-4">
          <div className="grid min-w-0 grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <div className="rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--bg)] p-3.5 shadow-[var(--shadow-xs)]">
              <p className="text-xs text-[var(--muted)]">Tổng nhóm SP</p>
              <p className="mt-1 text-xl font-bold text-[var(--fg)] tabular-nums">
                {formatImportInt(summary.groups)}
              </p>
            </div>
            <div className="rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--bg)] p-3.5 shadow-[var(--shadow-xs)]">
              <p className="text-xs text-[var(--muted)]">Tổng dòng tệp</p>
              <p className="mt-1 text-xl font-bold text-[var(--fg)] tabular-nums">
                {formatImportInt(summary.rows)}
              </p>
            </div>
            <div className="rounded-[var(--radius-card)] border border-[var(--primary-border)] bg-[var(--ok-bg)]/50 p-3.5 shadow-[var(--shadow-xs)]">
              <p className="text-xs text-[var(--ok-fg)]">
                {state.applied ? "Đã tạo nháp" : "Sẵn sàng nhập"}
              </p>
              <p className="mt-1 text-xl font-bold text-[var(--ok-fg)] tabular-nums">
                {formatImportInt(state.applied ? committedGroupsCount : readyGroupsCount)}
              </p>
            </div>
            <div
              className={`rounded-[var(--radius-card)] border p-3.5 shadow-[var(--shadow-xs)] ${
                failedGroupsCount > 0
                  ? "border-[#f5c2c4] bg-[var(--bad-bg)]/70"
                  : "border-[var(--border)] bg-[var(--bg)]"
              }`}
            >
              <p
                className={`text-xs ${
                  failedGroupsCount > 0 ? "text-[var(--bad-fg)]" : "text-[var(--muted)]"
                }`}
              >
                Nhóm lỗi
              </p>
              <p
                className={`mt-1 text-xl font-bold tabular-nums ${
                  failedGroupsCount > 0 ? "text-[var(--bad-fg)]" : "text-[var(--fg)]"
                }`}
              >
                {formatImportInt(failedGroupsCount)}
              </p>
            </div>
            <div
              className={`rounded-[var(--radius-card)] border p-3.5 shadow-[var(--shadow-xs)] ${
                unknownGroupsCount > 0
                  ? "border-[#f5c2c4] bg-[var(--bad-bg)]/70"
                  : "border-[var(--border)] bg-[var(--bg)]"
              }`}
            >
              <p
                className={`text-xs ${
                  unknownGroupsCount > 0 ? "text-[var(--bad-fg)]" : "text-[var(--muted)]"
                }`}
              >
                Chưa rõ kết quả
              </p>
              <p
                className={`mt-1 text-xl font-bold tabular-nums ${
                  unknownGroupsCount > 0 ? "text-[var(--bad-fg)]" : "text-[var(--fg)]"
                }`}
              >
                {formatImportInt(unknownGroupsCount)}
              </p>
            </div>
            <div
              className={`rounded-[var(--radius-card)] border p-3.5 shadow-[var(--shadow-xs)] ${
                notProcessedGroupsCount > 0
                  ? "border-[#f2d080] bg-[var(--warn-bg)]/70"
                  : "border-[var(--border)] bg-[var(--bg)]"
              }`}
            >
              <p
                className={`text-xs ${
                  notProcessedGroupsCount > 0 ? "text-[var(--warn-fg)]" : "text-[var(--muted)]"
                }`}
              >
                Chưa xử lý
              </p>
              <p
                className={`mt-1 text-xl font-bold tabular-nums ${
                  notProcessedGroupsCount > 0 ? "text-[var(--warn-fg)]" : "text-[var(--fg)]"
                }`}
              >
                {formatImportInt(notProcessedGroupsCount)}
              </p>
            </div>
          </div>

          {needsReconciliation && (
            <Alert
              tone="bad"
              role="alert"
              title="Cần đối chiếu sản phẩm trước khi chạy lại import"
              action={
                <Link
                  href={productRoute}
                  className={buttonClassName({ variant: "outline", size: "sm" })}
                >
                  <Package size={14} aria-hidden="true" />
                  <span>Mở danh sách sản phẩm</span>
                </Link>
              }
            >
              Có{" "}
              <strong>{formatImportInt(unknownGroupsCount)} nhóm chưa rõ kết quả ghi</strong> và{" "}
              <strong>{formatImportInt(notProcessedGroupsCount)} nhóm chưa được xử lý</strong>. Hệ
              thống đã chủ động dừng để tránh ghi trùng; hãy kiểm tra các sản phẩm Chưa bán trong danh sách
              sản phẩm trước khi tải tệp chạy lại.
            </Alert>
          )}

          {warningStats.duplicateRiskGroups > 0 && (
            <Alert
              tone="warn"
              role="status"
              title="Cảnh báo nguy cơ tạo trùng sản phẩm khi chạy lại tệp"
            >
              <strong>{formatImportInt(warningStats.duplicateRiskGroups)} nhóm sản phẩm</strong> có
              cảnh báo <code className="font-mono break-all">reimport_can_create_duplicate</code> —{" "}
              {productImportWarningLabels.reimport_can_create_duplicate}
            </Alert>
          )}

          <div className="flex min-w-0 max-w-full flex-wrap items-center justify-between gap-2">
            <SegmentedTabs
              items={filterTabs}
              value={rowFilter}
              onChange={(next) => {
                setRowFilter(next as ProductImportRowFilter);
                setPagination((prev) => ({ ...prev, pageIndex: 0 }));
              }}
              ariaLabel="Lọc dòng kết quả import sản phẩm"
            />
          </div>

          <DataTable<FlattenedProductImportRow>
            caption={`Chi tiết từng dòng import sản phẩm (${filteredRows.length} / ${allRows.length} dòng)`}
            data={pagedRows}
            columns={columns}
            totalItems={filteredRows.length}
            pagination={pagination}
            onPaginationChange={setPagination}
            getRowId={(item) => `${item.groupIndex}-${item.rowNumber}`}
            showRowNumbers={true}
            getRowContextMenu={getRowContextMenu}
            itemUnitLabel="dòng"
            emptyMessage="Không có dòng nào phù hợp bộ lọc."
            renderMobileCard={(item, meta) => {
              const validProductId = Boolean(item.productId && productIdPattern.test(item.productId));
              return (
                <div className="min-w-0 space-y-2 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge tone="neu">#{meta.rowNumber}</Badge>
                      <Badge tone="neu">Dòng tệp #{item.rowNumber}</Badge>
                      <Badge tone={resolveStatusTone(item.groupStatus)} showDot>
                        {productImportGroupStatusLabels[item.groupStatus] ?? item.groupStatus}
                      </Badge>
                    </div>
                    {meta.openContextMenu && (
                      <RowContextMenuButton
                        ariaLabel={`Tùy chọn dòng ${item.rowNumber}`}
                        onOpen={meta.openContextMenu}
                      />
                    )}
                  </div>

                  <div className="min-w-0 space-y-1">
                    {validProductId ? (
                      <Link
                        href={`${productRoute}/${item.productId}`}
                        className="block break-words text-[13px] font-semibold text-[var(--primary)] hover:underline"
                      >
                        {item.groupName || "(Thiếu tên sản phẩm)"}
                      </Link>
                    ) : (
                      <p className="break-words text-[13px] font-semibold text-[var(--fg)]">
                        {item.groupName || "(Thiếu tên sản phẩm)"}
                      </p>
                    )}

                    <div className="flex flex-wrap items-center gap-1.5">
                      {item.groupSlug ? (
                        <CopyableText
                          variant="code-badge"
                          size="xs"
                          value={item.groupSlug}
                          label="product_slug"
                        />
                      ) : (
                        <span className="text-[11px] text-[var(--muted)]">Tự sinh slug</span>
                      )}
                      <span className="text-[var(--muted)]">·</span>
                      <span className="text-[var(--fg-2)]">{item.variantName || "Mặc định"}</span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-2">
                    <div>
                      {item.sku ? (
                        <CopyableText
                          variant="code-badge"
                          size="xs"
                          tone="primary"
                          value={item.sku}
                          label="SKU"
                        />
                      ) : item.generateOnApply ? (
                        <Badge tone="info">Tự sinh khi lưu</Badge>
                      ) : (
                        <span className="text-[var(--muted)]">Chưa xác định SKU</span>
                      )}
                    </div>
                    <span className="font-medium text-[var(--fg)] tabular-nums">
                      {formatImportPriceVnd(item.priceVnd)}
                    </span>
                  </div>

                  {item.warnings.length > 0 && (
                    <ul className="list-disc space-y-0.5 pl-4 text-[var(--warn-fg)]">
                      {item.warnings.map((code) => (
                        <li key={code} className="break-words">
                          <strong className="font-mono break-all">{code}:</strong>{" "}
                          {productImportWarningLabels[code] ?? code}
                        </li>
                      ))}
                    </ul>
                  )}

                  {item.errors.length > 0 && (
                    <ul className="list-disc space-y-0.5 pl-4 text-[var(--bad-fg)]">
                      {item.errors.map((err, idx) => (
                        <li key={`${err.column}-${err.code}-${idx}`} className="break-words">
                          <strong className="font-mono break-all">[{err.column}]</strong>{" "}
                          {resolveProductImportErrorMessage(err)}
                        </li>
                      ))}
                    </ul>
                  )}

                  {validProductId && (
                    <div className="pt-1">
                      <Link
                        href={`${productRoute}/${item.productId}`}
                        className={buttonClassName({ variant: "outline", size: "sm" })}
                      >
                        <ExternalLink size={13} aria-hidden="true" />
                        <span>Mở chi tiết sản phẩm</span>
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
        title="Xác nhận nhập sản phẩm chính thức?"
        description={
          <>
            Hệ thống sẽ tạo mới{" "}
            <strong className="text-[var(--fg)]">{formatImportInt(readyGroupsCount)}</strong> nhóm
            sản phẩm hợp lệ ở trạng thái <strong className="text-[var(--fg)]">Chưa bán</strong>{" "}
            từ tệp <strong className="text-[var(--fg)]">{state.file?.name}</strong> (không tự công
            khai, không tạo tồn kho).
            {failedGroupsCount > 0 ? (
              <>
                {" "}
                Có{" "}
                <strong className="text-[var(--bad-fg)]">
                  {formatImportInt(failedGroupsCount)} nhóm lỗi sẽ bị bỏ qua
                </strong>
                .
              </>
            ) : null}
          </>
        }
        confirmLabel="Nhập chính thức"
        tone="primary"
        busy={pending === "apply"}
        onConfirm={() => void runApply()}
      />
    </section>
  );
}
