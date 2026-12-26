"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import {
  Ban,
  BookOpen,
  CheckCircle2,
  FileX2,
  Loader2,
  PackagePlus,
  ExternalLink,
  PencilLine,
  Plus,
  Trash2
} from "lucide-react";
import { isConcurrencyConflict } from "../../lib/api";
import { useRefusal } from "../../lib/use-refusal";
import { cn } from "../../lib/cn";
import { cnyToVnd, cnyToVndAtValidRate, decimalText, formatCny, formatRate, parseHundredths, rateWarning, type ReceiptCurrency } from "../../lib/cny";
import {
  InventoryApi,
  inventoryAlertsKey,
  inventoryLatestRateKey,
  inventoryReceiptKey,
  inventoryReceiptsKey,
  inventoryStockKey,
  lineVariantNames,
  toVariantLabel,
  type ReceiptView,
  type VariantLookupItem,
  type VariantNames
} from "../../lib/inventory-api";
import {
  addReceiptGoods,
  receiptQuantity,
  buildCreateReceiptPayload,
  buildEditReceiptPayload,
  documentLineLimit,
  extractLineErrors,
  formatCostVnd,
  formatInt,
  formatVnDateTime,
  isInvalidStatusTransition,
  isUuid,
  parseCostVnd,
  receiptStatusLabels,
  resolvePostIdempotencyKey,
  shortVariantId,
  toVnDateTimeLocal,
  writeUnsettled,
  type InventoryPermissions,
  type PostIdempotencyState,
  type ReceiptFormDraft,
  type ReceiptValidationErrors
} from "../../lib/inventory-forms";
import { useProductNavigationGuard } from "../products/product-navigation";
import { useAdmin } from "../providers";
import {
  Alert,
  Button,
  ConfirmDialog,
  CopyableText,
  DateTimePicker,
  EmptyState,
  FormErrorBanner,
  FormField,
  PanelLoading,
  Input,
  PageHeader,
  RECEIPT_STATUS_BADGE,
  RowContextMenu,
  RowContextMenuButton,
  SectionCard,
  SectionCardBody,
  SectionCardHeader,
  Select,
  StatusBadge,
  Textarea,
  buttonClassName,
  useRowContextMenu,
  useToast,
  type RowContextMenuItem
} from "../ui/index";
import { GoodsEntry, type GoodsListTarget } from "./goods-entry";
import { CostCorrectionDialog, type CostCorrectionTarget } from "./cost-correction-dialog";
import { yuanPrice } from "./purchase-history-dialog";
import { VariantIdentity, VariantPicker, useVariantNames } from "./variant-picker";

const CURRENCY_OPTIONS = [
  { value: "CNY", label: "Tệ (CNY)" },
  { value: "VND", label: "Việt Nam đồng (VND)" }
];

function savedCurrency(doc: ReceiptView | undefined): ReceiptCurrency {
  return doc?.document.currency === "CNY" ? "CNY" : "VND";
}

function costVnd(text: string): number | null {
  try {
    return parseCostVnd(text);
  } catch {
    return null;
  }
}

function receiptToDraft(doc: ReceiptView, canReadCosts: boolean): ReceiptFormDraft {
  const cost = (line: ReceiptView["lines"][number]) =>
    canReadCosts && line.unitCostVnd !== null && line.unitCostVnd !== undefined ? String(line.unitCostVnd) : "";
  return {
    supplierName: doc.document.supplierName ?? "",
    receivedAt: toVnDateTimeLocal(doc.document.receivedAt),
    note: doc.document.note ?? "",
    currency: savedCurrency(doc),
    exchangeRate: canReadCosts ? decimalText(doc.document.exchangeRate) : "",
    lines: doc.lines.map((line) => ({
      variantId: line.variantId,
      quantity: String(line.quantity),
      unitCostVnd: cost(line),
      convertedVnd: savedCurrency(doc) === "CNY" ? cost(line) : undefined,
      unitCostCny: canReadCosts ? decimalText(line.unitCostCny) : "",
      isExisting: true
    }))
  };
}

function draftsEqual(a: ReceiptFormDraft, b: ReceiptFormDraft): boolean {
  if (
    a.supplierName !== b.supplierName ||
    a.receivedAt !== b.receivedAt ||
    a.note !== b.note ||
    (a.currency ?? "VND") !== (b.currency ?? "VND")
  ) {
    return false;
  }
  // Prices kept from the currency not in use are not part of the receipt.
  const yuan = a.currency === "CNY";
  if (yuan && (a.exchangeRate ?? "") !== (b.exchangeRate ?? "")) return false;
  if (a.lines.length !== b.lines.length) return false;
  return a.lines.every((line, i) => {
    const other = b.lines[i];
    return (
      line.variantId === other.variantId &&
      line.quantity === other.quantity &&
      (yuan ? (line.unitCostCny ?? "") === (other.unitCostCny ?? "") : line.unitCostVnd === other.unitCostVnd) &&
      line.isExisting === other.isExisting
    );
  });
}

export function ReceiptCreate({
  perms,
  initialVariantId
}: {
  perms: InventoryPermissions;
  initialVariantId?: string;
}) {
  const initialDraft: ReceiptFormDraft = {
    supplierName: "",
    receivedAt: "",
    note: "",
    lines:
      initialVariantId && isUuid(initialVariantId)
        ? [{ variantId: initialVariantId, quantity: "1", unitCostVnd: "", isExisting: false }]
        : []
  };
  return <ReceiptEditorBody mode="create" perms={perms} initialDraft={initialDraft} />;
}

export function ReceiptDetail({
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
    queryKey: inventoryReceiptKey(id),
    queryFn: ({ signal }) => api.getReceipt(id, signal),
    refetchOnWindowFocus: false
  });
  const refusal = useRefusal(query, id);

  if (query.isPending) {
    return <PanelLoading label="Đang tải phiếu nhập…" rows={6} />;
  }

  const missing = refusal?.status === 404;
  // A failed refetch keeps the open form and what was typed in it.
  if (!query.data || refusal) {
    if (missing) {
      return (
        <EmptyState
          icon={<FileX2 size={22} />}
          headingAs="h1"
          title="Không tìm thấy phiếu nhập"
          description="Phiếu nhập không tồn tại hoặc đường dẫn không hợp lệ."
          action={
            <Link
              href="/inventory/receipts"
              className={buttonClassName({ variant: "primary", size: "md" })}
            >
              Về danh sách phiếu nhập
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
    <ReceiptEditorBody
      key={`${query.data.document.id}:${reloadNonce}`}
      mode="detail"
      perms={perms}
      initialDoc={query.data}
      initialDraft={receiptToDraft(query.data, perms.canReadCosts)}
      onReloadLatest={async () => {
        const result = await query.refetch();
        if (result.error) throw result.error;
        if (result.data) setReloadNonce((n) => n + 1);
      }}
    />
  );
}

function ReceiptEditorBody({
  mode,
  perms,
  initialDoc,
  initialDraft,
  onReloadLatest
}: {
  mode: "create" | "detail";
  perms: InventoryPermissions;
  initialDoc?: ReceiptView;
  initialDraft: ReceiptFormDraft;
  onReloadLatest?: () => Promise<void>;
}) {
  const { api: admin, queries } = useAdmin();
  const api = useMemo(() => new InventoryApi(admin), [admin]);
  const router = useRouter();
  const toast = useToast();

  const [doc, setDoc] = useState<ReceiptView | undefined>(initialDoc);
  // Posting answers without the time; the refetch that follows it brings the time in.
  const postedAt = doc?.document.postedAt ?? initialDoc?.document.postedAt;
  const [baseline, setBaseline] = useState<ReceiptFormDraft>(initialDraft);
  const [draft, setDraft] = useState<ReceiptFormDraft>(initialDraft);
  /** Codes scanned that the receipt does not hold yet: being looked up, waiting for the network, or for a choice. */
  const [hangingCodes, setHangingCodes] = useState(0);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [postConfirmOpen, setPostConfirmOpen] = useState(false);
  const [costTarget, setCostTarget] = useState<CostCorrectionTarget | null>(null);
  const [cancelConfirmOpen, setCancelConfirmOpen] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<ReceiptValidationErrors>({ lineFields: {} });
  const [apiError, setApiError] = useState<unknown>();
  const [staleConflict, setStaleConflict] = useState(false);
  const [pendingAction, setPendingAction] = useState<
    "save" | "post" | "cancel" | "reload" | null
  >(null);
  // The answer to "create" was lost: the draft may exist, and sending again could make a second one.
  const [createUnanswered, setCreateUnanswered] = useState(false);
  const lineContextMenu = useRowContextMenu<string>();
  const busy = useRef(false);
  const postIdemRef = useRef<PostIdempotencyState | null>(null);

  const isDraft = mode === "create" || doc?.document.status === "draft";
  const dirty = isDraft && !draftsEqual(draft, baseline);
  const lineErrors = useMemo(() => extractLineErrors(apiError), [apiError]);
  const statusChanged = isInvalidStatusTransition(apiError);

  // The posted lines carry the ledger entry and any later cost correction; they come with the refetch after posting.
  const postedLines = useMemo(
    () =>
      new Map(
        (initialDoc?.document.status === "posted" ? initialDoc.lines : []).map((line) => [
          line.variantId.toLowerCase(),
          line
        ])
      ),
    [initialDoc]
  );

  const variantIds = useMemo(() => draft.lines.map((l) => l.variantId), [draft.lines]);
  const lineLimit = documentLineLimit(draft.lines.length, "receipt");
  // Saved lines bring their names, chosen goods keep theirs; only `?variant=` starts with a bare id.
  const [picked, setPicked] = useState<Record<string, VariantNames>>({});
  const prefilledId = mode === "create" ? (initialDraft.lines[0]?.variantId ?? "") : "";
  const prefilled = useVariantNames(prefilledId, perms.canRead);
  const labels = useMemo<Record<string, VariantNames>>(
    () => ({
      ...(prefilled ? { [prefilledId.toLowerCase()]: prefilled } : {}),
      ...picked,
      ...lineVariantNames(doc?.lines ?? [])
    }),
    [prefilled, prefilledId, picked, doc]
  );

  const yuan = draft.currency === "CNY";
  const rateText = draft.exchangeRate ?? "";
  // Someone who may not read costs may leave a saved price blank only while the currency stays the same.
  const keepsHidden = mode === "detail" && !perms.canReadCosts && yuan === (savedCurrency(doc) === "CNY");
  const receiptId = doc?.document.id;
  const latestRate = useQuery({
    queryKey: [...inventoryLatestRateKey, receiptId ?? "new"],
    queryFn: ({ signal }) => api.latestExchangeRate(receiptId, signal),
    enabled: isDraft && perms.canReadCosts && perms.canUseReceipts,
    refetchOnWindowFocus: false
  });
  const suggestedRate = latestRate.data?.exchangeRate == null ? null : Number(latestRate.data.exchangeRate);
  const rateNote = yuan ? rateWarning(rateText, suggestedRate) : null;

  // A shop that bought in yuan last time starts the next receipt in yuan at that rate, unless a price was typed first.
  const suggested = useRef(false);
  useEffect(() => {
    if (mode !== "create" || suggestedRate === null || suggested.current) return;
    suggested.current = true;
    const start = (prev: ReceiptFormDraft): ReceiptFormDraft =>
      prev.currency || prev.lines.some((line) => line.unitCostVnd.trim())
        ? prev
        : { ...prev, currency: "CNY", exchangeRate: decimalText(suggestedRate) };
    setBaseline(start);
    setDraft(start);
  }, [mode, suggestedRate]);

  function changeCurrency(currency: ReceiptCurrency) {
    setFieldErrors({ lineFields: {} });
    setDraft((prev) => ({
      ...prev,
      currency,
      // Both sets of prices stay as typed, so changing back loses nothing.
      exchangeRate: currency === "CNY" ? prev.exchangeRate || decimalText(suggestedRate) : prev.exchangeRate,
      lines: currency === "CNY" ? prev.lines : prev.lines.map((line) => {
        if (line.unitCostVnd !== "" && line.unitCostVnd !== line.convertedVnd) return line;
        const converted = cnyToVndAtValidRate(line.unitCostCny ?? "", prev.exchangeRate ?? "");
        return converted === null
          ? { ...line, unitCostVnd: "", convertedVnd: undefined }
          : { ...line, unitCostVnd: String(converted), convertedVnd: String(converted) };
      })
    }));
  }

  /** Đồng cost of one piece as the server will work it out; null while a number is missing. */
  function lineCostVnd(line: ReceiptFormDraft["lines"][number]): number | null {
    // A saved document already carries the server's figure.
    if (yuan && isDraft) return cnyToVnd(line.unitCostCny ?? "", rateText);
    return costVnd(line.unitCostVnd);
  }

  const hangingNotice = isDraft && hangingCodes > 0 ? `Còn ${formatInt(hangingCodes)} mã vừa quét chưa vào phiếu.` : undefined;
  useProductNavigationGuard(dirty || Boolean(hangingNotice), pendingAction !== null, hangingNotice);

  const currency: ReceiptCurrency = yuan ? "CNY" : "VND";
  const lineOf = (variantId: string) => draft.lines.find((line) => line.variantId.toLowerCase() === variantId.toLowerCase());

  function addGoods(goods: readonly { item: VariantLookupItem; quantity: number; price?: string }[]) {
    setPicked((prev) => ({
      ...prev,
      ...Object.fromEntries(goods.map(({ item }) => [item.variantId.toLowerCase(), toVariantLabel(item)]))
    }));
    const added = goods.map(({ item, quantity, price }) => ({ variantId: item.variantId, isUniquePiece: item.isUniquePiece, quantity, price }));
    setDraft((prev) => ({ ...prev, lines: addReceiptGoods(prev.lines, added, { currency, canReadCosts: perms.canReadCosts }).lines }));
    return addReceiptGoods(draft.lines, added, { currency, canReadCosts: perms.canReadCosts });
  }

  function describeGoods(item: VariantLookupItem) {
    const line = lineOf(item.variantId);
    if (!line) return lineLimit.full ? { text: "Phiếu đã đủ dòng nên chưa thêm món này.", warn: true } : { text: "Món này không còn trong phiếu.", warn: true };
    if (!item.isUniquePiece && receiptQuantity(line.quantity) === null) return { text: `Chưa cộng thêm: số lượng trong phiếu đang ghi "${line.quantity}", không đọc được. Sửa lại số rồi quét lại.`, warn: true };
    return { text: item.isUniquePiece ? "Hàng độc bản: có trong phiếu, số lượng 1." : `Có trong phiếu, số lượng ${line.quantity}.` };
  }

  const goodsList: GoodsListTarget = {
    title: "Thêm nhiều món vào phiếu nhập",
    columns: { quantity: { label: "Số lượng", min: 1 }, price: { label: yuan ? "Giá nhập (tệ)" : "Đơn giá vốn (VND)", currency } },
    submitLabel: (count) => `Thêm ${formatInt(count)} món`,
    note: (item) => {
      const line = lineOf(item.variantId);
      return line ? item.isUniquePiece ? "Hàng độc bản, đã có trong phiếu." : `Đã có ${line.quantity || "0"} trong phiếu, sẽ cộng thêm.` : undefined;
    },
    refuse: (goods) => {
      const added = goods.filter(({ item }) => !lineOf(item.variantId)).length;
      return added > lineLimit.remaining
        ? `Phiếu chỉ còn thêm được ${lineLimit.remaining} dòng, danh sách có ${added} món mới. Bỏ bớt hoặc để sang phiếu khác.`
        : undefined;
    },
    onAdd: (goods) => {
      const { keptPrices: kept, unread } = addGoods(goods);
      const saved = goods.map(({ item }) => item.variantId).filter((id) => !unread.includes(id));
      if (unread.length) {
        const codes = goods.filter(({ item }) => unread.includes(item.variantId)).map(({ item }) => item.sku).join(", ");
        return { saved, problem: `Chưa cộng thêm ${codes}: số lượng đang ghi trong phiếu không đọc được. Đóng bảng này, sửa số trong phiếu rồi thêm lại.` };
      }
      if (kept) toast.warning(`Đã thêm ${formatInt(goods.length)} món`, `${formatInt(kept)} món đã có giá trong phiếu nên giữ giá cũ.`);
      else toast.success(`Đã thêm ${formatInt(goods.length)} món vào phiếu`);
      return { saved };
    }
  };

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy.current || staleConflict || createUnanswered || hangingNotice) return;
    setApiError(undefined);

    if (mode === "create") {
      const built = buildCreateReceiptPayload(draft);
      if (built.errors || !built.payload) {
        setFieldErrors(built.errors ?? { lineFields: {} });
        return;
      }
      setFieldErrors({ lineFields: {} });
      busy.current = true;
      setPendingAction("save");
      try {
        const created = await api.createReceipt(built.payload);
        queries.setQueryData(inventoryReceiptKey(created.document.id), created);
        void queries.invalidateQueries({ queryKey: [...inventoryReceiptsKey, "list"] });
        void queries.invalidateQueries({ queryKey: [...inventoryReceiptsKey, "summary"] });
        void queries.invalidateQueries({ queryKey: inventoryLatestRateKey });
        toast.success("Đã tạo phiếu nhập nháp", created.document.code);
        router.replace(`/inventory/receipts/${created.document.id}`);
      } catch (error) {
        setApiError(error);
        const unsettled = writeUnsettled(error, false);
        setCreateUnanswered(unsettled);
        toast.error(
          unsettled ? "Chưa rõ phiếu đã được tạo hay chưa" : "Thao tác phiếu nhập thất bại",
          "Kiểm tra thông báo chi tiết trên màn hình."
        );
      } finally {
        busy.current = false;
        setPendingAction(null);
      }
      return;
    }

    if (!doc) return;
    const built = buildEditReceiptPayload(doc.document.rowVersion, draft, perms.canReadCosts, savedCurrency(doc));
    if (built.errors || !built.payload) {
      setFieldErrors(built.errors ?? { lineFields: {} });
      return;
    }
    setFieldErrors({ lineFields: {} });
    busy.current = true;
    setPendingAction("save");
    try {
      const updated = await api.editReceipt(doc.document.id, built.payload);
      const nextDraft = receiptToDraft(updated, perms.canReadCosts);
      setDoc(updated);
      setBaseline(nextDraft);
      setDraft(nextDraft);
      queries.setQueryData(inventoryReceiptKey(updated.document.id), updated);
      void queries.invalidateQueries({ queryKey: [...inventoryReceiptsKey, "list"] });
      void queries.invalidateQueries({ queryKey: [...inventoryReceiptsKey, "summary"] });
      toast.success("Đã lưu bản nháp phiếu nhập", updated.document.code);
    } catch (error) {
      setApiError(error);
      if (isConcurrencyConflict(error)) setStaleConflict(true);
      toast.error(
        isConcurrencyConflict(error)
          ? "Xung đột phiên bản phiếu nhập"
          : "Thao tác phiếu nhập thất bại",
        "Kiểm tra thông báo chi tiết trên màn hình."
      );
    } finally {
      busy.current = false;
      setPendingAction(null);
    }
  }

  async function handlePost() {
    if (busy.current || staleConflict || !doc) return;
    // The server posts the saved draft, so nothing may have been added since.
    if (dirty || hangingNotice) {
      setPostConfirmOpen(false);
      return;
    }
    setApiError(undefined);
    const idem = resolvePostIdempotencyKey(
      postIdemRef.current,
      doc.document.id,
      doc.document.rowVersion
    );
    postIdemRef.current = idem;
    busy.current = true;
    setPendingAction("post");
    try {
      const posted = await api.postReceipt(
        doc.document.id,
        doc.document.rowVersion,
        idem.key
      );
      const nextDoc: ReceiptView = {
        ...doc,
        document: {
          ...doc.document,
          status: posted.status,
          rowVersion: posted.rowVersion
        }
      };
      const nextDraft = receiptToDraft(nextDoc, perms.canReadCosts);
      setDoc(nextDoc);
      // The page now reads prices from here, so drop figures typed in the currency that was not used.
      setBaseline(nextDraft);
      setDraft(nextDraft);
      queries.setQueryData(inventoryReceiptKey(doc.document.id), nextDoc);
      void queries.invalidateQueries({ queryKey: inventoryReceiptsKey });
      void queries.invalidateQueries({ queryKey: inventoryStockKey });
      void queries.invalidateQueries({ queryKey: inventoryAlertsKey });
      toast.success(
        `Đã chốt phiếu nhập ${doc.document.code}`,
        "Tồn kho và sổ kho đã được cập nhật."
      );
    } catch (error) {
      setApiError(error);
      if (isConcurrencyConflict(error)) setStaleConflict(true);
      toast.error(
        isConcurrencyConflict(error)
          ? "Xung đột phiên bản phiếu nhập"
          : "Thao tác phiếu nhập thất bại",
        "Kiểm tra thông báo chi tiết trên màn hình."
      );
    } finally {
      setPostConfirmOpen(false);
      busy.current = false;
      setPendingAction(null);
    }
  }

  async function handleCancel() {
    if (busy.current || staleConflict || !doc) return;
    setApiError(undefined);
    busy.current = true;
    setPendingAction("cancel");
    try {
      const cancelled = await api.cancelReceipt(doc.document.id, doc.document.rowVersion);
      const nextDraft = receiptToDraft(cancelled, perms.canReadCosts);
      setDoc(cancelled);
      setBaseline(nextDraft);
      setDraft(nextDraft);
      queries.setQueryData(inventoryReceiptKey(cancelled.document.id), cancelled);
      void queries.invalidateQueries({ queryKey: [...inventoryReceiptsKey, "list"] });
      void queries.invalidateQueries({ queryKey: [...inventoryReceiptsKey, "summary"] });
      toast.info(`Đã hủy phiếu nhập nháp ${cancelled.document.code}`);
    } catch (error) {
      setApiError(error);
      if (isConcurrencyConflict(error)) setStaleConflict(true);
      toast.error(
        isConcurrencyConflict(error)
          ? "Xung đột phiên bản phiếu nhập"
          : "Thao tác phiếu nhập thất bại",
        "Kiểm tra thông báo chi tiết trên màn hình."
      );
    } finally {
      setCancelConfirmOpen(false);
      busy.current = false;
      setPendingAction(null);
    }
  }

  async function handleReload() {
    if (!onReloadLatest || busy.current) return;
    busy.current = true;
    setPendingAction("reload");
    try {
      await onReloadLatest();
      toast.info("Đã tải phiên bản phiếu nhập mới nhất");
    } catch (error) {
      setApiError(error);
      toast.error(
        "Thao tác phiếu nhập thất bại",
        "Kiểm tra thông báo chi tiết trên màn hình."
      );
    } finally {
      busy.current = false;
      setPendingAction(null);
    }
  }

  const totalQuantity = draft.lines.reduce((sum, line) => {
    const qty = Number(line.quantity);
    return Number.isFinite(qty) && qty > 0 ? sum + qty : sum;
  }, 0);

  const totalReceiptVnd = perms.canReadCosts
    ? draft.lines.reduce((sum, line) => {
        const qty = Number(line.quantity);
        const cost = lineCostVnd(line);
        return !Number.isFinite(qty) || cost === null ? sum : sum + qty * cost;
      }, 0)
    : null;
  const totalReceiptCny = perms.canReadCosts && yuan
    ? draft.lines.reduce((sum, line) => {
        const qty = Number(line.quantity);
        const price = parseHundredths(line.unitCostCny ?? "");
        return !Number.isFinite(qty) || price === null ? sum : sum + qty * price;
      }, 0) / 100
    : null;
  const correctedTotalVnd =
    totalReceiptVnd !== null &&
    [...postedLines.values()].some((line) => line.correctedUnitCostVnd != null)
      ? [...postedLines.values()].reduce(
          (sum, line) =>
            sum + Number(line.quantity) * Number(line.correctedUnitCostVnd ?? line.unitCostVnd ?? 0),
          0
        )
      : null;

  const docStatusMeta = doc
    ? (RECEIPT_STATUS_BADGE[doc.document.status] ?? {
        label: receiptStatusLabels[doc.document.status] ?? doc.document.status,
        tone: "neu" as const
      })
    : undefined;

  const activeLineMenu = useMemo(() => {
    const variantId = lineContextMenu.state?.payload;
    if (!variantId) return null;
    const label = labels[variantId.toLowerCase()];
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
        hint: shortVariantId(variantId),
        copyValue: variantId,
        copyLabel: "mã biến thể"
      },
      ...(doc?.document.code
        ? [
            {
              id: "copy-receipt-code",
              label: "Sao chép mã phiếu nhập",
              hint: doc.document.code,
              copyValue: doc.document.code,
              copyLabel: "mã phiếu nhập"
            }
          ]
        : []),
      ...(perms.canViewMovements
        ? [
            {
              id: "open-movements",
              label: "Xem sổ kho",
              href: `/inventory/${variantId}/movements`,
              icon: <BookOpen size={14} aria-hidden="true" className="opacity-70" />,
              dividerBefore: true
            }
          ]
        : [])
    ];
    return { title: label?.sku ?? shortVariantId(variantId), items };
  }, [doc, labels, lineContextMenu.state, perms.canViewMovements]);

  return (
    <section
      className="min-w-0 space-y-5"
      aria-label={mode === "create" ? "Tạo phiếu nhập kho" : `Phiếu nhập ${doc?.document.code ?? ""}`}
    >
      <PageHeader
        backHref="/inventory/receipts"
        backLabel="Danh sách phiếu nhập"
        title={
          mode === "create"
            ? "Tạo phiếu nhập kho"
            : `Phiếu nhập ${doc?.document.code ?? ""}`
        }
        badge={
          docStatusMeta ? (
            <div className="flex flex-wrap items-center gap-2">
              {doc?.document.code && (
                <CopyableText
                  variant="code-badge"
                  size="sm"
                  value={doc.document.code}
                  label="mã phiếu nhập"
                />
              )}
              <StatusBadge label={docStatusMeta.label} tone={docStatusMeta.tone} />
            </div>
          ) : undefined
        }
        meta={
          doc ? (
            <>
              <span className="tabular-nums">
                Tạo lúc {formatVnDateTime(doc.document.createdAt)}
              </span>
              {postedAt && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">
                    Chốt lúc {formatVnDateTime(postedAt)}
                  </span>
                </>
              )}
            </>
          ) : undefined
        }
      />

      <FormErrorBanner error={apiError} />

      {createUnanswered && (
        <Alert
          tone="warn"
          role="status"
          title="Chưa rõ máy chủ đã tạo phiếu này hay chưa"
        >
          <p>Mở danh sách phiếu ở thẻ mới và xem đã có phiếu nháp này chưa. Có rồi thì dùng phiếu đó, đừng tạo thêm. Nội dung đang gõ vẫn còn ở đây.</p>
          {/* Two buttons side by side are wider than a phone as the alert's action, so they wrap here. */}
          <div className="flex flex-wrap gap-2 pt-1.5">
            <a
              href="/inventory/receipts"
              target="_blank"
              rel="noopener"
              className={buttonClassName({ variant: "outline", size: "sm" })}
            >
              <ExternalLink size={13} aria-hidden="true" />
              <span>Mở danh sách phiếu</span>
            </a>
            <Button variant="outline" size="sm" onClick={() => {
              setCreateUnanswered(false);
              setApiError(undefined);
            }}>
              Chưa có phiếu, cho tạo lại
            </Button>
          </div>
        </Alert>
      )}

      {(staleConflict || statusChanged) && onReloadLatest && (
        <Alert
          tone="warn"
          role="status"
          title={
            staleConflict
              ? "Xung đột phiên bản phiếu nhập"
              : "Trạng thái phiếu nhập đã thay đổi"
          }
          description={
            staleConflict
              ? "Phiếu nhập đã được cập nhật ở phiên khác. Dữ liệu bạn đang sửa vẫn được giữ nguyên trên màn hình."
              : "Trạng thái phiếu nhập đã thay đổi. Hãy tải lại phiên bản mới nhất."
          }
          action={
            <Button
              variant="outline"
              size="sm"
              disabled={pendingAction !== null}
              onClick={() => void handleReload()}
            >
              {pendingAction === "reload" && (
                <Loader2 size={13} aria-hidden="true" className="animate-spin" />
              )}
              <span>
                {pendingAction === "reload"
                  ? "Đang tải…"
                  : "Bỏ thay đổi và tải phiên bản mới"}
              </span>
            </Button>
          }
        />
      )}

      <form
        onSubmit={handleSave}
        noValidate
        className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_340px]"
      >
        <div className="min-w-0 space-y-5">
          <SectionCard>
            <SectionCardHeader>
              <div>
                <h2 className="text-[15px] font-semibold text-[var(--fg)]">
                  Thông tin phiếu nhập
                </h2>
                <p className="text-[12.5px] text-[var(--muted)]">
                  Nhà cung cấp, thời điểm nhận hàng theo giờ Việt Nam và ghi chú lô nhập.
                </p>
              </div>
            </SectionCardHeader>

            <SectionCardBody>
              <fieldset
                disabled={!isDraft || pendingAction !== null}
                className="min-w-0 space-y-4"
              >
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <FormField
                    id="receipt-supplier"
                    label="Nhà cung cấp"
                    error={fieldErrors.supplierName}
                  >
                    <Input
                      id="receipt-supplier"
                      type="text"
                      maxLength={200}
                      value={draft.supplierName}
                      invalid={Boolean(fieldErrors.supplierName)}
                      onChange={(event) =>
                        setDraft((prev) => ({
                          ...prev,
                          supplierName: event.target.value
                        }))
                      }
                      placeholder="Tên nhà cung cấp hoặc xưởng gốm…"
                    />
                  </FormField>

                  <FormField
                    id="receipt-received-at"
                    label="Ngày giờ nhận hàng (giờ VN)"
                    error={fieldErrors.receivedAt}
                  >
                    <DateTimePicker
                      id="receipt-received-at"
                      clearable
                      disabled={!isDraft || pendingAction !== null}
                      value={draft.receivedAt}
                      invalid={Boolean(fieldErrors.receivedAt)}
                      ariaDescribedBy={
                        fieldErrors.receivedAt ? "receipt-received-at-error" : undefined
                      }
                      onValueChange={(next) =>
                        setDraft((prev) => ({
                          ...prev,
                          receivedAt: next
                        }))
                      }
                    />
                  </FormField>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <FormField id="receipt-currency" label="Giá nhập tính bằng">
                    <Select
                      id="receipt-currency"
                      ariaLabel="Giá nhập tính bằng"
                      searchable={false}
                      disabled={!isDraft || pendingAction !== null}
                      value={yuan ? "CNY" : "VND"}
                      onValueChange={(next) => changeCurrency(next === "CNY" ? "CNY" : "VND")}
                      options={CURRENCY_OPTIONS}
                    />
                  </FormField>

                  {yuan && (isDraft || perms.canReadCosts) && (
                    <div className="min-w-0">
                      <FormField
                        id="receipt-rate"
                        label="Tỷ giá (đồng cho 1 tệ)"
                        required={!keepsHidden}
                        error={fieldErrors.exchangeRate}
                      >
                        <Input
                          id="receipt-rate"
                          type="text"
                          inputMode="decimal"
                          autoComplete="off"
                          value={rateText}
                          placeholder={keepsHidden ? "Để trống để giữ tỷ giá cũ" : "Ví dụ: 3650,5"}
                          invalid={Boolean(fieldErrors.exchangeRate)}
                          onChange={(event) =>
                            setDraft((prev) => ({ ...prev, exchangeRate: event.target.value }))
                          }
                        />
                      </FormField>
                      {isDraft && rateNote ? (
                        <p role="status" className="mt-1.5 text-[12.5px] text-[var(--warn-fg)]">{rateNote}</p>
                      ) : isDraft && suggestedRate !== null ? (
                        <p className="mt-1.5 text-[12.5px] text-[var(--muted)]">
                          Lần trước: {formatRate(suggestedRate)} (phiếu {latestRate.data?.receiptCode}). Đổi tỷ giá thì mọi dòng tự tính lại.
                        </p>
                      ) : null}
                    </div>
                  )}
                </div>

                <FormField id="receipt-note" label="Ghi chú" error={fieldErrors.note}>
                  <Textarea
                    id="receipt-note"
                    rows={3}
                    maxLength={2000}
                    value={draft.note}
                    invalid={Boolean(fieldErrors.note)}
                    onChange={(event) =>
                      setDraft((prev) => ({ ...prev, note: event.target.value }))
                    }
                    placeholder="Ghi chú tình trạng kiện hàng, chứng từ kèm theo…"
                  />
                </FormField>
              </fieldset>
            </SectionCardBody>
          </SectionCard>

          <SectionCard>
            <SectionCardHeader>
              <div>
                <h2 className="text-[15px] font-semibold text-[var(--fg)]">
                  Danh sách dòng nhập ({draft.lines.length})
                </h2>
                {isDraft && (
                  <p className="text-[12.5px] tabular-nums text-[var(--muted)]">{lineLimit.usage}</p>
                )}
              </div>

              {isDraft && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={staleConflict || pendingAction !== null || lineLimit.full}
                  onClick={() => setPickerOpen(true)}
                >
                  <Plus size={14} aria-hidden="true" />
                  <span>Thêm biến thể</span>
                </Button>
              )}
            </SectionCardHeader>

            <SectionCardBody className="space-y-3">
              {isDraft && (
                <GoodsEntry
                  disabled={staleConflict || pendingAction !== null}
                  onAdd={(items) => { addGoods(items.map((item) => ({ item, quantity: 1 }))); }}
                  describe={describeGoods}
                  onPending={setHangingCodes}
                  paused={postConfirmOpen || cancelConfirmOpen ? "Trả lời hộp xác nhận, camera sẽ quét tiếp." : undefined}
                  list={goodsList}
                />
              )}
              {isDraft && lineLimit.warning && (
                <Alert tone="warn" role="status">
                  {lineLimit.warning}
                </Alert>
              )}
              {fieldErrors.lines && (
                <Alert tone="bad" role="alert">
                  {fieldErrors.lines}
                </Alert>
              )}

              <div className="min-w-0 space-y-3">
                {draft.lines.length === 0 ? (
                  <div className="flex flex-col items-center justify-center rounded-[var(--radius)] border border-dashed border-[var(--border)] bg-[var(--canvas)]/60 px-5 py-9 text-center">
                    <div
                      aria-hidden="true"
                      className="mb-2.5 inline-flex h-10 w-10 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--muted)]"
                    >
                      <PackagePlus size={19} />
                    </div>
                    <p className="text-[13.5px] font-medium text-[var(--fg)]">
                      Chưa có dòng biến thể nào
                    </p>
                    <p className="mt-1 max-w-sm text-[12.5px] text-[var(--muted)]">
                      Quét tem, gõ tên hoặc dán danh sách ở trên, rồi điền số lượng và giá nhập.
                    </p>
                    {isDraft && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={staleConflict || pendingAction !== null}
                        onClick={() => setPickerOpen(true)}
                        className="mt-3.5"
                      >
                        <Plus size={14} aria-hidden="true" />
                        <span>Chọn biến thể nhập kho</span>
                      </Button>
                    )}
                  </div>
                ) : (
                  <ul className="m-0 list-none space-y-3 p-0">
                    {draft.lines.map((line, lineIndex) => {
                      const key = line.variantId.toLowerCase();
                      const label = labels[key];
                      const postedLine = postedLines.get(key);
                      const serverLineErr = lineErrors[key];
                      const localLineErr = fieldErrors.lineFields[line.variantId];
                      const showCostInput =
                        mode === "create" ||
                        perms.canReadCosts ||
                        !line.isExisting ||
                        isDraft;
                      const costRequired = !line.isExisting || !keepsHidden;
                      const lineQty = Number(line.quantity);
                      const lineCost = lineCostVnd(line);
                      const subtotal =
                        perms.canReadCosts && lineCost !== null && Number.isFinite(lineQty)
                          ? lineQty * lineCost
                          : null;
                      const linePrice = parseHundredths(line.unitCostCny ?? "");
                      const costField = yuan ? "unitCostCny" as const : "unitCostVnd" as const;
                      const costUnit = yuan ? "tệ" : "VND";

                      return (
                        <li
                          key={line.variantId}
                          onContextMenu={(event) =>
                            lineContextMenu.handleContextMenu(event, line.variantId)
                          }
                          className={cn(
                            "group/row rounded-[var(--radius)] border bg-[var(--bg)] p-3.5 transition-colors",
                            serverLineErr || localLineErr
                              ? "border-[var(--bad)] bg-[var(--bad-bg)]/20"
                              : "border-[var(--border)]"
                          )}
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="flex min-w-0 flex-1 items-start gap-2.5">
                              <span
                                data-row-number={lineIndex + 1}
                                className="mt-0.5 inline-flex min-w-7 shrink-0 items-center justify-center rounded-[5px] border border-[var(--border-soft)] bg-[var(--canvas)] px-1.5 py-0.5 font-mono text-[11px] font-medium leading-4 tabular-nums text-[var(--muted)]"
                              >
                                #{lineIndex + 1}
                              </span>
                              <VariantIdentity variantId={line.variantId} label={label} />
                            </div>
                            <div className="flex shrink-0 items-center gap-1">
                              <RowContextMenuButton
                                ariaLabel={`Tùy chọn sao chép dòng ${lineIndex + 1}`}
                                onOpen={(anchor) =>
                                  lineContextMenu.openAtElement(anchor, line.variantId)
                                }
                              />
                              {isDraft && (
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  aria-label={`Xóa dòng ${label?.sku ?? line.variantId}`}
                                  disabled={staleConflict || pendingAction !== null}
                                  onClick={() =>
                                    setDraft((prev) => ({
                                      ...prev,
                                      lines: prev.lines.filter(
                                        (item) => item.variantId !== line.variantId
                                      )
                                    }))
                                  }
                                >
                                  <Trash2
                                    size={14}
                                    aria-hidden="true"
                                    className="text-[var(--bad-fg)]"
                                  />
                                  <span className="text-[var(--bad-fg)]">Xóa dòng</span>
                                </Button>
                              )}
                            </div>
                          </div>

                          {isDraft ? (
                            <fieldset
                              disabled={pendingAction !== null}
                              className="m-0 border-0 p-0"
                            >
                              <div
                                className={cn(
                                  "mt-3 grid grid-cols-1 gap-3",
                                  showCostInput && perms.canReadCosts
                                    ? "sm:grid-cols-3"
                                    : showCostInput
                                      ? "sm:grid-cols-2"
                                      : "sm:grid-cols-1"
                                )}
                              >
                                <FormField
                                  id={`qty-${line.variantId}`}
                                  label="Số lượng"
                                  required
                                  error={localLineErr?.quantity}
                                >
                                  <Input
                                    id={`qty-${line.variantId}`}
                                    type="text"
                                    inputMode="numeric"
                                    value={line.quantity}
                                    invalid={Boolean(localLineErr?.quantity)}
                                    onChange={(event) => {
                                      const value = event.target.value;
                                      setDraft((prev) => ({
                                        ...prev,
                                        lines: prev.lines.map((item) =>
                                          item.variantId === line.variantId
                                            ? { ...item, quantity: value }
                                            : item
                                        )
                                      }));
                                    }}
                                  />
                                </FormField>

                                {showCostInput && (
                                  <FormField
                                    id={`cost-${line.variantId}`}
                                    label={
                                      costRequired
                                        ? yuan ? "Giá nhập (tệ)" : "Đơn giá vốn (VND)"
                                        : `Đơn giá vốn mới (${costUnit}, để trống để giữ giá cũ)`
                                    }
                                    required={costRequired}
                                    error={localLineErr?.[costField]}
                                  >
                                    <Input
                                      id={`cost-${line.variantId}`}
                                      type="text"
                                      inputMode={yuan ? "decimal" : "numeric"}
                                      value={line[costField] ?? ""}
                                      placeholder={
                                        costRequired ? "0" : "Giữ nguyên giá cũ"
                                      }
                                      invalid={Boolean(localLineErr?.[costField])}
                                      onChange={(event) => {
                                        const value = event.target.value;
                                        setDraft((prev) => ({
                                          ...prev,
                                          lines: prev.lines.map((item) =>
                                            item.variantId === line.variantId
                                              ? { ...item, [costField]: value }
                                              : item
                                          )
                                        }));
                                      }}
                                    />
                                  </FormField>
                                )}

                                {perms.canReadCosts && (
                                  <div className="flex flex-col justify-between rounded-[var(--radius)] border border-[var(--border-soft)] bg-[var(--canvas)] px-3 py-2">
                                    <span className="text-[12px] font-medium text-[var(--muted)]">
                                      Thành tiền
                                    </span>
                                    <strong className="mt-1 text-[14px] font-semibold tabular-nums text-[var(--fg)]">
                                      {subtotal !== null
                                        ? formatCostVnd(subtotal)
                                        : "Chưa tính"}
                                    </strong>
                                    {yuan && subtotal !== null && linePrice !== null && (
                                      <span className="mt-0.5 text-[12px] tabular-nums text-[var(--muted)]">
                                        {formatCny((lineQty * linePrice) / 100)} · mỗi cái {formatCostVnd(lineCost)}
                                      </span>
                                    )}
                                  </div>
                                )}
                              </div>
                            </fieldset>
                          ) : (
                            <div className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-2 rounded-[var(--radius)] border border-[var(--border-soft)] bg-[var(--canvas)] px-3.5 py-2.5 text-[13px] text-[var(--muted)]">
                              <span className="tabular-nums">
                                Số lượng:{" "}
                                <strong className="font-semibold text-[var(--fg)]">
                                  {formatInt(line.quantity)}
                                </strong>
                              </span>
                              {perms.canReadCosts && (
                                <>
                                  <span className="tabular-nums">
                                    Đơn giá vốn:{" "}
                                    <strong className="font-semibold text-[var(--fg)]">
                                      {formatCostVnd(line.unitCostVnd)}
                                    </strong>
                                    {yuan && linePrice !== null && (
                                      <> ({yuanPrice(linePrice / 100, doc?.document.exchangeRate)})</>
                                    )}
                                  </span>
                                  {postedLine?.correctedUnitCostVnd != null && (
                                    <span className="tabular-nums">
                                      Đã sửa thành:{" "}
                                      <strong className="font-semibold text-[var(--fg)]">
                                        {formatCostVnd(postedLine.correctedUnitCostVnd)}
                                      </strong>
                                    </span>
                                  )}
                                  <span className="tabular-nums">
                                    Thành tiền:{" "}
                                    <strong className="font-semibold text-[var(--fg)]">
                                      {subtotal !== null
                                        ? formatCostVnd(subtotal)
                                        : "Chưa có"}
                                    </strong>
                                  </span>
                                </>
                              )}
                              {perms.canCorrectCosts && postedLine?.movementId && (
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  aria-label={`Sửa giá vốn ${label?.sku ?? shortVariantId(line.variantId)}`}
                                  onClick={() =>
                                    setCostTarget({
                                      movementId: postedLine.movementId!,
                                      variantId: line.variantId,
                                      title: label
                                        ? `${label.sku} · ${label.productName}`
                                        : shortVariantId(line.variantId),
                                      quantity: postedLine.quantity,
                                      unitCostVnd:
                                        postedLine.correctedUnitCostVnd ?? postedLine.unitCostVnd,
                                      exchangeRate: doc?.document.exchangeRate
                                    })
                                  }
                                  className="sm:ml-auto"
                                >
                                  <PencilLine size={14} aria-hidden="true" />
                                  <span>Sửa giá vốn</span>
                                </Button>
                              )}
                            </div>
                          )}

                          {serverLineErr && (
                            <Alert tone="bad" role="alert" className="mt-3">
                              <div className="space-y-0.5">
                                {serverLineErr.messages.map((msg, i) => (
                                  <p key={i}>{msg}</p>
                                ))}
                              </div>
                            </Alert>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </SectionCardBody>
          </SectionCard>
        </div>

        <aside aria-label="Tổng kết và thao tác" className="space-y-4 xl:sticky xl:top-[76px]">
          <SectionCard>
            <SectionCardHeader>
              <h2 className="text-[15px] font-semibold text-[var(--fg)]">
                Tổng kết & Thao tác
              </h2>
            </SectionCardHeader>

            <SectionCardBody className="space-y-4">
              <dl className="space-y-2.5 text-[13px]">
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-[var(--muted)]">Số dòng biến thể</dt>
                  <dd className="font-semibold tabular-nums text-[var(--fg)]">
                    {formatInt(draft.lines.length)}
                  </dd>
                </div>

                <div className="flex items-center justify-between gap-3">
                  <dt className="text-[var(--muted)]">Tổng số lượng nhập</dt>
                  <dd className="font-semibold tabular-nums text-[var(--fg)]">
                    {formatInt(totalQuantity)}
                  </dd>
                </div>

                {totalReceiptCny !== null && (
                  <div className="flex items-center justify-between gap-3">
                    <dt className="text-[var(--muted)]">Tổng số tệ</dt>
                    <dd className="font-semibold tabular-nums text-[var(--fg)]">
                      {formatCny(totalReceiptCny)}
                    </dd>
                  </div>
                )}
                {perms.canReadCosts && (
                  <div className="flex items-center justify-between gap-3 border-t border-[var(--border-soft)] pt-2.5">
                    <dt className="font-medium text-[var(--fg)]">
                      Tổng giá trị phiếu nhập
                    </dt>
                    <dd className="text-[15px] font-bold tabular-nums text-[var(--primary-ink)]">
                      {formatCostVnd(totalReceiptVnd)}
                    </dd>
                  </div>
                )}
                {correctedTotalVnd !== null && (
                  <div className="flex items-center justify-between gap-3">
                    <dt className="text-[var(--muted)]">Sau khi sửa giá vốn</dt>
                    <dd className="font-semibold tabular-nums text-[var(--fg)]">
                      {formatCostVnd(correctedTotalVnd)}
                    </dd>
                  </div>
                )}
              </dl>

              {isDraft && (
                <div className="space-y-2 border-t border-[var(--border-soft)] pt-4">
                  <Button
                    type="submit"
                    variant="primary"
                    size="md"
                    disabled={pendingAction !== null || staleConflict || createUnanswered || Boolean(hangingNotice)}
                    className="w-full"
                  >
                    {pendingAction === "save" && (
                      <Loader2 size={14} aria-hidden="true" className="animate-spin" />
                    )}
                    <span>
                      {pendingAction === "save"
                        ? "Đang lưu…"
                        : mode === "create"
                          ? "Tạo phiếu nhập nháp"
                          : "Lưu bản nháp"}
                    </span>
                  </Button>

                  {hangingNotice && (
                    <p role="status" className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--warn-bg)] px-3 py-2 text-[12px] leading-relaxed text-[var(--warn-fg)]">
                      Chưa lưu{mode === "detail" ? " hoặc chốt" : ""} được. {hangingNotice} Xử lý ở khung quét: thử lại, chọn đúng món hoặc bỏ qua.
                    </p>
                  )}

                  {mode === "detail" && doc && (
                    <>
                      <Button
                        type="button"
                        variant="primary"
                        size="md"
                        disabled={
                          pendingAction !== null ||
                          staleConflict ||
                          dirty ||
                          Boolean(hangingNotice) ||
                          draft.lines.length === 0
                        }
                        onClick={() => setPostConfirmOpen(true)}
                        className="w-full"
                      >
                        <CheckCircle2 size={15} aria-hidden="true" />
                        <span>Chốt phiếu nhập</span>
                      </Button>

                      <Button
                        type="button"
                        variant="danger"
                        size="md"
                        disabled={pendingAction !== null || staleConflict}
                        onClick={() => setCancelConfirmOpen(true)}
                        className="w-full"
                      >
                        <Ban size={15} aria-hidden="true" />
                        <span>Hủy phiếu nháp</span>
                      </Button>

                      {(dirty || draft.lines.length === 0) && (
                        <p className="rounded-[var(--radius)] border border-[var(--border-soft)] bg-[var(--canvas)] px-3 py-2 text-[12px] leading-relaxed text-[var(--muted)]">
                          {dirty
                            ? "Hãy lưu các thay đổi trước khi chốt phiếu nhập."
                            : "Cần ít nhất 1 dòng biến thể để chốt phiếu nhập."}
                        </p>
                      )}
                    </>
                  )}
                </div>
              )}

              <div className="border-t border-[var(--border-soft)] pt-3">
                <Link
                  href="/inventory/receipts"
                  className={buttonClassName({
                    variant: "outline",
                    size: "md",
                    className: "w-full"
                  })}
                >
                  Quay lại danh sách
                </Link>
              </div>
            </SectionCardBody>
          </SectionCard>
        </aside>
      </form>

      {mode === "detail" && doc && (
        <>
          <ConfirmDialog
            open={postConfirmOpen}
            onOpenChange={setPostConfirmOpen}
            title={`Chốt phiếu nhập ${doc.document.code}?`}
            description={
              <>
                Chốt phiếu nhập sẽ cộng tồn kho và ghi sổ kho cho {draft.lines.length} dòng biến thể. Thao tác này không thể hoàn tác.
                {perms.canReadCosts && (
                  <span className="mt-2 block tabular-nums text-[var(--fg)]">
                    {yuan && <>Tỷ giá: <strong>{formatRate(doc.document.exchangeRate)}</strong> đồng cho 1 tệ · Tổng số tệ: <strong>{formatCny(totalReceiptCny)}</strong><br /></>}
                    Tổng giá trị: <strong>{formatCostVnd(totalReceiptVnd)}</strong>
                  </span>
                )}
                {rateNote && <span className="mt-2 block text-[var(--warn-fg)]">Tỷ giá: {rateNote}</span>}
              </>
            }
            confirmLabel="Xác nhận chốt phiếu"
            cancelLabel="Hủy"
            tone="primary"
            busy={pendingAction === "post"}
            onConfirm={() => {
              void handlePost();
            }}
          />

          <ConfirmDialog
            open={cancelConfirmOpen}
            onOpenChange={setCancelConfirmOpen}
            title={`Hủy phiếu nhập nháp ${doc.document.code}?`}
            description="Phiếu nhập nháp sẽ chuyển sang trạng thái Đã hủy và không thể chỉnh sửa hoặc chốt về sau."
            confirmLabel="Xác nhận hủy phiếu"
            cancelLabel="Hủy"
            tone="danger"
            busy={pendingAction === "cancel"}
            onConfirm={() => {
              void handleCancel();
            }}
          />
        </>
      )}

      {costTarget && (
        <CostCorrectionDialog
          key={costTarget.movementId}
          target={costTarget}
          onClose={() => setCostTarget(null)}
        />
      )}

      <VariantPicker
        open={pickerOpen}
        mode="multi"
        excludedIds={variantIds}
        maxSelectable={lineLimit.remaining}
        canWrite={perms.canWrite}
        title="Thêm biến thể vào phiếu nhập"
        onClose={() => setPickerOpen(false)}
        onSelect={(items) => {
          setPicked((prev) => ({
            ...prev,
            ...Object.fromEntries(items.map((item) => [item.variantId.toLowerCase(), toVariantLabel(item)]))
          }));
          setDraft((prev) => {
            const existing = new Set(prev.lines.map((l) => l.variantId.toLowerCase()));
            const added = items
              .filter((item) => !existing.has(item.variantId.toLowerCase()))
              .map((item) => ({
                variantId: item.variantId,
                quantity: "1",
                unitCostVnd: "",
                isExisting: false
              }));
            return { ...prev, lines: [...prev.lines, ...added] };
          });
        }}
      />

      <RowContextMenu
        open={Boolean(lineContextMenu.state && activeLineMenu)}
        position={lineContextMenu.state?.position ?? null}
        title={activeLineMenu?.title}
        items={activeLineMenu?.items ?? []}
        onClose={lineContextMenu.close}
      />
    </section>
  );
}
