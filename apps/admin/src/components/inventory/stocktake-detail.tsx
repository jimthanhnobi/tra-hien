"use client";

import { useEffect, useMemo, useReducer, useRef, useState } from "react";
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
  type VariantLookupItem,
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
import { countQueue, countTyped, emptyCount } from "../../lib/count-queue";
import { splitScanAfterNumber } from "../../lib/goods-list";
import { countLine, sameCount, saveCount, settleLostCounts, type LostCounts } from "../../lib/stocktake-count";
import { useProductNavigationGuard } from "../products/product-navigation";
import { useAdmin } from "../providers";
import {
  Alert,
  Badge,
  Button,
  CheckboxField,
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
import { GoodsEntry, type GoodsEntryHandle, type GoodsListTarget } from "./goods-entry";
import {
  VariantIdentity,
  VariantPicker
} from "./variant-picker";
import { WaitingGoods } from "./waiting-goods";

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
  perms,
  userId
}: {
  id: string;
  perms: InventoryPermissions;
  userId: string;
}) {
  const { api: admin } = useAdmin();
  const api = useMemo(() => new InventoryApi(admin), [admin]);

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
      key={query.data.document.id}
      initialDoc={query.data}
      perms={perms}
      userId={userId}
    />
  );
}

function StocktakeDetailBody({
  initialDoc,
  perms,
  userId
}: {
  initialDoc: StocktakeView;
  perms: InventoryPermissions;
  userId: string;
}) {
  const { api: admin, queries } = useAdmin();
  const api = useMemo(() => new InventoryApi(admin), [admin]);
  const toast = useToast();

  const [doc, setDoc] = useState<StocktakeView>(initialDoc);
  const [count, changeCount] = useReducer(countQueue, emptyCount);
  const { variantId: selectedVariantId, text: countedQty, waiting } = count;
  const [oneByOne, setOneByOne] = useState(false);
  /**
   * Pieces scanned one by one: `unsaved` still has to reach the server, `before` was counted when the scanning began.
   * `seen` is the count they are added to. It moves on only with our own save or when the staff member loads the new version:
   * saving other goods brings a newer session along, which may hold somebody else's count of these.
   * `held`: left over when the new version was loaded. Only the staff member can say whether that count includes them already.
   */
  const [tally, setTally] = useState<Readonly<Record<string, { unsaved: number; before: number | null; unique: boolean; held: boolean; seen: StocktakeView["lines"][number] | undefined }>>>({});
  /** Counts whose answer was lost and that were taken for our own. */
  const [ownLost, setOwnLost] = useState<Readonly<Record<string, number>>>({});
  const [tallyStopped, setTallyStopped] = useState(false);
  /** Counts that got no answer: they may have been saved all the same. */
  const lost = useRef<LostCounts>(new Map());
  /** Codes scanned that the count does not hold yet, such as those read while the network was away. */
  const [hangingCodes, setHangingCodes] = useState(0);
  const entry = useRef<GoodsEntryHandle>(null);
  const countInput = useRef<HTMLInputElement>(null);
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

  const unsavedIds = Object.keys(tally).filter((id) => tally[id].unsaved > 0);
  const sendableIds = unsavedIds.filter((id) => !tally[id].held);
  /** Shown with "Lưu lại" and "Bỏ". */
  const stoppedIds = tallyStopped ? unsavedIds : unsavedIds.filter((id) => tally[id].held);
  /** Scanned or picked, and nobody has said how many there are. */
  const uncounted = waiting.length + (selectedVariantId && count.opened === "" ? 1 : 0);
  const typedUnsaved = countTyped(count) && count.opened !== "";
  const unfinished = [
    ...(unsavedIds.length ? [`${formatInt(unsavedIds.length)} món quét cộng 1 chưa lưu xong`] : []),
    ...(hangingCodes ? [`${formatInt(hangingCodes)} mã vừa quét chưa vào phiên`] : []),
    ...(uncounted ? [`${formatInt(uncounted)} món chưa lưu số đếm`] : []),
    ...(typedUnsaved ? ["số vừa gõ chưa lưu"] : [])
  ];
  const countDirty = isCounting && Boolean(selectedVariantId || countedQty.trim() || unfinished.length);
  useProductNavigationGuard(countDirty, pendingAction !== null);

  const savedCount = (variantId: string, view = doc) =>
    view.lines.find((line) => line.variantId.toLowerCase() === variantId.toLowerCase())?.countedQty;
  const savedText = (variantId: string, view = doc) => String(savedCount(variantId, view) ?? "");

  const noteOwnLost = (variantId: string, total: number) => setOwnLost((prev) => ({ ...prev, [variantId.toLowerCase()]: total }));

  /** Shows a newer copy of the session, and settles the counts whose answer was lost: those it holds are not sent again. */
  function adopt(view: StocktakeView) {
    setDoc(view);
    queries.setQueryData(inventoryStocktakeKey(view.document.id), view);
    const settled = settleLostCounts(lost.current, view, userId);
    if (settled.recorded.length) {
      setTally((prev) => Object.fromEntries(Object.entries(prev).map(([id, piece]) => {
        const found = settled.recorded.find(({ key }) => key === id.toLowerCase());
        return [id, found ? { ...piece, unsaved: Math.max(0, piece.unsaved - Math.max(0, found.added)), seen: countLine(view, id) } : piece];
      })));
      for (const { key, added } of settled.recorded) if (added) noteOwnLost(key, Number(savedCount(key, view)));
    }
    return settled;
  }

  /** The number typed or pasted for a piece replaces what was scanned one by one. */
  function forgetScans(variantIds: readonly string[]) {
    for (const id of variantIds) {
      // The count may still turn up in the session, but there are no scans left to take it off.
      const unanswered = lost.current.get(id.toLowerCase());
      if (unanswered) unanswered.scans = false;
    }
    setTally((prev) => Object.fromEntries(Object.entries(prev).filter(([id]) => !variantIds.includes(id))));
  }

  function openCount(variantId: string) {
    setOneByOne(false);
    setQtyError("");
    if (variantId === selectedVariantId) changeCount({ type: "open", variantId, counted: savedText(variantId) });
    // A number typed for another piece is saved first, never thrown away.
    else receiveWaiting(variantId);
  }

  function remember(items: readonly VariantLookupItem[]) {
    setPicked((prev) => ({
      ...prev,
      ...Object.fromEntries(items.map((item) => [item.variantId.toLowerCase(), toVariantLabel(item)]))
    }));
  }

  function receiveGoods(items: readonly VariantLookupItem[]) {
    remember(items);
    if (oneByOne) {
      setTallyStopped(false);
      setTally((prev) => {
        const next = { ...prev };
        let room = lineLimit.remaining - Object.keys(prev).filter((id) => prev[id].unsaved > 0 && !isCounted(id)).length;
        for (const item of items) {
          const id = item.variantId;
          const known = next[id] ?? { unsaved: 0, before: savedCount(id) === undefined ? null : Number(savedCount(id)), unique: item.isUniquePiece, held: false, seen: countLine(doc, id) };
          if (item.isUniquePiece && Number(savedCount(id) ?? 0) + known.unsaved >= 1) next[id] = known;
          else if (isCounted(id) || known.unsaved > 0 || room-- > 0) next[id] = { ...known, unsaved: known.unsaved + 1, held: known.unsaved > 0 && known.held, seen: known.unsaved > 0 ? known.seen : countLine(doc, id) };
        }
        return next;
      });
      return;
    }
    setQtyError("");
    changeCount({ type: "scan", goods: items.map((item) => ({ variantId: item.variantId, counted: savedText(item.variantId) })) });
    // Scanning the next label means the number typed for this one is finished.
    if (countTyped(count) && items.some((item) => item.variantId !== selectedVariantId)) void saveTypedCount(countedQty);
  }

  /** Opens a waiting piece now; the one on screen waits instead, unless its number has to be saved first. */
  function receiveWaiting(variantId: string) {
    changeCount({ type: "scan", goods: [{ variantId, counted: savedText(variantId) }] });
    if (countTyped(count)) void saveTypedCount(countedQty);
  }

  function describeGoods(item: VariantLookupItem) {
    const now = Number(savedCount(item.variantId) ?? 0);
    const scanned = tally[item.variantId];
    if (!oneByOne) {
      if (item.variantId === selectedVariantId) return { text: savedCount(item.variantId) === undefined ? "Nhập số đếm ở ô bên dưới." : `Đã đếm ${formatInt(now)}. Nhập số mới nếu đếm lại.` };
      if (waiting.includes(item.variantId)) return { text: "Đang chờ tới lượt nhập số đếm.", warn: true };
      return savedCount(item.variantId) === undefined
        ? { text: "Món này chưa được đếm.", warn: true }
        : { text: `Số đếm đã lưu: ${formatInt(now)}.` };
    }
    if (!scanned) return lineLimit.full ? { text: "Phiên đã đủ dòng nên chưa đếm món này.", warn: true } : { text: "Đã nhận." };
    const total = now + scanned.unsaved;
    const figure = `+1 → ${formatInt(total)}`;
    if (scanned.unique && total >= 1) return { text: "Hàng độc bản: số đếm là 1, quét thêm không cộng nữa." };
    if (scanned.before) return { text: `Số đếm giờ là ${formatInt(total)}, đã gồm ${formatInt(scanned.before)} đếm từ trước. Muốn đếm lại từ đầu thì bấm Đếm lại ở bảng dưới.`, warn: true, figure };
    return { text: `Vừa cộng 1. Số đếm giờ là ${formatInt(total)}.`, figure };
  }

  /** Sends the pieces scanned one by one, all pieces of one variant together. */
  const saveTally = async () => {
    const variantId = sendableIds[0];
    if (!variantId || busy.current || staleConflict || tallyStopped || !isCounting) return;
    const pieces = tally[variantId].unsaved;
    busy.current = true;
    setPendingAction("count");
    setApiError(undefined);
    try {
      let seen = doc;
      if (lost.current.has(variantId.toLowerCase())) {
        // Reads the session again before sending anything: the lost count may be in it, and is then taken off what is left.
        seen = await api.getStocktake(doc.document.id);
        const settled = adopt(seen);
        if (settled.overtaken.includes(variantId.toLowerCase())) throw new ApiError(409, { code: "concurrency_conflict" });
        if (settled.recorded.length || seen.document.status !== "counting") return;
      }
      if (!sameCount(countLine(seen, variantId), tally[variantId].seen)) throw new ApiError(409, { code: "concurrency_conflict" });
      const updated = await saveCount({ api, seen, variantId, countedQty: Number(savedCount(variantId, seen) ?? 0) + pieces, lost: lost.current, userId, scans: true, onOwnLost: (total) => noteOwnLost(variantId, total) });
      adopt(updated);
      setTally((prev) => ({ ...prev, [variantId]: { ...prev[variantId], unsaved: Math.max(0, prev[variantId].unsaved - pieces), seen: countLine(updated, variantId) } }));
      changeCount({ type: "counted", variantId, counted: (id) => savedText(id, updated) });
    } catch (error) {
      setTallyStopped(true);
      setApiError(error);
      if (isConcurrencyConflict(error)) setStaleConflict(true);
    } finally {
      busy.current = false;
      setPendingAction(null);
    }
  };
  const sendTally = useRef(saveTally);
  useEffect(() => { sendTally.current = saveTally; });
  const tallyReady = sendableIds.length > 0 && pendingAction === null && !tallyStopped && !staleConflict;
  useEffect(() => { if (tallyReady) void sendTally.current(); }, [tallyReady]);

  // The count box of the goods just opened takes the cursor, also when they came from the waiting list.
  useEffect(() => {
    if (selectedVariantId && !oneByOne && pendingAction === null) {
      countInput.current?.focus();
      countInput.current?.select();
    }
  }, [selectedVariantId, oneByOne, pendingAction]);

  const goodsList: GoodsListTarget = {
    title: "Ghi số đếm nhiều món",
    columns: { quantity: { label: "Số đếm", min: 0 } },
    submitLabel: (total) => `Lưu số đếm ${formatInt(total)} món`,
    note: (item) => {
      const now = savedCount(item.variantId);
      return now === undefined ? undefined : `Đã đếm ${formatInt(now)}, sẽ thay bằng số này.`;
    },
    refuse: (goods) => {
      const added = goods.filter(({ item }) => !isCounted(item.variantId)).length;
      return added > lineLimit.remaining
        ? `Phiên chỉ còn thêm được ${lineLimit.remaining} dòng, danh sách có ${added} món mới. Bỏ bớt hoặc để sang phiên khác.`
        : undefined;
    },
    onAdd: async (goods, onProgress) => {
      if (busy.current) return { saved: [], problem: "Đang lưu một số đếm khác. Hãy bấm lại sau vài giây." };
      busy.current = true;
      setPendingAction("count");
      setApiError(undefined);
      remember(goods.map(({ item }) => item));
      const saved: string[] = [];
      let latest = doc;
      try {
        for (const { item, quantity } of goods) {
          latest = await saveCount({ api, seen: doc, latest, variantId: item.variantId, countedQty: quantity, lost: lost.current, userId });
          saved.push(item.variantId);
          onProgress(saved.length);
        }
        toast.success(`Đã lưu số đếm ${formatInt(saved.length)} món`);
        return { saved };
      } catch (error) {
        const failed = goods[saved.length].item;
        // Shows what the session holds now, so the lines left in the list can be compared.
        latest = await api.getStocktake(doc.document.id).catch(() => latest);
        const reason = isConcurrencyConflict(error)
          ? latest.document.status === "counting" ? "Người khác vừa đếm món này. Xem lại số bên dưới rồi bấm lưu tiếp." : "Phiên này không còn ở bước đếm."
          : error instanceof ApiError ? error.message : "Chưa rõ đã lưu món này hay chưa. Kiểm tra mạng, xem lại số bên dưới rồi bấm lưu tiếp.";
        return { saved, problem: `Đã lưu ${formatInt(saved.length)} món, dừng ở ${failed.sku}. ${reason}` };
      } finally {
        adopt(latest);
        forgetScans(saved);
        for (const id of saved) changeCount({ type: "counted", variantId: id, counted: (other) => savedText(other, latest) });
        busy.current = false;
        setPendingAction(null);
      }
    }
  };

  async function handleSaveCount(event: React.FormEvent) {
    event.preventDefault();
    const next = splitScanAfterNumber(countedQty);
    if (!next) return void saveTypedCount(countedQty);
    // The hand scanner typed the next label into this box.
    if (busy.current) return;
    changeCount({ type: "type", text: next.number || count.opened });
    if (next.number) await saveTypedCount(next.number);
    entry.current?.scan(next.scan);
  }

  async function saveTypedCount(text: string) {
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
      parsedQty = parseCountedQty(text);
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
      // Saving other goods may have brought in somebody else's count of these since the box was opened.
      if (count.opened !== savedText(selectedVariantId) && Number(savedCount(selectedVariantId)) !== parsedQty) throw new ApiError(409, { code: "concurrency_conflict" });
      const updated = await saveCount({ api, seen: doc, variantId: selectedVariantId, countedQty: parsedQty, lost: lost.current, userId });
      adopt(updated);
      forgetScans([selectedVariantId]);
      changeCount({ type: "saved", variantId: selectedVariantId, counted: (variantId) => savedText(variantId, updated) });
      entry.current?.focus();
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
    if (busy.current || staleConflict || (action === "submit" && unfinished.length > 0)) return;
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
      const view = await api.getStocktake(doc.document.id);
      adopt(view);
      setTally((prev) => Object.fromEntries(Object.entries(prev).map(([id, piece]) => [id, { ...piece, held: piece.unsaved > 0, seen: countLine(view, id) }])));
      setTallyStopped(false);
      // What was scanned stays: only the number typed against the old copy goes.
      changeCount({ type: "reload", counted: (variantId) => savedText(variantId, view) });
      setStaleConflict(false);
      setApiError(undefined);
      setQtyError("");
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

  const activeLineMenu = (() => {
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
                openCount(line.variantId);
              }
            }
          ]
        : [])
    ];
    return { title: label?.sku ?? shortVariantId(line.variantId), items };
  })();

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
                    Quét hoặc chọn món, rồi nhập số lượng đếm thực tế tại kho.
                  </p>
                </div>
              </SectionCardHeader>

              <SectionCardBody>
                <div className="mb-4 space-y-3 border-b border-[var(--border-soft)] pb-4">
                  <GoodsEntry
                    ref={entry}
                    disabled={staleConflict || (pendingAction !== null && pendingAction !== "count")}
                    onAdd={receiveGoods}
                    describe={describeGoods}
                    onPending={setHangingCodes}
                    list={goodsList}
                    paused={confirmAction ? "Trả lời hộp xác nhận, camera sẽ quét tiếp." : !oneByOne && selectedVariantId ? "Nhập số đếm rồi lưu, camera sẽ quét tiếp." : undefined}
                  />
                  <CheckboxField
                    id="stocktake-one-by-one"
                    label="Mỗi lần quét cộng 1"
                    description="Quét từng cái một, số đếm tự cộng và tự lưu."
                    checked={oneByOne}
                    disabled={staleConflict}
                    onChange={(checked) => {
                      setOneByOne(checked);
                      // A new round: counts saved so far are "from before" again.
                      setTally((prev) => Object.fromEntries(Object.entries(prev).filter(([, piece]) => piece.unsaved > 0)));
                    }}
                  />
                  {Object.keys(ownLost).length > 0 && (
                    <Alert tone="warn" role="status" action={<Button size="sm" onClick={() => setOwnLost({})}>Đã hiểu</Button>}>
                      Mất mạng lúc lưu nhưng máy chủ đã ghi {Object.entries(ownLost).map(([id, total]) => `${labels[id]?.sku ?? shortVariantId(id)} là ${formatInt(total)}`).join(", ")}, nên không cộng lại.
                      Nếu có máy khác dùng chung tài khoản này cũng đang đếm món đó thì hãy đếm lại.
                    </Alert>
                  )}
                  {stoppedIds.length > 0 && (
                    <Alert
                      tone="bad"
                      role="alert"
                      action={!staleConflict ? <div className="flex gap-1.5">
                        <Button size="sm" onClick={() => {
                          setApiError(undefined);
                          setTallyStopped(false);
                          setTally((prev) => Object.fromEntries(Object.entries(prev).map(([id, piece]) => [id, { ...piece, held: false }])));
                        }}>Lưu lại</Button>
                        <Button size="sm" onClick={() => { forgetScans(stoppedIds); setApiError(undefined); setTallyStopped(false); }}>Bỏ</Button>
                      </div> : undefined}
                    >
                      Chưa lưu được:{" "}
                      {stoppedIds.map((id) => `${labels[id.toLowerCase()]?.sku ?? shortVariantId(id)} +${tally[id].unsaved}`).join(", ")}.
                      {staleConflict ? " Tải phiên bản mới để xem số đếm hiện tại, phần chưa lưu này vẫn được giữ." : " Bấm Lưu lại để cộng vào số đếm ở bảng dưới, hoặc Bỏ nếu số đó đã đủ. Không cần quét lại."}
                    </Alert>
                  )}
                </div>
                {waiting.length > 0 && (
                  <WaitingGoods
                    title="Chờ nhập số đếm"
                    ids={waiting}
                    labels={labels}
                    disabled={pendingAction !== null}
                    onOpen={(id) => receiveWaiting(id)}
                    onDrop={(variantId) => changeCount({ type: "drop", variantId })}
                  />
                )}
                <form onSubmit={handleSaveCount} noValidate hidden={oneByOne && !selectedVariantId} className="space-y-4">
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
                        <div className="min-w-0 flex-1 max-sm:basis-full">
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
                        {selectedVariantId && <Button variant="ghost" size="md" onClick={() => { setQtyError(""); changeCount({ type: "skip", counted: savedText }); }}>Bỏ món này</Button>}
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
                        ref={countInput}
                        id="stocktake-counted-qty"
                        type="text"
                        inputMode="numeric"
                        value={countedQty}
                        invalid={Boolean(qtyError)}
                        onChange={(event) => {
                          changeCount({ type: "type", text: event.target.value });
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
                                  openCount(line.variantId);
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
                            openCount(line.variantId);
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
                          unfinished.length > 0 ||
                          doc.lines.length === 0
                        }
                        onClick={() => setConfirmAction("submit")}
                      >
                        <Send size={14} aria-hidden="true" />
                        <span>Gửi duyệt</span>
                      </Button>
                      {unfinished.length > 0 && (
                        <p role="status" className="text-[12.5px] text-[var(--warn-fg)]">
                          Chưa gửi duyệt được: còn {unfinished.join(", ")}.
                        </p>
                      )}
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
            // "Đổi biến thể": the number was typed for the wrong goods, so it must not be saved for them.
            setOneByOne(false);
            setQtyError("");
            changeCount({ type: "open", variantId: chosen.variantId, counted: savedText(chosen.variantId) });
          }
        }}
      />

      {/* eslint-disable react-hooks/refs -- the menu reads refs when an item is chosen, not while it is drawn */}
      <RowContextMenu
        open={Boolean(lineContextMenu.state && activeLineMenu)}
        position={lineContextMenu.state?.position ?? null}
        title={activeLineMenu?.title}
        items={activeLineMenu?.items ?? []}
        onClose={lineContextMenu.close}
      />
      {/* eslint-enable react-hooks/refs */}
    </div>
  );
}
