"use client";

import { useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { ArrowRight, BookOpen, Loader2, PackageSearch, ShieldAlert } from "lucide-react";
import { adjustmentQrPath, inventoryQrHref, type InventoryQrTarget } from "../../lib/inventory-qr";
import { ProductsApi } from "../../lib/products-api";
import { cn } from "../../lib/cn";
import {
  InventoryApi,
  inventoryAlertsKey,
  inventoryStockKey,
  type AdjustmentView,
  type StockRow,
  type VariantLabel,
  type VariantLookupItem
} from "../../lib/inventory-api";
import {
  INT32_MAX,
  buildAdjustmentPayload,
  formatInt,
  formatSignedDelta,
  shortVariantId,
  writeUnsettled,
  type AdjustmentDirection,
  type AdjustmentFieldErrors,
  type AdjustmentKind,
  type InventoryAdjustmentRequest,
  type InventoryPermissions
} from "../../lib/inventory-forms";
import { useProductNavigationGuard } from "../products/product-navigation";
import { useAdmin } from "../providers";
import {
  Alert,
  Badge,
  Button,
  CopyableText,
  ConfirmDialog,
  InlineLoading,
  FormErrorBanner,
  FormField,
  Input,
  RowContextMenu,
  RowContextMenuButton,
  SectionCard,
  SectionCardBody,
  SectionCardHeader,
  Select,
  Textarea,
  buttonClassName,
  useRowContextMenu,
  useToast,
  type RowContextMenuItem,
  type SelectOption
} from "../ui/index";
import { GoodsEntry, type GoodsListTarget } from "./goods-entry";
import { VariantIdentity, VariantPicker } from "./variant-picker";
import { WaitingGoods } from "./waiting-goods";

interface SessionAdjustmentEntry {
  readonly id: string;
  readonly variantId: string;
  readonly sku: string;
  readonly productName: string;
  readonly variantName: string | null;
  readonly type: AdjustmentKind;
  readonly quantityDelta: number | string;
  readonly onHandAfter: number | string;
  readonly reason: string;
}

const ADJUSTMENT_TYPE_OPTIONS: readonly SelectOption[] = [
  { value: "adjustment", label: "Điều chỉnh tồn kho" },
  { value: "damage", label: "Vỡ / hỏng trong kho" }
];

function parsePreviewPositiveQty(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > INT32_MAX) {
    return null;
  }
  return parsed;
}

type AdjustmentSelection = VariantLabel & Partial<Pick<StockRow, "onHand" | "reserved" | "available">>;

export function AdjustmentsPanel({ perms, canReadCatalog, initialQr, invalidQr }: {
  perms: InventoryPermissions; canReadCatalog: boolean; initialQr?: InventoryQrTarget; invalidQr?: boolean;
}) {
  const { api: admin, queries } = useAdmin();
  const api = useMemo(() => new InventoryApi(admin), [admin]);
  const toast = useToast();

  const [manualVariant, setManualVariant] = useState<AdjustmentSelection | null>(null);
  const [qr, setQr] = useState(initialQr);
  const [nextGoods, setNextGoods] = useState<VariantLookupItem>();
  /** Goods from a pasted list or several labels. Each still gets its own reason and its own ledger entry. */
  const [waiting, setWaiting] = useState<readonly VariantLookupItem[]>([]);
  /** Codes scanned that have not become goods yet: being looked up, waiting for the network, or for a choice. */
  const [hangingCodes, setHangingCodes] = useState(0);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [type, setType] = useState<AdjustmentKind>("adjustment");
  const [direction, setDirection] = useState<AdjustmentDirection>("decrease");
  const [quantity, setQuantity] = useState("1");
  const [reason, setReason] = useState("");
  const [fieldErrors, setFieldErrors] = useState<AdjustmentFieldErrors>({});
  const [apiError, setApiError] = useState<unknown>();
  const [result, setResult] = useState<AdjustmentView | null>(null);
  const [recentEntries, setRecentEntries] = useState<SessionAdjustmentEntry[]>([]);
  const [pending, setPending] = useState(false);
  const entryContextMenu = useRowContextMenu<SessionAdjustmentEntry>();
  const busy = useRef(false);
  // A request whose answer was lost. It is repeated unchanged, with the same key, until its result is known.
  const [unanswered, setUnanswered] = useState<{ payload: InventoryAdjustmentRequest; key: string } | null>(null);
  const locked = pending || unanswered !== null;

  const effectiveDirection: AdjustmentDirection =
    type === "damage" || !perms.canIncreaseAdjustment ? "decrease" : direction;
  const draftChanged = reason !== "" || quantity !== "1" || type !== "adjustment" || direction !== "decrease";
  const qrKey = ["inventory-adjustment-qr", qr?.productId, qr?.variantId] as const;
  const lookup = useQuery({
    queryKey: qrKey,
    enabled: Boolean(qr && canReadCatalog),
    queryFn: async ({ signal }): Promise<AdjustmentSelection | null> => {
      if (!qr) return null;
      const product = await new ProductsApi(admin).get(qr.productId, signal);
      const variant = product.id === qr.productId ? product.variants?.find(row => row.id === qr.variantId) : undefined;
      if (!product.name || !variant?.sku) return null;
      const stock = await api.listStock({ q: variant.sku, page: 1, pageSize: 100 }, signal);
      return stock.items.find(row => row.productId === qr.productId && row.variantId === qr.variantId)
        ?? { ...qr, sku: variant.sku, productName: product.name, variantName: variant.name ?? null };
    }
  });
  const qrPending = Boolean(qr && canReadCatalog && lookup.isPending);
  const selected = qr ? (canReadCatalog && !lookup.isError ? lookup.data ?? null : null) : manualVariant;
  const hangingNotice = hangingCodes > 0 ? `Còn ${formatInt(hangingCodes)} mã vừa quét chưa thành món cần điều chỉnh.` : undefined;
  // A request whose answer was lost may always be repeated: until then the scanned codes cannot be settled either.
  const saveHeld = Boolean(hangingNotice) && !unanswered;
  useProductNavigationGuard(Boolean(manualVariant || draftChanged || waiting.length || hangingNotice), pending, hangingNotice);

  function chooseGoods(item: VariantLookupItem) {
    if (busy.current || unanswered) return;
    const target = { productId: item.productId, variantId: item.variantId };
    window.history.replaceState(null, "", canReadCatalog ? inventoryQrHref(target) : adjustmentQrPath);
    setManualVariant(canReadCatalog ? null : { ...item, variantName: item.variantName ?? null });
    setQr(canReadCatalog ? target : undefined);
    setNextGoods(undefined);
    setApiError(undefined);
    setResult(null);
    setFieldErrors({});
  }

  function askGoods(item: VariantLookupItem) {
    if (selected?.variantId === item.variantId && selected.productId === item.productId) return;
    if (draftChanged) setNextGoods(item);
    else chooseGoods(item);
  }

  function waitFor(items: readonly VariantLookupItem[]) {
    setWaiting((prev) => [...prev, ...items.filter((item) => !prev.some((other) => other.variantId === item.variantId))]);
  }

  const goodsList: GoodsListTarget = {
    title: "Chọn nhiều món cần điều chỉnh",
    columns: {},
    submitLabel: (count) => `Chọn ${formatInt(count)} món`,
    onAdd: (goods) => {
      const items = goods.map(({ item }) => item);
      waitFor(items);
      if (!selected && !draftChanged) chooseGoods(items[0]);
      return { saved: items.map((item) => item.variantId) };
    }
  };

  const directionOptions = useMemo<readonly SelectOption[]>(() => {
    const base: SelectOption[] = [
      { value: "decrease", label: "Giảm tồn kho (-)" }
    ];
    if (type === "adjustment" && perms.canIncreaseAdjustment) {
      base.push({ value: "increase", label: "Tăng tồn kho (+)" });
    }
    return base;
  }, [type, perms.canIncreaseAdjustment]);

  const directionHint =
    type === "damage"
      ? "Báo vỡ / hỏng luôn ghi giảm tồn kho."
      : !perms.canIncreaseAdjustment
        ? "Điều chỉnh tăng tồn kho yêu cầu quyền inventory.approve."
        : undefined;

  const previewQty = parsePreviewPositiveQty(quantity);
  const previewDelta =
    previewQty !== null
      ? effectiveDirection === "decrease"
        ? -previewQty
        : previewQty
      : null;
  const currentOnHand =
    selected && selected.onHand !== null && selected.onHand !== undefined && Number.isFinite(Number(selected.onHand))
      ? Number(selected.onHand)
      : null;
  const currentReserved =
    selected && selected.reserved !== null && selected.reserved !== undefined && Number.isFinite(Number(selected.reserved))
      ? Number(selected.reserved)
      : null;
  const projectedOnHand =
    currentOnHand !== null && previewDelta !== null
      ? currentOnHand + previewDelta
      : null;
  const projectedBelowZero = projectedOnHand !== null && projectedOnHand < 0;
  const projectedBelowReserved =
    projectedOnHand !== null &&
    currentReserved !== null &&
    projectedOnHand >= 0 &&
    projectedOnHand < currentReserved;

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (busy.current || nextGoods || saveHeld) return;
    setApiError(undefined);
    setResult(null);

    let request = unanswered;
    if (!request) {
      const built = buildAdjustmentPayload(
        {
          variantId: selected?.variantId ?? "",
          type,
          direction: effectiveDirection,
          quantity,
          reason
        },
        perms.canIncreaseAdjustment
      );
      if (built.errors || !built.payload) {
        setFieldErrors(built.errors ?? {});
        return;
      }
      request = { payload: built.payload, key: crypto.randomUUID() };
    }

    const { payload, key } = request;
    setFieldErrors({});
    busy.current = true;
    setPending(true);
    try {
      const saved = await api.createAdjustment(payload, key);
      setUnanswered(null);
      setResult(saved);
      setWaiting((prev) => prev.filter((item) => item.variantId !== saved.variantId));
      if (selected) {
        setRecentEntries((prev) => [
          {
            id: saved.id,
            variantId: saved.variantId,
            sku: selected.sku,
            productName: selected.productName,
            variantName: selected.variantName ?? null,
            type: payload.type,
            quantityDelta: saved.quantityDelta,
            onHandAfter: saved.onHandAfter,
            reason: payload.reason
          },
          ...prev
        ]);
      }
      const updateSelection = (prev?: AdjustmentSelection | null) => {
        if (!prev || prev.variantId !== saved.variantId) return prev;
        const hasReserved =
          prev.reserved !== null &&
          prev.reserved !== undefined &&
          Number.isFinite(Number(prev.reserved));
        return {
          ...prev,
          onHand: saved.onHandAfter,
          available: hasReserved
            ? Math.max(0, Number(saved.onHandAfter) - Number(prev.reserved))
            : prev.available
        };
      };
      if (qr) queries.setQueryData<AdjustmentSelection | null>(qrKey, updateSelection);
      else setManualVariant(updateSelection(manualVariant) ?? null);
      setQuantity("1");
      setReason("");
      void queries.invalidateQueries({ queryKey: inventoryStockKey });
      void queries.invalidateQueries({ queryKey: inventoryAlertsKey });
      toast.success(
        "Đã ghi nhận điều chỉnh kho",
        `Biến động ${formatSignedDelta(saved.quantityDelta)} · Tồn sau: ${formatInt(saved.onHandAfter)}`
      );
    } catch (error) {
      // Preserve every form input on 400/403/404/409/422 so the user can inspect or correct without retyping.
      setApiError(error);
      const unsettled = writeUnsettled(error, unanswered !== null);
      setUnanswered(unsettled ? request : null);
      toast.error(
        unsettled ? "Chưa rõ điều chỉnh đã được ghi hay chưa" : "Không thể lưu điều chỉnh kho",
        unsettled ? "Bấm Thử lại yêu cầu cũ trên biểu mẫu." : "Kiểm tra thông báo lỗi trên biểu mẫu."
      );
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  const activeEntryMenu = useMemo(() => {
    const entry = entryContextMenu.state?.payload;
    if (!entry) return null;
    const fullName = entry.variantName
      ? `${entry.productName} · ${entry.variantName}`
      : entry.productName;
    const items: RowContextMenuItem[] = [
      {
        id: "copy-sku",
        label: "Sao chép SKU",
        hint: entry.sku,
        copyValue: entry.sku,
        copyLabel: "SKU"
      },
      {
        id: "copy-name",
        label: "Sao chép tên sản phẩm",
        copyValue: entry.productName,
        copyLabel: "tên sản phẩm"
      },
      ...(entry.variantName
        ? [
            {
              id: "copy-full-name",
              label: "Sao chép tên biến thể",
              copyValue: fullName,
              copyLabel: "tên biến thể"
            }
          ]
        : []),
      {
        id: "copy-movement-id",
        label: "Sao chép mã bút toán",
        hint: shortVariantId(entry.id),
        copyValue: entry.id,
        copyLabel: "mã bút toán"
      },
      {
        id: "copy-reason",
        label: "Sao chép lý do",
        copyValue: entry.reason,
        copyLabel: "lý do"
      },
      ...(perms.canViewMovements
        ? [
            {
              id: "open-movements",
              label: "Xem sổ kho",
              href: `/inventory/${entry.variantId}/movements`,
              icon: <BookOpen size={14} aria-hidden="true" className="opacity-70" />,
              dividerBefore: true
            }
          ]
        : [])
    ];
    return { title: entry.sku, items };
  }, [entryContextMenu.state, perms.canViewMovements]);

  return (
    <div className="space-y-5">
      <SectionCard aria-label="Tìm món cần điều chỉnh">
        <SectionCardBody className="space-y-3">
          <GoodsEntry
            disabled={locked}
            cameraOnce
            onAdd={(items) => {
              if (items.length > 1) waitFor(items);
              askGoods(items[0]);
            }}
            describe={(item) => ({
              text: selected?.variantId === item.variantId ? "Đã chọn. Nhập số lượng và lý do bên dưới." : waiting.some((other) => other.variantId === item.variantId) ? "Đang chờ điều chỉnh." : "Đã nhận."
            })}
            onPending={setHangingCodes}
            list={goodsList}
          />
          {waiting.length > 0 && (
            <WaitingGoods
              title="Chờ điều chỉnh, mỗi món ghi lý do riêng"
              ids={waiting.map((item) => item.variantId)}
              labels={Object.fromEntries(waiting.map((item) => [item.variantId.toLowerCase(), { sku: item.sku, productName: item.productName, variantName: item.variantName ?? null }]))}
              disabled={locked}
              onOpen={(id) => { const item = waiting.find((other) => other.variantId === id); if (item) askGoods(item); }}
              onDrop={(id) => setWaiting((prev) => prev.filter((other) => other.variantId !== id))}
            />
          )}
        </SectionCardBody>
      </SectionCard>
      <ConfirmDialog open={Boolean(nextGoods)} onOpenChange={open => { if (!open) setNextGoods(undefined); }}
        title="Đổi sang món vừa chọn?" description="Phiếu hiện tại có nội dung chưa lưu. Bỏ nội dung để chuyển sang món vừa chọn?"
        cancelLabel="Giữ nội dung" confirmLabel="Bỏ nội dung và đổi món" busy={pending}
        onConfirm={() => {
          if (!nextGoods || busy.current) return;
          setQuantity("1"); setReason(""); setType("adjustment"); setDirection("decrease");
          chooseGoods(nextGoods);
        }} />
      {invalidQr && !qr && !manualVariant && <Alert tone="bad" role="alert">Đường dẫn tem QR không hợp lệ.</Alert>}
      {qr && !canReadCatalog && <Alert tone="warn" role="alert">Cần quyền đọc danh mục để mở tem QR. Hãy chọn biến thể thủ công.</Alert>}
      {qrPending && <InlineLoading label="Đang tìm biến thể từ tem QR…" />}
      {qr && canReadCatalog && lookup.isError && <>
        <FormErrorBanner error={lookup.error} />
        <Button type="button" variant="outline" onClick={() => void lookup.refetch()}>Thử lại tem QR</Button>
      </>}
      {qr && canReadCatalog && lookup.isSuccess && !selected && <Alert tone="bad" role="alert">Không tìm thấy biến thể trên tem QR. Hãy chọn biến thể thủ công.</Alert>}
      <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
      <SectionCard
        aria-labelledby="inventory-adjustments-heading"
        className="min-w-0"
      >
        <SectionCardHeader>
          <div>
            <h2
              id="inventory-adjustments-heading"
              className="text-[16px] font-semibold leading-6 text-[var(--fg)]"
            >
              Điều chỉnh tồn kho &amp; báo vỡ hỏng
            </h2>
            <p className="mt-0.5 text-[13px] text-[var(--muted)]">
              Mọi điều chỉnh đều bắt buộc ghi lý do (tối thiểu 3 ký tự) và tự động
              tạo bút toán sổ kho.
            </p>
          </div>
        </SectionCardHeader>

        <SectionCardBody>
          <form onSubmit={handleSubmit} noValidate className="space-y-4">
            <FormErrorBanner error={apiError} />
            {unanswered && (
              <Alert tone="warn" role="status">
                Chưa rõ máy chủ đã ghi điều chỉnh này hay chưa. Bấm “Thử lại yêu cầu cũ”:
                kho chỉ được ghi một lần. Nếu rời trang này, hãy xem sổ kho trước khi nhập lại.
              </Alert>
            )}

            <fieldset
              disabled={locked}
              className="m-0 min-w-0 space-y-4 border-0 p-0"
            >
              <FormField
                label="Biến thể"
                required
                error={fieldErrors.variantId}
              >
                <div
                  className={cn(
                    "flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius)] border bg-[var(--canvas)] px-3.5 py-3",
                    fieldErrors.variantId
                      ? "border-[var(--bad)]"
                      : "border-[var(--border)]"
                  )}
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    {selected ? (
                      <>
                        <VariantIdentity
                          variantId={selected.variantId}
                          label={selected}
                        />
                        <p className="text-[12px] tabular-nums text-[var(--muted)]">
                          Tồn: <strong className="text-[var(--fg)]">{formatInt(selected.onHand)}</strong>{" "}
                          · Đang giữ:{" "}
                          <strong className="text-[var(--fg)]">
                            {formatInt(selected.reserved)}
                          </strong>{" "}
                          · Khả dụng:{" "}
                          <strong className="text-[var(--fg)]">
                            {formatInt(selected.available)}
                          </strong>
                        </p>
                      </>
                    ) : (
                      <span className="text-[13px] text-[var(--muted)]">
                        Chưa chọn biến thể.
                      </span>
                    )}
                  </div>

                  <Button
                    variant="outline"
                    size="md"
                    disabled={locked}
                    onClick={() => setPickerOpen(true)}
                  >
                    <PackageSearch size={14} aria-hidden="true" />
                    <span>{selected ? "Đổi biến thể" : "Chọn biến thể"}</span>
                  </Button>
                </div>
              </FormField>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <FormField
                  id="adjustment-type"
                  label="Loại nghiệp vụ"
                  required
                >
                  <Select
                    id="adjustment-type"
                    ariaLabel="Loại nghiệp vụ"
                    searchable={false}
                    disabled={locked}
                    value={type}
                    options={ADJUSTMENT_TYPE_OPTIONS}
                    onValueChange={(nextValue) => {
                      const next = nextValue as AdjustmentKind;
                      setType(next);
                      if (next === "damage") setDirection("decrease");
                      setFieldErrors((prev) => ({ ...prev, direction: undefined }));
                    }}
                  />
                </FormField>

                <FormField
                  id="adjustment-direction"
                  label="Chiều điều chỉnh"
                  required
                  hint={directionHint}
                  error={fieldErrors.direction}
                >
                  <Select
                    id="adjustment-direction"
                    ariaLabel="Chiều điều chỉnh"
                    searchable={false}
                    disabled={locked}
                    invalid={Boolean(fieldErrors.direction)}
                    value={effectiveDirection}
                    options={directionOptions}
                    onValueChange={(nextValue) => {
                      setDirection(nextValue as AdjustmentDirection);
                      setFieldErrors((prev) => ({ ...prev, direction: undefined }));
                    }}
                  />
                </FormField>
              </div>

              <FormField
                id="adjustment-qty"
                label="Số lượng (nguyên dương)"
                required
                error={fieldErrors.quantity}
              >
                <Input
                  id="adjustment-qty"
                  type="text"
                  inputMode="numeric"
                  value={quantity}
                  invalid={Boolean(fieldErrors.quantity)}
                  onChange={(event) => {
                    setQuantity(event.target.value);
                    if (fieldErrors.quantity) {
                      setFieldErrors((prev) => ({ ...prev, quantity: undefined }));
                    }
                  }}
                />
              </FormField>

              <FormField
                id="adjustment-reason"
                label="Lý do điều chỉnh (tối thiểu 3 ký tự)"
                required
                error={fieldErrors.reason}
              >
                <Textarea
                  id="adjustment-reason"
                  rows={3}
                  maxLength={2000}
                  value={reason}
                  invalid={Boolean(fieldErrors.reason)}
                  onChange={(event) => {
                    setReason(event.target.value);
                    if (fieldErrors.reason) {
                      setFieldErrors((prev) => ({ ...prev, reason: undefined }));
                    }
                  }}
                  placeholder="Mô tả nguyên nhân điều chỉnh hoặc tình trạng vỡ hỏng…"
                />
              </FormField>
            </fieldset>

            <div className="flex flex-wrap items-center justify-end gap-3 border-t border-[var(--border-soft)] pt-4">
              {saveHeld && (
                <p role="status" className="min-w-0 flex-1 text-[12.5px] leading-relaxed text-[var(--warn-fg)]">
                  Chưa lưu được. {hangingNotice} Xử lý ở khung quét: thử lại, chọn đúng món hoặc bỏ qua.
                </p>
              )}
              <Button
                type="submit"
                variant="primary"
                size="md"
                disabled={pending || qrPending || Boolean(nextGoods) || saveHeld}
                aria-busy={pending || undefined}
              >
                {pending && (
                  <Loader2 size={14} className="animate-spin" aria-hidden="true" />
                )}
                <span>{pending ? "Đang lưu…" : unanswered ? "Thử lại yêu cầu cũ" : "Lưu điều chỉnh"}</span>
              </Button>
            </div>
          </form>
        </SectionCardBody>
      </SectionCard>

      <aside aria-label="Xem trước biến động và quy tắc" className="space-y-4 xl:sticky xl:top-[76px]">
        <SectionCard aria-labelledby="adjustment-preview-heading">
          <SectionCardHeader>
            <h2
              id="adjustment-preview-heading"
              className="text-[15px] font-semibold leading-5 text-[var(--fg)]"
            >
              Xem trước biến động
            </h2>
          </SectionCardHeader>

          <SectionCardBody className="space-y-3.5">
            {selected ? (
              <>
                <VariantIdentity
                  variantId={selected.variantId}
                  label={selected}
                  compact
                />

                <dl className="m-0 divide-y divide-[var(--border-soft)] rounded-[var(--radius)] border border-[var(--border-soft)] bg-[var(--canvas)] px-3.5">
                  <div className="flex items-center justify-between gap-2 py-2.5">
                    <dt className="text-[12.5px] text-[var(--muted)]">
                      Tồn kho hiện tại
                    </dt>
                    <dd className="m-0 text-[14px] font-semibold tabular-nums text-[var(--fg)]">
                      {formatInt(selected.onHand)}
                    </dd>
                  </div>

                  <div className="flex items-center justify-between gap-2 py-2.5">
                    <dt className="text-[12.5px] text-[var(--muted)]">
                      Biến động
                    </dt>
                    <dd className="m-0">
                      {previewDelta !== null ? (
                        <Badge
                          tone={previewDelta > 0 ? "ok" : "bad"}
                          className="tabular-nums"
                        >
                          {formatSignedDelta(previewDelta)}
                        </Badge>
                      ) : (
                        <span className="text-xs text-[var(--faint)]">
                          Nhập số hợp lệ
                        </span>
                      )}
                    </dd>
                  </div>

                  <div className="flex items-center justify-between gap-2 py-2.5">
                    <dt className="text-[12.5px] text-[var(--muted)]">
                      Tồn dự kiến sau điều chỉnh
                    </dt>
                    <dd
                      className={cn(
                        "m-0 text-[14px] font-bold tabular-nums",
                        projectedBelowZero
                          ? "text-[var(--bad-fg)]"
                          : projectedBelowReserved
                            ? "text-[var(--warn-fg)]"
                            : "text-[var(--fg)]"
                      )}
                    >
                      {projectedOnHand !== null ? formatInt(projectedOnHand) : "Chưa xác định"}
                    </dd>
                  </div>
                </dl>

                {projectedBelowZero && (
                  <Alert tone="bad" role="status">
                    <p>
                      Tồn kho dự kiến nhỏ hơn 0. Hệ thống sẽ từ chối lưu nếu vượt
                      quá tồn khả dụng hiện tại.
                    </p>
                  </Alert>
                )}

                {projectedBelowReserved && (
                  <Alert tone="warn" role="status">
                    <p>
                      Tồn dự kiến ({formatInt(projectedOnHand)}) nhỏ hơn số lượng
                      đang giữ ({formatInt(currentReserved)}).
                    </p>
                  </Alert>
                )}
              </>
            ) : (
              <p className="rounded-[var(--radius)] border border-dashed border-[var(--border)] bg-[var(--canvas)] px-3.5 py-4 text-[12.5px] leading-relaxed text-[var(--muted)]">
                Chọn một biến thể ở cột bên trái để xem trước tồn kho hiện tại và
                mức tồn dự kiến sau khi ghi nhận điều chỉnh.
              </p>
            )}

            <div className="flex items-start gap-2 rounded-[var(--radius)] border border-[var(--border-soft)] bg-[var(--canvas)]/70 p-3 text-[12px] leading-relaxed text-[var(--muted)]">
              <ShieldAlert
                size={15}
                aria-hidden="true"
                className="mt-0.5 shrink-0 text-[var(--fg-2)]"
              />
              <div className="space-y-1">
                <p className="font-medium text-[var(--fg-2)]">
                  Quy tắc phân quyền điều chỉnh
                </p>
                <p>
                  Báo vỡ / hỏng luôn ghi giảm tồn kho.{" "}
                  {perms.canIncreaseAdjustment ? (
                    <>
                      Bạn có quyền{" "}
                      <code className="font-mono text-[11.5px]">
                        inventory.approve
                      </code>{" "}
                      nên có thể ghi nhận cả điều chỉnh tăng và giảm.
                    </>
                  ) : (
                    <>
                      Điều chỉnh tăng tồn kho yêu cầu quyền{" "}
                      <code className="font-mono text-[11.5px]">
                        inventory.approve
                      </code>
                      .
                    </>
                  )}
                </p>
              </div>
            </div>
          </SectionCardBody>
        </SectionCard>

        {result && (
          <SectionCard aria-labelledby="adjustment-result-heading">
            <SectionCardHeader>
              <h2
                id="adjustment-result-heading"
                className="text-[15px] font-semibold leading-5 text-[var(--fg)]"
              >
                Bút toán vừa ghi nhận
              </h2>
              <Badge tone="ok">Đã ghi sổ</Badge>
            </SectionCardHeader>

            <SectionCardBody className="space-y-3">
              <dl className="m-0 divide-y divide-[var(--border-soft)] rounded-[var(--radius)] border border-[var(--border-soft)] bg-[var(--canvas)] px-3.5">
                <div className="flex items-center justify-between gap-2 py-2.5">
                  <dt className="text-[12.5px] text-[var(--muted)]">Mã bút toán</dt>
                  <dd className="m-0">
                    <CopyableText
                      variant="code-badge"
                      size="xs"
                      value={result.id}
                      displayText={shortVariantId(result.id)}
                      label="mã bút toán"
                    />
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2 py-2.5">
                  <dt className="text-[12.5px] text-[var(--muted)]">Biến động</dt>
                  <dd className="m-0">
                    <Badge
                      tone={Number(result.quantityDelta) > 0 ? "ok" : "bad"}
                      className="tabular-nums"
                    >
                      {formatSignedDelta(result.quantityDelta)}
                    </Badge>
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2 py-2.5">
                  <dt className="text-[12.5px] text-[var(--muted)]">
                    Tồn kho sau điều chỉnh
                  </dt>
                  <dd className="m-0 text-[14px] font-semibold tabular-nums text-[var(--fg)]">
                    {formatInt(result.onHandAfter)}
                  </dd>
                </div>
              </dl>

              <Link
                href={`/inventory/${result.variantId}/movements`}
                className={buttonClassName({
                  variant: "outline",
                  size: "md",
                  className: "w-full"
                })}
              >
                <span>Xem sổ kho biến thể</span>
                <ArrowRight size={14} aria-hidden="true" />
              </Link>
            </SectionCardBody>
          </SectionCard>
        )}
      </aside>
      </div>

      {recentEntries.length > 0 && (
        <SectionCard
          aria-labelledby="recent-adjustments-heading"
          className="overflow-hidden"
        >
          <SectionCardHeader>
            <h2
              id="recent-adjustments-heading"
              className="text-[15px] font-semibold leading-5 text-[var(--fg)]"
            >
              Bút toán đã ghi nhận trong phiên ({recentEntries.length})
            </h2>
          </SectionCardHeader>

          <div
            className="hidden w-full overflow-x-auto md:block"
            role="region"
            aria-label="Danh sách bút toán điều chỉnh đã ghi nhận trong phiên"
            tabIndex={0}
          >
            <table className="w-full border-collapse text-left text-sm">
              <caption className="sr-only">
                Bút toán điều chỉnh kho đã ghi nhận trong phiên làm việc hiện tại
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
                    className="whitespace-nowrap px-2.5 py-2 text-[13px] font-medium text-[var(--fg)]"
                  >
                    Mã bút toán
                  </th>
                  <th
                    scope="col"
                    className="whitespace-nowrap px-2.5 py-2 text-right text-[13px] font-medium text-[var(--fg)]"
                  >
                    Biến động
                  </th>
                  <th
                    scope="col"
                    className="whitespace-nowrap px-2.5 py-2 text-right text-[13px] font-medium text-[var(--fg)]"
                  >
                    Tồn sau
                  </th>
                  <th
                    scope="col"
                    className="whitespace-nowrap px-2.5 py-2 text-[13px] font-medium text-[var(--fg)]"
                  >
                    Lý do
                  </th>
                  <th
                    scope="col"
                    className="whitespace-nowrap py-2 pl-2.5 pr-4 text-right text-[13px] font-medium text-[var(--fg)]"
                  >
                    Thao tác
                  </th>
                </tr>
              </thead>
              <tbody>
                {recentEntries.map((entry, idx) => {
                  const deltaNum = Number(entry.quantityDelta);
                  return (
                    <tr
                      key={entry.id}
                      onContextMenu={(event) =>
                        entryContextMenu.handleContextMenu(event, entry)
                      }
                      className="group/row border-b border-[var(--border-soft)] last:border-b-0 transition-colors hover:bg-[var(--canvas)]"
                    >
                      <td className="w-12 py-2.5 pl-4 pr-2 text-center align-middle text-[12.5px] font-medium tabular-nums text-[var(--muted)]">
                        {idx + 1}
                      </td>
                      <td className="px-2.5 py-2.5 align-middle">
                        <VariantIdentity
                          variantId={entry.variantId}
                          label={{
                            sku: entry.sku,
                            productName: entry.productName,
                            variantName: entry.variantName
                          }}
                          compact
                        />
                      </td>
                      <td className="whitespace-nowrap px-2.5 py-2.5 align-middle">
                        <CopyableText
                          variant="code-badge"
                          size="xs"
                          value={entry.id}
                          displayText={shortVariantId(entry.id)}
                          label="mã bút toán"
                        />
                      </td>
                      <td className="whitespace-nowrap px-2.5 py-2.5 text-right align-middle">
                        <Badge
                          tone={deltaNum > 0 ? "ok" : "bad"}
                          className="tabular-nums"
                        >
                          {formatSignedDelta(entry.quantityDelta)}
                        </Badge>
                      </td>
                      <td className="whitespace-nowrap px-2.5 py-2.5 text-right align-middle text-[13px] font-semibold tabular-nums text-[var(--fg)]">
                        {formatInt(entry.onHandAfter)}
                      </td>
                      <td className="px-2.5 py-2.5 align-middle">
                        <CopyableText
                          variant="inline-hover"
                          value={entry.reason}
                          label="lý do"
                          className="max-w-[240px]"
                          textClassName="text-[13px] text-[var(--fg-2)]"
                        />
                      </td>
                      <td className="whitespace-nowrap py-2.5 pl-2.5 pr-4 text-right align-middle">
                        {perms.canViewMovements && (
                          <Link
                            href={`/inventory/${entry.variantId}/movements`}
                            className={buttonClassName({ variant: "outline", size: "sm" })}
                          >
                            Sổ kho
                          </Link>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="divide-y divide-[var(--border-soft)] md:hidden">
            {recentEntries.map((entry, idx) => {
              const deltaNum = Number(entry.quantityDelta);
              return (
                <div
                  key={entry.id}
                  onContextMenu={(event) =>
                    entryContextMenu.handleContextMenu(event, entry)
                  }
                  className="space-y-2 p-3.5"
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
                        <CopyableText
                          variant="code-badge"
                          size="xs"
                          value={entry.id}
                          displayText={shortVariantId(entry.id)}
                          label="mã bút toán"
                        />
                        <Badge
                          tone={deltaNum > 0 ? "ok" : "bad"}
                          className="tabular-nums"
                        >
                          {formatSignedDelta(entry.quantityDelta)}
                        </Badge>
                      </div>
                      <VariantIdentity
                        variantId={entry.variantId}
                        label={{
                          sku: entry.sku,
                          productName: entry.productName,
                          variantName: entry.variantName
                        }}
                        compact
                      />
                    </div>
                    <RowContextMenuButton
                      ariaLabel={`Tùy chọn sao chép bút toán ${idx + 1}`}
                      onOpen={(anchor) =>
                        entryContextMenu.openAtElement(anchor, entry)
                      }
                    />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--muted)]">
                    <span className="tabular-nums">
                      Tồn sau:{" "}
                      <strong className="font-semibold text-[var(--fg)]">
                        {formatInt(entry.onHandAfter)}
                      </strong>
                    </span>
                    {perms.canViewMovements && (
                      <Link
                        href={`/inventory/${entry.variantId}/movements`}
                        className={buttonClassName({ variant: "outline", size: "sm" })}
                      >
                        Sổ kho
                      </Link>
                    )}
                  </div>
                  <CopyableText
                    variant="inline-hover"
                    value={entry.reason}
                    label="lý do"
                    textClassName="text-xs text-[var(--fg-2)]"
                  />
                </div>
              );
            })}
          </div>
        </SectionCard>
      )}

      <VariantPicker
        open={pickerOpen}
        mode="single"
        canWrite={perms.canWrite}
        title="Chọn biến thể cần điều chỉnh"
        onClose={() => setPickerOpen(false)}
        onSelect={(items) => {
          if (items[0]) {
            window.history.replaceState(null, "", adjustmentQrPath);
            setQr(undefined);
            setNextGoods(undefined);
            setManualVariant(items[0]);
            setFieldErrors((prev) => ({ ...prev, variantId: undefined }));
          }
        }}
      />

      <RowContextMenu
        open={Boolean(entryContextMenu.state && activeEntryMenu)}
        position={entryContextMenu.state?.position ?? null}
        title={activeEntryMenu?.title}
        items={activeEntryMenu?.items ?? []}
        onClose={entryContextMenu.close}
      />
    </div>
  );
}
