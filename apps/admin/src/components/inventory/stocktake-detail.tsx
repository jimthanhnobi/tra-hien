"use client";

import { useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import {
  BookOpen,
  CheckCircle2,
  ClipboardList,
  Loader2,
  PackageSearch,
  RefreshCw,
  RotateCcw,
  Send,
  XCircle
} from "lucide-react";
import { ApiError, isConcurrencyConflict } from "../../lib/api";
import { useRefusal } from "../../lib/use-refusal";
import { cn } from "../../lib/cn";
import {
  InventoryApi,
  inventoryAlertsKey,
  inventoryStockKey,
  inventoryStocktakeKey,
  inventoryStocktakesKey,
  lineVariantNames,
  toVariantLabel,
  type StocktakeView,
  type VariantNames
} from "../../lib/inventory-api";
import {
  documentLineLimit,
  extractLineErrors,
  formatInt,
  formatSignedDelta,
  formatVnDateTime,
  hasStaleStocktakeError,
  isInvalidStatusTransition,
  MAX_RECEIPT_LINES,
  parseCountedQty,
  shortVariantId,
  stocktakeDelta,
  stocktakeStatusLabels,
  type InventoryPermissions
} from "../../lib/inventory-forms";
import { useProductNavigationGuard } from "../products/product-navigation";
import { useAdmin } from "../providers";
import {
  Alert,
  Badge,
  Button,
  ConfirmDialog,
  CopyableText,
  EmptyState,
  FormErrorBanner,
  FormField,
  PanelLoading,
  Input,
  PageHeader,
  RowContextMenu,
  RowContextMenuButton,
  STOCKTAKE_STATUS_BADGE,
  SectionCard,
  SectionCardBody,
  SectionCardHeader,
  StatusBadge,
  buttonClassName,
  useRowContextMenu,
  useToast,
  type RowContextMenuItem
} from "../ui/index";
import {
  VariantIdentity,
  VariantPicker
} from "./variant-picker";

function resolveStocktakeBadge(status: string) {
  return (
    STOCKTAKE_STATUS_BADGE[status] ?? {
      label: stocktakeStatusLabels[status] ?? status,
      tone: "neu" as const
    }
  );
}

export function StocktakeDetail({
  id,
  perms
}: {
  id: string;
  perms: InventoryPermissions;
}) {
  const { api: admin } = useAdmin();
  const api = useMemo(() => new InventoryApi(admin), [admin]);
  const [reloadNonce, setReloadNonce] = useState(0);

  const query = useQuery({
    queryKey: inventoryStocktakeKey(id),
    queryFn: ({ signal }) => api.getStocktake(id, signal),
    refetchOnWindowFocus: false
  });
  const refusal = useRefusal(query, id);

  if (query.isPending) {
    return <PanelLoading label="Đang tải phiên kiểm kê…" rows={6} />;
  }

  const missing = refusal?.status === 404;
  // A failed refetch keeps the open form and what was typed in it.
  if (!query.data || refusal) {
    if (missing) {
      return (
        <EmptyState
          icon={<ClipboardList size={22} />}
          headingAs="h1"
          title="Không tìm thấy phiên kiểm kê"
          description="Phiên kiểm kê không tồn tại hoặc đường dẫn không hợp lệ."
          action={
            <Link
              href="/inventory/stocktakes"
              className={buttonClassName({ variant: "primary", size: "md" })}
            >
              Về danh sách kiểm kê
            </Link>
          }
        />
      );
    }

    return (
      <FormErrorBanner
        error={refusal ?? query.error}
        onReload={() => void query.refetch()}
        reloadLabel="Thử tải lại"
      />
    );
  }

  return (
    <StocktakeDetailBody
      key={`${query.data.document.id}:${reloadNonce}`}
      initialDoc={query.data}
      perms={perms}
      onReloadLatest={async () => {
        const result = await query.refetch();
        if (result.error) throw result.error;
        if (result.data) setReloadNonce((n) => n + 1);
      }}
    />
  );
}

/** The write answers with a finer time than later reads, so times are compared by the millisecond. */
function sameCount(
  a: StocktakeView["lines"][number] | undefined,
  b: StocktakeView["lines"][number] | undefined
): boolean {
  if (!a || !b) return a === b;
  return (
    Date.parse(a.countedAt) === Date.parse(b.countedAt) &&
    a.countedBy === b.countedBy &&
    Number(a.countedQty) === Number(b.countedQty) &&
    Number(a.systemQtyAtCount) === Number(b.systemQtyAtCount)
  );
}

/**
 * Every count moves the session's rowVersion, so people counting different goods would block each other.
 * A conflict is repeated on the latest version only while nobody has counted this same variant since `seen`.
 */
async function saveCount(
  api: InventoryApi,
  seen: StocktakeView,
  variantId: string,
  countedQty: number
): Promise<StocktakeView> {
  const lineOf = (view: StocktakeView) =>
    view.lines.find((line) => line.variantId.toLowerCase() === variantId.toLowerCase());
  let current = seen;
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await api.countStocktakeLine(
        seen.document.id,
        variantId,
        current.document.rowVersion,
        countedQty
      );
    } catch (error) {
      if (attempt === 5 || !isConcurrencyConflict(error)) throw error;
      current = await api.getStocktake(seen.document.id);
      const latest = lineOf(current);
      if (current.document.status !== "counting") throw error;
      // An equal number is no exception: it may have been counted against another system quantity.
      if (!sameCount(latest, lineOf(seen))) throw error;
    }
  }
}

function StocktakeDetailBody({
  initialDoc,
  perms,
  onReloadLatest
}: {
  initialDoc: StocktakeView;
  perms: InventoryPermissions;
  onReloadLatest: () => Promise<void>;
}) {
  const { api: admin, queries } = useAdmin();
  const api = useMemo(() => new InventoryApi(admin), [admin]);
  const toast = useToast();

  const [doc, setDoc] = useState<StocktakeView>(initialDoc);
  const [selectedVariantId, setSelectedVariantId] = useState("");
  const [countedQty, setCountedQty] = useState("");
  const [qtyError, setQtyError] = useState("");
  const [pickerOpen, setPickerOpen] = useState(false);
  const [apiError, setApiError] = useState<unknown>();
  const [staleConflict, setStaleConflict] = useState(false);
  const [pendingAction, setPendingAction] = useState<
    "count" | "submit" | "approve" | "cancel" | "reload" | null
  >(null);
  const [confirmAction, setConfirmAction] = useState<
    "submit" | "approve" | "cancel" | null
  >(null);
  const lineContextMenu = useRowContextMenu<StocktakeView["lines"][number]>();
  const busy = useRef(false);
  const [picked, setPicked] = useState<Record<string, VariantNames>>({});

  const status = doc.document.status;
  const statusMeta = resolveStocktakeBadge(status);
  const isCounting = status === "counting";
  const isSubmitted = status === "submitted";
  const canCancel = isCounting || isSubmitted;
  const lineErrors = useMemo(() => extractLineErrors(apiError), [apiError]);
  const hasStaleLines = hasStaleStocktakeError(apiError);
  const statusChanged = isInvalidStatusTransition(apiError);

  const labels = useMemo<Record<string, VariantNames>>(
    () => ({ ...picked, ...lineVariantNames(doc.lines) }),
    [picked, doc.lines]
  );
  const lineLimit = documentLineLimit(doc.lines.length, "stocktake");
  const isCounted = (variantId: string) =>
    doc.lines.some((line) => line.variantId.toLowerCase() === variantId.toLowerCase());

  const summary = useMemo(() => {
    let discrepancyCount = 0;
    let totalDelta = 0;
    for (const line of doc.lines) {
      const delta = stocktakeDelta(line.countedQty, line.systemQtyAtCount);
      if (delta !== 0) discrepancyCount += 1;
      totalDelta += delta;
    }
    return {
      lineCount: doc.lines.length,
      discrepancyCount,
      totalDelta
    };
  }, [doc.lines]);

  const countDirty = isCounting && Boolean(selectedVariantId || countedQty.trim());
  useProductNavigationGuard(countDirty, pendingAction !== null);

  async function handleSaveCount(event: React.FormEvent) {
    event.preventDefault();
    if (busy.current || staleConflict || !isCounting) return;
    setQtyError("");
    setApiError(undefined);

    if (!selectedVariantId) {
      setQtyError("Vui lòng chọn biến thể để nhập số đếm.");
      return;
    }
    if (lineLimit.full && lineLimit.warning && !isCounted(selectedVariantId)) {
      setQtyError(lineLimit.warning);
      return;
    }
    let parsedQty: number;
    try {
      parsedQty = parseCountedQty(countedQty);
    } catch (e) {
      setQtyError(e instanceof Error ? e.message : "Số đếm không hợp lệ.");
      return;
    }

    const savedVariantKey = selectedVariantId.toLowerCase();
    const savedLabel = labels[savedVariantKey];

    // Serialize count writes per session so rowVersion advances cleanly without self-conflict (RISK-01).
    busy.current = true;
    setPendingAction("count");
    try {
      const updated = await saveCount(api, doc, selectedVariantId, parsedQty);
      setDoc(updated);
      queries.setQueryData(inventoryStocktakeKey(updated.document.id), updated);
      setSelectedVariantId("");
      setCountedQty("");
      toast.success(
        "Đã lưu số đếm kiểm kê.",
        savedLabel
          ? `${savedLabel.sku} · Thực đếm: ${formatInt(parsedQty)}`
          : `Thực đếm: ${formatInt(parsedQty)}`
      );
    } catch (error) {
      setApiError(error);
      if (isConcurrencyConflict(error)) {
        setStaleConflict(true);
        toast.error(
          "Xung đột phiên bản",
          "Phiên kiểm kê đã thay đổi ở phiên làm việc khác."
        );
      } else {
        // Someone else filled the last lines meanwhile: this is the only refusal the server puts on `lines`.
        if (error instanceof ApiError && error.fields.lines) {
          setQtyError(documentLineLimit(MAX_RECEIPT_LINES, "stocktake").warning ?? "");
        }
        toast.error("Không thể lưu số đếm kiểm kê");
      }
    } finally {
      busy.current = false;
      setPendingAction(null);
    }
  }

  async function handleTransition(action: "submit" | "approve" | "cancel") {
    if (busy.current || staleConflict) return;
    setApiError(undefined);
    busy.current = true;
    setPendingAction(action);
    try {
      const updated =
        action === "submit"
          ? await api.submitStocktake(doc.document.id, doc.document.rowVersion)
          : action === "approve"
            ? await api.approveStocktake(doc.document.id, doc.document.rowVersion)
            : await api.cancelStocktake(doc.document.id, doc.document.rowVersion);
      setDoc(updated);
      queries.setQueryData(inventoryStocktakeKey(updated.document.id), updated);
      void queries.invalidateQueries({ queryKey: [...inventoryStocktakesKey, "list"] });
      void queries.invalidateQueries({ queryKey: [...inventoryStocktakesKey, "summary"] });
      if (action === "approve") {
        void queries.invalidateQueries({ queryKey: inventoryStockKey });
        void queries.invalidateQueries({ queryKey: inventoryAlertsKey });
      }
      if (action === "submit") {
        toast.success(`Đã gửi duyệt phiên kiểm kê ${updated.document.code}.`);
      } else if (action === "approve") {
        toast.success(
          `Đã duyệt phiên kiểm kê ${updated.document.code}.`,
          "Đã áp chênh lệch vào tồn kho hiện tại."
        );
      } else {
        toast.info(
          `Đã hủy phiên kiểm kê ${updated.document.code}.`,
          "Phiên kiểm kê không làm thay đổi tồn kho."
        );
      }
    } catch (error) {
      setApiError(error);
      if (isConcurrencyConflict(error)) {
        setStaleConflict(true);
        toast.error(
          "Xung đột phiên bản",
          "Phiên kiểm kê đã thay đổi ở phiên làm việc khác."
        );
      } else {
        toast.error(
          action === "submit"
            ? "Không thể gửi duyệt phiên kiểm kê"
            : action === "approve"
              ? "Không thể duyệt phiên kiểm kê"
              : "Không thể hủy phiên kiểm kê"
        );
      }
    } finally {
      busy.current = false;
      setPendingAction(null);
      setConfirmAction(null);
    }
  }

  async function handleReload() {
    if (busy.current) return;
    busy.current = true;
    setPendingAction("reload");
    try {
      await onReloadLatest();
      toast.info("Đã tải phiên bản mới nhất của phiên kiểm kê.");
    } catch (error) {
      setApiError(error);
      toast.error("Không thể tải lại phiên kiểm kê");
    } finally {
      busy.current = false;
      setPendingAction(null);
    }
  }

  const confirmConfig =
    confirmAction === "submit"
      ? {
          title: `Gửi duyệt phiên kiểm kê ${doc.document.code}?`,
          description:
            "Sau khi gửi duyệt, bạn không thể chỉnh sửa thêm số đếm trên phiên này.",
          confirmLabel: "Xác nhận gửi duyệt",
          tone: "primary" as const
        }
      : confirmAction === "approve"
        ? {
            title: `Duyệt phiên kiểm kê ${doc.document.code}?`,
            description:
              "Hệ thống sẽ áp toàn bộ chênh lệch kiểm kê vào tồn kho hiện tại và ghi bút toán sổ kho. Thao tác này không thể hoàn tác.",
            confirmLabel: "Xác nhận duyệt kiểm kê",
            tone: "primary" as const
          }
        : confirmAction === "cancel"
          ? {
              title: `Hủy phiên kiểm kê ${doc.document.code}?`,
              description:
                "Phiên kiểm kê sẽ chuyển sang trạng thái Đã hủy và không làm thay đổi tồn kho.",
              confirmLabel: "Xác nhận hủy phiên",
              tone: "danger" as const
            }
          : null;

  const activeLineMenu = useMemo(() => {
    const line = lineContextMenu.state?.payload;
    if (!line) return null;
    const label = labels[line.variantId.toLowerCase()];
    const fullName = label
      ? label.variantName
        ? `${label.productName} · ${label.variantName}`
        : label.productName
      : undefined;
    const items: RowContextMenuItem[] = [
      ...(label?.sku
        ? [
            {
              id: "copy-sku",
              label: "Sao chép SKU",
              hint: label.sku,
              copyValue: label.sku,
              copyLabel: "SKU"
            }
          ]
        : []),
      ...(label?.productName
        ? [
            {
              id: "copy-product-name",
              label: "Sao chép tên sản phẩm",
              copyValue: label.productName,
              copyLabel: "tên sản phẩm"
            }
          ]
        : []),
      ...(label?.variantName && fullName
        ? [
            {
              id: "copy-variant-name",
              label: "Sao chép tên biến thể",
              copyValue: fullName,
              copyLabel: "tên biến thể"
            }
          ]
        : []),
      {
        id: "copy-variant-id",
        label: "Sao chép mã biến thể",
        hint: shortVariantId(line.variantId),
        copyValue: line.variantId,
        copyLabel: "mã biến thể"
      },
      {
        id: "copy-stocktake-code",
        label: "Sao chép mã phiên kiểm kê",
        hint: doc.document.code,
        copyValue: doc.document.code,
        copyLabel: "mã phiên kiểm kê"
      },
      ...(perms.canViewMovements
        ? [
            {
              id: "open-movements",
              label: "Xem sổ kho",
              href: `/inventory/${line.variantId}/movements`,
              icon: <BookOpen size={14} aria-hidden="true" className="opacity-70" />,
              dividerBefore: true
            }
          ]
        : []),
      ...(isCounting
        ? [
            {
              id: "recount-line",
              label: "Đếm lại dòng này",
              icon: <RotateCcw size={14} aria-hidden="true" className="opacity-70" />,
              disabled: pendingAction !== null || staleConflict,
              dividerBefore: !perms.canViewMovements,
              onSelect: () => {
                setSelectedVariantId(line.variantId);
                setCountedQty(String(line.countedQty));
                setQtyError("");
              }
            }
          ]
        : [])
    ];
    return { title: label?.sku ?? shortVariantId(line.variantId), items };
  }, [
    doc.document.code,
    isCounting,
    labels,
    lineContextMenu.state,
    pendingAction,
    perms.canViewMovements,
    staleConflict
  ]);

  return (
    <div className="space-y-5">
      <PageHeader
        backHref="/inventory/stocktakes"
        backLabel="Danh sách kiểm kê"
        title={`Phiên kiểm kê ${doc.document.code}`}
        badge={
          <div className="flex flex-wrap items-center gap-2">
            <CopyableText
              variant="code-badge"
              size="sm"
              value={doc.document.code}
              label="mã phiên kiểm kê"
            />
            <StatusBadge label={statusMeta.label} tone={statusMeta.tone} />
          </div>
        }
        description={
          doc.document.note ? `Ghi chú: ${doc.document.note}` : undefined
        }
        meta={
          <>
            <span>Tạo lúc {formatVnDateTime(doc.document.createdAt)}</span>
            {doc.document.submittedAt && (
              <span>Gửi duyệt: {formatVnDateTime(doc.document.submittedAt)}</span>
            )}
            {doc.document.approvedAt && (
              <span>Duyệt lúc: {formatVnDateTime(doc.document.approvedAt)}</span>
            )}
          </>
        }
      />

      <FormErrorBanner error={apiError} />

      {hasStaleLines && (
        <Alert tone="warn" role="alert" title="Số đếm kiểm kê đã lỗi thời">
          <p>
            Một hoặc nhiều dòng có số đếm đã lỗi thời vì có phiên kiểm kê khác duyệt
            trước. Vui lòng hủy phiên kiểm kê hiện tại và tạo phiên mới để đếm lại.
          </p>
        </Alert>
      )}

      {(staleConflict || statusChanged) && (
        <Alert
          tone="warn"
          role="status"
          title={
            staleConflict
              ? "Phiên kiểm kê đã thay đổi ở phiên làm việc khác"
              : "Trạng thái phiên kiểm kê đã thay đổi"
          }
          action={
            <Button
              variant="outline"
              size="sm"
              disabled={pendingAction !== null}
              onClick={() => void handleReload()}
            >
              <RefreshCw
                size={13}
                aria-hidden="true"
                className={cn(pendingAction === "reload" && "animate-spin")}
              />
              <span>
                {pendingAction === "reload"
                  ? "Đang tải…"
                  : "Bỏ thay đổi và tải phiên bản mới"}
              </span>
            </Button>
          }
        >
          <p>
            {staleConflict
              ? "Số liệu bạn đang nhập vẫn được giữ nguyên trên màn hình để đối chiếu trước khi tải bản mới."
              : "Hãy tải lại phiên bản mới nhất trước khi tiếp tục thao tác."}
          </p>
        </Alert>
      )}

      <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-5">
          {isCounting && (
            <SectionCard aria-labelledby="stocktake-count-heading">
              <SectionCardHeader>
                <div>
                  <h2
                    id="stocktake-count-heading"
                    className="text-[15px] font-semibold leading-5 text-[var(--fg)]"
                  >
                    Ghi nhận số đếm biến thể
                  </h2>
                  <p className="mt-0.5 text-xs text-[var(--muted)]">
                    Chọn biến thể và nhập số lượng đếm thực tế tại kho.
                  </p>
                </div>
              </SectionCardHeader>

              <SectionCardBody>
                <form onSubmit={handleSaveCount} noValidate className="space-y-4">
                  {lineLimit.warning && (
                    <Alert tone="warn" role="status">
                      {lineLimit.warning}
                    </Alert>
                  )}
                  <fieldset
                    disabled={pendingAction !== null || staleConflict}
                    className="m-0 space-y-4 border-0 p-0"
                  >
                    <div className="flex flex-col gap-1.5">
                      <span className="text-[13px] font-medium leading-5 text-[var(--fg)]">
                        Biến thể cần đếm{" "}
                        <span aria-hidden="true" className="text-[var(--bad)]">
                          *
                        </span>
                      </span>
                      <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--canvas)] px-3.5 py-2.5">
                        <div className="min-w-0 flex-1">
                          {selectedVariantId ? (
                            <VariantIdentity
                              variantId={selectedVariantId}
                              label={labels[selectedVariantId.toLowerCase()]}
                            />
                          ) : (
                            <span className="text-[13px] text-[var(--muted)]">
                              Chưa chọn biến thể.
                            </span>
                          )}
                        </div>
                        <Button
                          variant="outline"
                          size="md"
                          onClick={() => setPickerOpen(true)}
                        >
                          <PackageSearch size={14} aria-hidden="true" />
                          <span>
                            {selectedVariantId ? "Đổi biến thể" : "Chọn biến thể"}
                          </span>
                        </Button>
                      </div>
                    </div>

                    <FormField
                      id="stocktake-counted-qty"
                      label="Số đếm thực tế (nguyên ≥ 0)"
                      required
                      error={qtyError || undefined}
                    >
                      <Input
                        id="stocktake-counted-qty"
                        type="text"
                        inputMode="numeric"
                        value={countedQty}
                        invalid={Boolean(qtyError)}
                        onChange={(event) => {
                          setCountedQty(event.target.value);
                          if (qtyError) setQtyError("");
                        }}
                        placeholder="Nhập số lượng đếm được…"
                      />
                    </FormField>
                  </fieldset>

                  <div className="flex items-center justify-end border-t border-[var(--border-soft)] pt-3.5">
                    <Button
                      type="submit"
                      variant="primary"
                      size="md"
                      disabled={pendingAction !== null || staleConflict}
                      aria-busy={pendingAction === "count" || undefined}
                    >
                      {pendingAction === "count" && (
                        <Loader2
                          size={14}
                          className="animate-spin"
                          aria-hidden="true"
                        />
                      )}
                      <span>
                        {pendingAction === "count" ? "Đang lưu…" : "Lưu số đếm"}
                      </span>
                    </Button>
                  </div>
                </form>
              </SectionCardBody>
            </SectionCard>
          )}

          <SectionCard
            aria-labelledby="stocktake-lines-heading"
            className="overflow-hidden"
          >
            <SectionCardHeader>
              <div className="flex flex-wrap items-center gap-2">
                <h2
                  id="stocktake-lines-heading"
                  className="text-[15px] font-semibold leading-5 text-[var(--fg)]"
                >
                  Các dòng đã đếm ({doc.lines.length})
                </h2>
                {isCounting && (
                  <span className="text-[12.5px] tabular-nums text-[var(--muted)]">{lineLimit.usage}</span>
                )}
                {summary.discrepancyCount > 0 && (
                  <Badge tone="warn">
                    {formatInt(summary.discrepancyCount)} dòng lệch
                  </Badge>
                )}
              </div>
            </SectionCardHeader>

            <div
              className="hidden w-full overflow-x-auto md:block"
              role="region"
              aria-label="Bảng các dòng kiểm kê"
              tabIndex={0}
            >
              <table className="w-full border-collapse text-left text-sm">
                <caption className="sr-only">
                  Danh sách biến thể đã đếm trong phiên {doc.document.code}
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
                      Biến thể
                    </th>
                    <th
                      scope="col"
                      className="whitespace-nowrap px-2.5 py-2 text-right text-[13px] font-medium text-[var(--fg)]"
                    >
                      Tồn hệ thống lúc đếm
                    </th>
                    <th
                      scope="col"
                      className="whitespace-nowrap px-2.5 py-2 text-right text-[13px] font-medium text-[var(--fg)]"
                    >
                      Thực đếm
                    </th>
                    <th
                      scope="col"
                      className="whitespace-nowrap px-2.5 py-2 text-right text-[13px] font-medium text-[var(--fg)]"
                    >
                      Chênh lệch
                    </th>
                    <th
                      scope="col"
                      className="whitespace-nowrap px-2.5 py-2 text-[13px] font-medium text-[var(--fg)] last:pr-4"
                    >
                      Thời điểm đếm (VN)
                    </th>
                    {isCounting && (
                      <th
                        scope="col"
                        className="whitespace-nowrap py-2 pl-2.5 pr-4 text-right text-[13px] font-medium text-[var(--fg)]"
                      >
                        Thao tác
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {doc.lines.length === 0 ? (
                    <tr>
                      <td
                        colSpan={isCounting ? 7 : 6}
                        className="px-4 py-10 text-center text-sm text-[var(--muted)]"
                      >
                        Chưa có biến thể nào được đếm.
                      </td>
                    </tr>
                  ) : (
                    doc.lines.map((line, lineIndex) => {
                      const key = line.variantId.toLowerCase();
                      const delta = stocktakeDelta(
                        line.countedQty,
                        line.systemQtyAtCount
                      );
                      const lineErr = lineErrors[key];
                      const deltaTone =
                        delta > 0 ? "ok" : delta < 0 ? "bad" : "neu";
                      return (
                        <tr
                          key={line.variantId}
                          onContextMenu={(event) =>
                            lineContextMenu.handleContextMenu(event, line)
                          }
                          className={cn(
                            "group/row border-b border-[var(--border-soft)] last:border-b-0 transition-colors hover:bg-[var(--canvas)]",
                            lineErr && "bg-[var(--bad-bg)]/45 hover:bg-[var(--bad-bg)]/55"
                          )}
                        >
                          <td className="w-12 py-3 pl-4 pr-2 text-center align-top text-[12.5px] font-medium tabular-nums text-[var(--muted)]">
                            {lineIndex + 1}
                          </td>
                          <td className="px-2.5 py-3 align-top">
                            <VariantIdentity
                              variantId={line.variantId}
                              label={labels[key]}
                            />
                            {lineErr && (
                              <Alert
                                tone="bad"
                                role="alert"
                                className="mt-2 px-2.5 py-2 text-[12px]"
                              >
                                {lineErr.messages.map((msg, i) => (
                                  <p key={i}>{msg}</p>
                                ))}
                              </Alert>
                            )}
                          </td>
                          <td className="whitespace-nowrap px-2.5 py-3 text-right align-top text-[13px] tabular-nums text-[var(--fg-2)]">
                            {formatInt(line.systemQtyAtCount)}
                          </td>
                          <td className="whitespace-nowrap px-2.5 py-3 text-right align-top text-[13px] font-semibold tabular-nums text-[var(--fg)]">
                            {formatInt(line.countedQty)}
                          </td>
                          <td className="whitespace-nowrap px-2.5 py-3 text-right align-top">
                            <Badge tone={deltaTone} className="tabular-nums">
                              {formatSignedDelta(delta)}
                            </Badge>
                          </td>
                          <td className="whitespace-nowrap px-2.5 py-3 align-top text-[12.5px] tabular-nums text-[var(--muted)] last:pr-4">
                            {formatVnDateTime(line.countedAt)}
                          </td>
                          {isCounting && (
                            <td className="whitespace-nowrap py-3 pl-2.5 pr-4 text-right align-top">
                              <Button
                                variant="outline"
                                size="sm"
                                disabled={pendingAction !== null || staleConflict}
                                onClick={() => {
                                  setSelectedVariantId(line.variantId);
                                  setCountedQty(String(line.countedQty));
                                  setQtyError("");
                                }}
                              >
                                Đếm lại
                              </Button>
                            </td>
                          )}
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            <div className="divide-y divide-[var(--border-soft)] md:hidden">
              {doc.lines.length === 0 ? (
                <p className="px-4 py-10 text-center text-sm text-[var(--muted)]">
                  Chưa có biến thể nào được đếm.
                </p>
              ) : (
                doc.lines.map((line, lineIndex) => {
                  const key = line.variantId.toLowerCase();
                  const delta = stocktakeDelta(
                    line.countedQty,
                    line.systemQtyAtCount
                  );
                  const lineErr = lineErrors[key];
                  const deltaTone = delta > 0 ? "ok" : delta < 0 ? "bad" : "neu";
                  return (
                    <div
                      key={line.variantId}
                      onContextMenu={(event) =>
                        lineContextMenu.handleContextMenu(event, line)
                      }
                      className={cn(
                        "space-y-2.5 p-3.5",
                        lineErr && "bg-[var(--bad-bg)]/35"
                      )}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              data-mobile-row-number={lineIndex + 1}
                              className="inline-flex items-center rounded-[5px] border border-[var(--border-soft)] bg-[var(--canvas)] px-1.5 py-0.5 font-mono text-[11px] font-medium leading-4 tabular-nums text-[var(--muted)]"
                            >
                              #{lineIndex + 1}
                            </span>
                            <Badge tone={deltaTone} className="tabular-nums">
                              Lệch {formatSignedDelta(delta)}
                            </Badge>
                          </div>
                          <VariantIdentity
                            variantId={line.variantId}
                            label={labels[key]}
                            compact
                          />
                        </div>
                        <RowContextMenuButton
                          ariaLabel={`Tùy chọn sao chép dòng kiểm kê ${lineIndex + 1}`}
                          onOpen={(anchor) =>
                            lineContextMenu.openAtElement(anchor, line)
                          }
                        />
                      </div>

                      <div className="grid grid-cols-2 gap-2 rounded-[var(--radius)] border border-[var(--border-soft)] bg-[var(--canvas)]/70 px-3 py-2 text-xs tabular-nums">
                        <div>
                          <span className="text-[var(--muted)]">Tồn hệ thống</span>
                          <p className="font-semibold text-[var(--fg)]">
                            {formatInt(line.systemQtyAtCount)}
                          </p>
                        </div>
                        <div>
                          <span className="text-[var(--muted)]">Thực đếm</span>
                          <p className="font-semibold text-[var(--fg)]">
                            {formatInt(line.countedQty)}
                          </p>
                        </div>
                        <div className="col-span-2 text-[var(--muted)]">
                          Đếm lúc: {formatVnDateTime(line.countedAt)}
                        </div>
                      </div>

                      {lineErr && (
                        <Alert
                          tone="bad"
                          role="alert"
                          className="px-2.5 py-2 text-[12px]"
                        >
                          {lineErr.messages.map((msg, i) => (
                            <p key={i}>{msg}</p>
                          ))}
                        </Alert>
                      )}

                      {isCounting && (
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={pendingAction !== null || staleConflict}
                          onClick={() => {
                            setSelectedVariantId(line.variantId);
                            setCountedQty(String(line.countedQty));
                            setQtyError("");
                          }}
                        >
                          Đếm lại
                        </Button>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </SectionCard>
        </div>

        <aside aria-label="Tiến độ và luồng duyệt" className="space-y-4 xl:sticky xl:top-[76px]">
          <SectionCard aria-labelledby="stocktake-workflow-heading">
            <SectionCardHeader>
              <h2
                id="stocktake-workflow-heading"
                className="text-[15px] font-semibold leading-5 text-[var(--fg)]"
              >
                Tiến độ &amp; Luồng duyệt
              </h2>
              <StatusBadge label={statusMeta.label} tone={statusMeta.tone} />
            </SectionCardHeader>

            <SectionCardBody className="space-y-4">
              <dl className="m-0 divide-y divide-[var(--border-soft)] rounded-[var(--radius)] border border-[var(--border-soft)] bg-[var(--canvas)] px-3.5">
                <div className="flex items-center justify-between gap-2 py-2.5">
                  <dt className="text-[12.5px] text-[var(--muted)]">
                    Số dòng đã đếm
                  </dt>
                  <dd className="m-0 text-[14px] font-semibold tabular-nums text-[var(--fg)]">
                    {formatInt(summary.lineCount)}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2 py-2.5">
                  <dt className="text-[12.5px] text-[var(--muted)]">
                    Dòng có chênh lệch
                  </dt>
                  <dd
                    className={cn(
                      "m-0 text-[14px] font-semibold tabular-nums",
                      summary.discrepancyCount > 0
                        ? "text-[var(--warn-fg)]"
                        : "text-[var(--fg)]"
                    )}
                  >
                    {formatInt(summary.discrepancyCount)}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2 py-2.5">
                  <dt className="text-[12.5px] text-[var(--muted)]">
                    Tổng chênh lệch
                  </dt>
                  <dd className="m-0">
                    <Badge
                      tone={
                        summary.totalDelta > 0
                          ? "ok"
                          : summary.totalDelta < 0
                            ? "bad"
                            : "neu"
                      }
                      className="tabular-nums"
                    >
                      {formatSignedDelta(summary.totalDelta)}
                    </Badge>
                  </dd>
                </div>
              </dl>

              <dl className="m-0 space-y-1.5 text-[12.5px]">
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-[var(--muted)]">Tạo lúc (VN)</dt>
                  <dd className="m-0 tabular-nums text-[var(--fg-2)]">
                    {formatVnDateTime(doc.document.createdAt)}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-[var(--muted)]">Gửi duyệt</dt>
                  <dd className="m-0 tabular-nums text-[var(--fg-2)]">
                    {formatVnDateTime(doc.document.submittedAt)}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-[var(--muted)]">Duyệt lúc</dt>
                  <dd className="m-0 tabular-nums text-[var(--fg-2)]">
                    {formatVnDateTime(doc.document.approvedAt)}
                  </dd>
                </div>
              </dl>

              {(isCounting || isSubmitted) && (
                <div className="space-y-2.5 border-t border-[var(--border-soft)] pt-3.5">
                  {isCounting && (
                    <>
                      <Button
                        variant="primary"
                        size="md"
                        className="w-full"
                        disabled={
                          pendingAction !== null ||
                          staleConflict ||
                          doc.lines.length === 0
                        }
                        onClick={() => setConfirmAction("submit")}
                      >
                        <Send size={14} aria-hidden="true" />
                        <span>Gửi duyệt</span>
                      </Button>
                      {doc.lines.length === 0 && (
                        <p className="text-[12px] text-[var(--muted)]">
                          Cần ghi nhận ít nhất 1 biến thể trước khi gửi duyệt.
                        </p>
                      )}
                    </>
                  )}

                  {isSubmitted && perms.canApproveStocktake && (
                    <Button
                      variant="primary"
                      size="md"
                      className="w-full"
                      disabled={pendingAction !== null || staleConflict}
                      onClick={() => setConfirmAction("approve")}
                    >
                      <CheckCircle2 size={14} aria-hidden="true" />
                      <span>Duyệt kiểm kê</span>
                    </Button>
                  )}

                  {isSubmitted && !perms.canApproveStocktake && (
                    <Alert tone="info" role="status">
                      <p>
                        Chờ quản lý có quyền{" "}
                        <code className="font-mono text-[12px]">
                          inventory.approve
                        </code>{" "}
                        duyệt phiên kiểm kê này.
                      </p>
                    </Alert>
                  )}

                  {canCancel && (
                    <Button
                      variant="outline"
                      size="md"
                      className="w-full"
                      disabled={pendingAction !== null || staleConflict}
                      onClick={() => setConfirmAction("cancel")}
                    >
                      <XCircle
                        size={14}
                        aria-hidden="true"
                        className="text-[var(--bad-fg)]"
                      />
                      <span>Hủy phiên</span>
                    </Button>
                  )}
                </div>
              )}
            </SectionCardBody>
          </SectionCard>
        </aside>
      </div>

      <ConfirmDialog
        open={confirmConfig !== null}
        onOpenChange={(nextOpen) => {
          if (!nextOpen && pendingAction === null) {
            setConfirmAction(null);
          }
        }}
        title={confirmConfig?.title ?? ""}
        description={confirmConfig?.description ?? ""}
        confirmLabel={confirmConfig?.confirmLabel ?? "Xác nhận"}
        tone={confirmConfig?.tone ?? "primary"}
        busy={confirmAction !== null && pendingAction === confirmAction}
        onConfirm={() => {
          if (confirmAction) {
            void handleTransition(confirmAction);
          }
        }}
      />

      <VariantPicker
        open={pickerOpen}
        mode="single"
        canWrite={perms.canWrite}
        title="Chọn biến thể kiểm kê"
        onClose={() => setPickerOpen(false)}
        onSelect={(items) => {
          if (items[0]) {
            const chosen = items[0];
            setPicked((prev) => ({ ...prev, [chosen.variantId.toLowerCase()]: toVariantLabel(chosen) }));
            setSelectedVariantId(chosen.variantId);
            const existing = doc.lines.find(
              (l) =>
                l.variantId.toLowerCase() === items[0].variantId.toLowerCase()
            );
            setCountedQty(existing ? String(existing.countedQty) : "");
            setQtyError("");
          }
        }}
      />

      <RowContextMenu
        open={Boolean(lineContextMenu.state && activeLineMenu)}
        position={lineContextMenu.state?.position ?? null}
        title={activeLineMenu?.title}
        items={activeLineMenu?.items ?? []}
        onClose={lineContextMenu.close}
      />
    </div>
  );
}
