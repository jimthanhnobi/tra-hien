"use client";

import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Loader2, RefreshCw, Search, Trash2 } from "lucide-react";
import { ApiError } from "../../lib/api";
import { cn } from "../../lib/cn";
import { goodsWords, otherNameBeside, parsePastedList, priceText, quantityText, reviewGoods, unitMismatch, type GoodsColumns, type GoodsRow, type PastedLine } from "../../lib/goods-list";
import { InventoryApi, MAX_LOOKUP_LINES, MAX_LOOKUP_LINE_LENGTH, type VariantLookupItem, type VariantLookupLine } from "../../lib/inventory-api";
import { formatInt } from "../../lib/inventory-forms";
import { OFFLINE_MESSAGE } from "../../lib/lost-answer";
import { useAdmin } from "../providers";
import { Alert, Badge, Button, CheckboxField, ConfirmDialog, FormField, InlineLoading, Input, Modal, Textarea } from "../ui/index";
import type { GoodsListTarget } from "./goods-entry";
import { GoodsText } from "./goods-identity";

export type GoodsListSource =
  | { kind: "text"; text: string }
  /** One entry for each label seen, so the same goods may come several times. */
  | { kind: "codes"; codes: readonly string[]; images: number };

const problemText = (error: unknown) => error instanceof ApiError ? error.message : OFFLINE_MESSAGE;

function toRow(id: number, line: PastedLine, found: VariantLookupLine | undefined, columns: GoodsColumns): GoodsRow {
  return {
    id, text: line.text, item: found?.match ?? null, suggestions: found?.suggestions ?? [], suggestionTotal: Number(found?.suggestionTotal ?? 0),
    quantity: quantityText(line.quantity) || (columns.quantity?.min === 1 && !line.askQuantity ? "1" : ""),
    // A price in the other money stays as it was pasted, with its error, until it is corrected.
    price: columns.price ? unitMismatch(line.priceUnit, columns.price.currency) ? line.price : priceText(line.price, columns.price.currency) : "",
    ...(line.priceUnit ? { priceUnit: line.priceUnit } : {})
  };
}

/** Shows what each pasted line or label was taken for. Nothing reaches the document before the button is pressed. */
export function GoodsListDialog({ source, target, onClose }: { source: GoodsListSource; target: GoodsListTarget; onClose: () => void }) {
  const { api: admin } = useAdmin();
  const api = useMemo(() => new InventoryApi(admin), [admin]);
  const { columns } = target;
  const [text, setText] = useState(source.kind === "text" ? source.text : "");
  const [rows, setRows] = useState<readonly GoodsRow[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [problem, setProblem] = useState("");
  const [saving, setSaving] = useState<{ done: number; total: number } | null>(null);
  /** The lines that needed work when the filter was switched on, so a line does not vanish while it is being corrected. */
  const [only, setOnly] = useState<ReadonlySet<number> | null>(null);
  const [leaving, setLeaving] = useState(false);
  const nextId = useRef(0);
  const lookingUp = useRef<AbortController>(null);
  useEffect(() => () => lookingUp.current?.abort(), []);

  const load = useCallback(async (lines: readonly PastedLine[]) => {
    setProblem("");
    if (!lines.length) return setProblem("Chưa có dòng nào để tìm.");
    if (lines.length > MAX_LOOKUP_LINES) return setProblem(`Mỗi lần tối đa ${MAX_LOOKUP_LINES} dòng, danh sách này có ${formatInt(lines.length)} dòng. Hãy chia ra dán nhiều lần.`);
    const stop = new AbortController();
    lookingUp.current?.abort();
    lookingUp.current = stop;
    setLoading(true);
    try {
      const found = await api.lookup(lines.map(line => line.text.slice(0, MAX_LOOKUP_LINE_LENGTH)), stop.signal);
      if (stop.signal.aborted) return;
      setRows(lines.map((line, index) => toRow(++nextId.current, line, found[index], columns)));
      setOnly(null);
    } catch (error) {
      if (!stop.signal.aborted) setProblem(problemText(error));
    } finally {
      if (!stop.signal.aborted) setLoading(false);
    }
  }, [api, columns]);

  const codes = useMemo<readonly PastedLine[]>(() => {
    if (source.kind !== "codes") return [];
    const seen = new Map<string, number>();
    for (const code of source.codes) seen.set(code, (seen.get(code) ?? 0) + 1);
    return [...seen].map(([code, count]) => ({ text: code, quantity: String(count), price: "" }));
  }, [source]);
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const lines = source.kind === "codes" ? codes : parsePastedList(source.text, columns);
    if (lines.length) void Promise.resolve().then(() => load(lines));
  }, [source, codes, load, columns]);

  const { reviews, goods } = useMemo(() => reviewGoods(rows ?? [], columns), [rows, columns]);
  const count = (state: string) => reviews.filter(review => review.state === state).length;
  const [ready, choose, missing, invalid] = [count("ready"), count("choose"), count("missing"), count("invalid")];
  const unfinished = choose + missing + invalid;
  const refusal = goods.length ? target.refuse?.(goods) : undefined;

  const change = useCallback((id: number, next: Partial<GoodsRow>) => setRows(current => current?.map(row => row.id === id ? { ...row, ...next } : row) ?? null), []);
  const remove = useCallback((id: number) => setRows(current => current?.filter(row => row.id !== id) ?? null), []);
  const search = useCallback(async (id: number, words: string) => {
    try {
      const [found] = await api.lookup([words]);
      change(id, { text: words, item: found?.match ?? null, suggestions: found?.suggestions ?? [], suggestionTotal: Number(found?.suggestionTotal ?? 0) });
    } catch (error) {
      setProblem(problemText(error));
    }
  }, [api, change]);

  async function add() {
    if (saving || !goods.length || refusal) return;
    setProblem("");
    setSaving({ done: 0, total: goods.length });
    try {
      const result = await target.onAdd(goods, done => setSaving({ done, total: goods.length }));
      const saved = new Set(result.saved);
      const left = (rows ?? []).filter((row, index) => !(row.item && reviews[index].state === "ready" && saved.has(row.item.variantId)));
      if (!left.length) return onClose();
      setRows(left);
      setOnly(null);
      setProblem(result.problem ?? "");
    } finally {
      setSaving(null);
    }
  }

  function close() {
    if (saving) return;
    if (rows?.length || (!rows && text.trim())) setLeaving(true);
    else onClose();
  }

  const shown = (rows ?? []).map((row, index) => ({ row, index, review: reviews[index] })).filter(({ row }) => !only || only.has(row.id));

  return <>
    <Modal open onOpenChange={next => { if (!next) close(); }} size="2xl" title={target.title}
      subtitle={rows ? "Xem lại từng dòng rồi mới thêm. Sửa được ngay tại đây." : source.kind === "codes" ? "Đang tìm sản phẩm của các tem trong ảnh." : "Chép từ danh sách sản phẩm hoặc Excel rồi dán vào đây, mỗi món một dòng."}
      footer={rows ? <>
        {saving && <span role="status" className="mr-auto text-[13px] tabular-nums text-[var(--muted)]">Đang lưu {formatInt(saving.done)}/{formatInt(saving.total)}…</span>}
        {source.kind === "text" && <Button key="again" disabled={Boolean(saving)} onClick={() => { setRows(null); setProblem(""); }}>Dán lại</Button>}
        <Button key="add" variant="primary" disabled={Boolean(saving) || !goods.length || Boolean(refusal)} aria-busy={Boolean(saving) || undefined} onClick={() => void add()}>
          {saving && <Loader2 size={14} className="animate-spin" aria-hidden="true" />} {target.submitLabel(goods.length)}
        </Button>
      </> : <>
        <Button key="close" onClick={close}>Đóng</Button>
        <Button key="preview" variant="primary" disabled={loading || !text.trim()} onClick={() => void load(parsePastedList(text, columns))}>Xem trước</Button>
      </>}>
      <div className="space-y-3">
        {problem && <Alert tone="bad" role="alert" action={source.kind === "codes" && !rows && !loading ? <Button size="sm" onClick={() => void load(codes)}>Thử lại</Button> : undefined}>{problem}</Alert>}
        {loading && <InlineLoading label="Đang tìm sản phẩm…" />}
        {!rows && source.kind === "text" && <FormField id="goods-list-text" label="Danh sách mã hoặc tên"
          hint={`Tối đa ${MAX_LOOKUP_LINES} dòng.${columns.quantity ? ` Chép thêm cột ${columns.quantity.label.toLowerCase()}${columns.price ? " và cột giá nhập" : ""} bên phải cũng được.` : ""}`}>
          <Textarea id="goods-list-text" rows={9} autoFocus spellCheck={false} disabled={loading} value={text} onChange={event => setText(event.target.value)}
            placeholder={`ATS-TAYTHI-LN-200${columns.quantity ? "\t5" : ""}\nChén men tro 60ml${columns.quantity ? "\t12" : ""}`} className="whitespace-pre font-mono" />
        </FormField>}
        {rows && <>
          <div className="flex flex-wrap items-center gap-2" role="status">
            {source.kind === "codes" && <span className="w-full text-[13px] text-[var(--fg-2)]">Đọc được {formatInt(source.codes.length)} tem trong {formatInt(source.images)} ảnh.</span>}
            <Badge tone="ok">Khớp {formatInt(ready)}</Badge>
            {choose > 0 && <Badge tone="warn">Cần chọn {formatInt(choose)}</Badge>}
            {missing > 0 && <Badge tone="bad">Không thấy {formatInt(missing)}</Badge>}
            {invalid > 0 && <Badge tone="bad">Cần sửa số {formatInt(invalid)}</Badge>}
          </div>
          {(unfinished > 0 || only) && rows.length > 5 && <CheckboxField id="goods-list-only" label="Chỉ xem các dòng cần sửa" checked={Boolean(only)}
            onChange={checked => setOnly(checked ? new Set(rows.filter((_, index) => reviews[index].state !== "ready").map(row => row.id)) : null)} />}
          {refusal && <Alert tone="warn" role="alert">{refusal}</Alert>}
          {unfinished > 0 && ready > 0 && <p className="text-[12.5px] text-[var(--muted)]">Dòng chưa xong sẽ ở lại đây sau khi thêm, không bị mất.</p>}
          <ol className="m-0 list-none divide-y divide-[var(--border-soft)] rounded-[var(--radius)] border border-[var(--border)] p-0" aria-label="Danh sách xem trước">
            {shown.map(({ row, index, review }) => <ReviewLine key={row.id} row={row} number={index + 1} columns={columns} disabled={Boolean(saving)}
              state={review.state} quantityError={"quantityError" in review ? review.quantityError : undefined} priceError={"priceError" in review ? review.priceError : undefined}
              note={[row.item && target.note?.(row.item), "note" in review && review.note].filter(Boolean).join(" ")}
              onChange={change} onRemove={remove} onSearch={search} />)}
            {!shown.length && <li className="px-4 py-6 text-center text-[13px] text-[var(--muted)]">Không còn dòng nào.</li>}
          </ol>
        </>}
      </div>
    </Modal>
    <ConfirmDialog open={leaving} onOpenChange={setLeaving} title="Bỏ danh sách đang xem?" description="Các dòng chưa thêm sẽ mất. Muốn dùng lại thì phải dán hoặc chọn ảnh lần nữa."
      confirmLabel="Bỏ danh sách" cancelLabel="Xem tiếp" tone="danger" onConfirm={onClose} />
  </>;
}

const ReviewLine = memo(function ReviewLine({ row, number, columns, state, quantityError, priceError, note, disabled, onChange, onRemove, onSearch }: {
  row: GoodsRow; number: number; columns: GoodsColumns; state: string; quantityError?: string; priceError?: string; note: string; disabled: boolean;
  onChange: (id: number, next: Partial<GoodsRow>) => void; onRemove: (id: number) => void; onSearch: (id: number, words: string) => Promise<void>;
}) {
  const [words, setWords] = useState(() => goodsWords(row.text));
  const [searching, setSearching] = useState(false);
  const choose = (item: VariantLookupItem) => onChange(row.id, { item });
  async function find() {
    if (!words.trim() || searching) return;
    setSearching(true);
    await onSearch(row.id, words.trim());
    setSearching(false);
  }
  const bad = state === "missing" || state === "invalid";
  return <li className={cn("space-y-2.5 px-3 py-3", bad && "bg-[var(--bad-bg)]/40", state === "choose" && "bg-[var(--warn-bg)]/50")}>
    <div className="flex items-start gap-2.5">
      <span className="mt-0.5 min-w-7 shrink-0 text-center text-[12px] font-medium tabular-nums text-[var(--muted)]">{number}</span>
      <div className="min-w-0 flex-1">
        {row.item ? <>
          <GoodsText item={row.item} />
          {otherNameBeside(row.text, row.item) && <p className="mt-0.5 break-words text-[12px] text-[var(--warn-fg)]">Mã khớp nhưng tên trong dòng khác tên món này, hãy so lại. Dòng đã đưa vào: {row.text.replaceAll("\t", " · ")}</p>}
          {!row.text.includes("://") && !row.text.toUpperCase().includes(row.item.sku) && <p className="mt-0.5 break-words text-[12px] text-[var(--muted)]">Dòng đã đưa vào: {row.text.replaceAll("\t", " · ")}</p>}
        </> : <>
          <Badge tone={state === "choose" ? "warn" : "bad"}>{state === "choose" ? "Cần chọn" : "Không thấy"}</Badge>
          <p className="mt-1 break-words text-[13px] text-[var(--fg)]">{row.text.replaceAll("\t", " · ")}</p>
        </>}
        {note && <p className="mt-0.5 text-[12px] text-[var(--info-fg)]">{note}</p>}
      </div>
      <div className="flex shrink-0 gap-1">
        {row.item && <Button variant="ghost" size="icon-sm" disabled={disabled} aria-label={`Đổi món dòng ${number}`} title="Đổi món" onClick={() => onChange(row.id, { item: null })}><RefreshCw size={14} aria-hidden="true" /></Button>}
        <Button variant="ghost" size="icon-sm" disabled={disabled} aria-label={`Bỏ dòng ${number}`} title="Bỏ dòng" onClick={() => onRemove(row.id)}><Trash2 size={14} aria-hidden="true" /></Button>
      </div>
    </div>
    {!row.item && <div className="flex flex-col gap-2 md:pl-9">
      {row.suggestions.length > 0 && <ul className="m-0 grid list-none gap-1.5 p-0 md:grid-cols-2" aria-label={`Gợi ý cho dòng ${number}`}>
        {row.suggestions.map(item => <li key={item.variantId}>
          <button type="button" disabled={disabled} onClick={() => choose(item)} className="block min-h-[44px] w-full cursor-pointer rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1.5 hover:bg-[var(--accent)]"><GoodsText item={item} /></button>
        </li>)}
      </ul>}
      {row.suggestionTotal > row.suggestions.length && <p className="text-[12px] text-[var(--muted)]">Còn {formatInt(row.suggestionTotal - row.suggestions.length)} món nữa, gõ rõ hơn để thu hẹp.</p>}
      <div className="flex gap-2">
        <Input aria-label={`Mã hoặc tên cho dòng ${number}`} value={words} disabled={disabled} maxLength={MAX_LOOKUP_LINE_LENGTH} onChange={event => setWords(event.target.value)}
          onKeyDown={event => { if (event.key === "Enter" && !event.nativeEvent.isComposing) { event.preventDefault(); void find(); } }} />
        <Button disabled={disabled || searching || !words.trim()} onClick={() => void find()} className="shrink-0">
          {searching ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Search size={14} aria-hidden="true" />} Tìm lại
        </Button>
      </div>
    </div>}
    {(columns.quantity || columns.price) && <div className="grid grid-cols-2 gap-2 md:max-w-md md:pl-9">
      {columns.quantity && <FormField id={`goods-quantity-${row.id}`} label={columns.quantity.label} error={quantityError}>
        <Input id={`goods-quantity-${row.id}`} aria-label={`${columns.quantity.label} dòng ${number}`} inputMode="numeric" value={row.quantity} disabled={disabled} invalid={Boolean(quantityError)} onChange={event => onChange(row.id, { quantity: event.target.value })} />
      </FormField>}
      {columns.price && <FormField id={`goods-price-${row.id}`} label={columns.price.label} error={priceError}>
        <Input id={`goods-price-${row.id}`} aria-label={`${columns.price.label} dòng ${number}`} inputMode="decimal" value={row.price} disabled={disabled} invalid={Boolean(priceError)} placeholder="Điền sau cũng được" onChange={event => onChange(row.id, { price: event.target.value, priceUnit: undefined })} />
      </FormField>}
    </div>}
  </li>;
});
