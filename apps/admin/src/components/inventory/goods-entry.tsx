"use client";

import { useCallback, useEffect, useId, useImperativeHandle, useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent, type Ref } from "react";
import { useQuery } from "@tanstack/react-query";
import { Camera, ClipboardList, ImageUp, Loader2, ScanLine, X } from "lucide-react";
import { ApiError } from "../../lib/api";
import { cn } from "../../lib/cn";
import type { GoodsColumns, GoodsLine } from "../../lib/goods-list";
import { InventoryApi, MAX_LOOKUP_LINES, MAX_LOOKUP_LINE_LENGTH, inventoryKey, type VariantLookupItem } from "../../lib/inventory-api";
import { formatInt } from "../../lib/inventory-forms";
import { OFFLINE_MESSAGE } from "../../lib/lost-answer";
import { readScan, scanProblems } from "../../lib/product-qr";
import { readQrFile } from "../../lib/read-qr-image";
import { openScanSignal, type ScanSignal } from "../../lib/scan-signal";
import { useAdmin } from "../providers";
import { Alert, Button, Input } from "../ui/index";
import { GoodsText, goodsName } from "./goods-identity";
import { GoodsListDialog, type GoodsListSource } from "./goods-list-dialog";
import { QrCamera } from "./qr-camera";

const TYPING_MS = 250;
const MAX_IMAGES = 50;
const MAX_ISSUES = 20;

export interface GoodsListResult {
  /** Goods the document has taken; the others stay in the list with `problem`. */
  saved: readonly string[];
  problem?: string;
}

export interface GoodsListTarget {
  title: string;
  columns: GoodsColumns;
  submitLabel: (count: number) => string;
  /** What the document already holds of these goods. */
  note?: (item: VariantLookupItem) => string | undefined;
  /** Why these goods cannot be added now. */
  refuse?: (goods: readonly GoodsLine[]) => string | undefined;
  onAdd: (goods: readonly GoodsLine[], onProgress: (done: number) => void) => GoodsListResult | Promise<GoodsListResult>;
}

export interface GoodsEntryHandle {
  scan: (text: string) => void;
  /** Puts the cursor back for the next hand scan, unless the camera is in use. */
  focus: () => void;
}

export interface GoodsEntryProps {
  /** Goods typed, scanned or read from one picture. The same goods come again for each scan. */
  onAdd: (items: readonly VariantLookupItem[]) => void;
  /** What became of the goods last received, from the current state of the document. */
  describe?: (item: VariantLookupItem) => { text: string; warn?: boolean; /** Shown large, to be read at arm's length. */ figure?: string } | undefined;
  /** How many scanned codes have not reached the document yet: being looked up, waiting for the network, or for a choice. */
  onPending?: (codes: number) => void;
  /** Pasted lists and pictures with several labels. Without it only one piece is taken at a time. */
  list?: GoodsListTarget;
  label?: string;
  hint?: string;
  disabled?: boolean;
  /** The camera stays open but waits, and says why. */
  paused?: string;
  /** Closes the camera after one label. */
  cameraOnce?: boolean;
  /** Opens at once with the camera, on phones and tablets only. */
  cameraFirst?: boolean;
  autoFocus?: boolean;
  ref?: Ref<GoodsEntryHandle>;
}

interface Issue {
  id: number;
  text: string;
  message: string;
  options: readonly VariantLookupItem[];
  /** Sent again after a lost connection. */
  retry?: readonly string[];
}

/** Old messages make room for new ones, but a code that can still be sent again is never dropped. */
function capIssues(issues: readonly Issue[]): readonly Issue[] {
  let room = MAX_ISSUES;
  return issues.filter(issue => issue.retry || issue.options.length > 0 || room-- > 0);
}

const touchScreen = () => typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;

/** Three buttons have to fit beside each other on a phone. */
function ButtonText({ phone, text }: { phone: string; text: string }) {
  return <><span className="sm:hidden">{phone}</span><span className="hidden sm:inline">{text}</span></>;
}

/** One place to say which goods are meant: type, scan by hand or camera, pick pictures, or paste a list (BR-INV-17). */
export function GoodsEntry({
  onAdd, describe, onPending, list, label = "Quét tem, gõ mã hoặc tên sản phẩm", hint, disabled = false, paused, cameraOnce = false, cameraFirst = false, autoFocus, ref
}: GoodsEntryProps) {
  const { api: admin } = useAdmin();
  const api = useMemo(() => new InventoryApi(admin), [admin]);
  const id = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");
  const [settled, setSettled] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  /** Codes being looked up or waiting for their turn. */
  const [looking, setLooking] = useState(0);
  const [reading, setReading] = useState("");
  const [received, setReceived] = useState<{ item: VariantLookupItem; count: number } | null>(null);
  const [issues, setIssues] = useState<readonly Issue[]>([]);
  const [cameraOpen, setCameraOpen] = useState(() => cameraFirst && touchScreen());
  const [source, setSource] = useState<GoodsListSource | null>(null);

  const queue = useRef<string[]>([]);
  const draining = useRef(false);
  const held = useRef<VariantLookupItem[]>([]);
  const signal = useRef<ScanSignal>(null);
  const issueId = useRef(0);
  const mounted = useRef(true);
  const live = useRef({ onAdd, disabled });
  useEffect(() => {
    live.current = { onAdd, disabled };
    // An answer that came while the document was being saved.
    if (!disabled && held.current.length) onAdd(held.current.splice(0));
  }, [onAdd, disabled]);
  useEffect(() => {
    mounted.current = true;
    if (cameraFirst && touchScreen()) signal.current = openScanSignal();
    return () => { mounted.current = false; signal.current?.close(); };
  }, [cameraFirst]);

  const typed = text.trim();
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(typed), typed ? TYPING_MS : 0);
    return () => window.clearTimeout(timer);
  }, [typed]);

  const readingKind = useMemo(() => settled && typeof window !== "undefined" ? readScan(settled, window.location.origin).kind : "empty", [settled]);
  const suggest = useQuery({
    queryKey: [...inventoryKey, "lookup", settled],
    queryFn: async ({ signal: stop }) => (await api.lookup([settled], stop))[0] ?? null,
    enabled: !disabled && readingKind === "text" && settled.length >= 2 && settled.length <= MAX_LOOKUP_LINE_LENGTH,
    refetchOnWindowFocus: false
  });
  const fresh = settled === typed && readingKind === "text" ? suggest.data : undefined;
  const options = fresh ? fresh.match ? [fresh.match] : fresh.suggestions : [];
  const more = fresh && !fresh.match ? Number(fresh.suggestionTotal) - options.length : 0;
  const showList = open && !disabled && Boolean(fresh) && typed.length >= 2;

  function addIssues(added: readonly Omit<Issue, "id">[]) {
    if (!added.length) return;
    signal.current?.problem();
    setIssues(current => capIssues([...added.map(issue => ({ ...issue, id: ++issueId.current })), ...current]));
  }

  /** Everything scanned while the network is away waits in one message. */
  function addRetry(codes: readonly string[], message: string) {
    signal.current?.problem();
    setIssues(current => {
      const retry = [...current.filter(issue => issue.retry).flatMap(issue => issue.retry!), ...codes];
      return capIssues([{ id: ++issueId.current, text: retry.length > 1 ? `${formatInt(retry.length)} mã vừa quét` : retry[0], message, options: [], retry }, ...current.filter(issue => !issue.retry)]);
    });
  }

  function receive(items: readonly VariantLookupItem[]) {
    if (!items.length) return;
    signal.current?.ok();
    setReceived(current => ({ item: items[items.length - 1], count: (current?.count ?? 0) + items.length }));
    if (cameraOnce) closeCamera();
    // Nothing changes under a save; the goods are handed over when it has ended.
    if (live.current.disabled) held.current.push(...items);
    else live.current.onAdd(items);
  }

  async function drain() {
    if (draining.current) return;
    draining.current = true;
    while (queue.current.length && mounted.current) {
      const batch = queue.current.splice(0, 50);
      try {
        const lines = await api.lookup(batch);
        if (!mounted.current) return;
        receive(lines.flatMap(line => line.match ? [line.match] : []));
        addIssues(lines.flatMap((line, index) => line.match ? [] : [{
          text: batch[index],
          message: line.suggestions.length ? "Chọn đúng món:" : readScan(batch[index], window.location.origin).kind === "qr"
            ? "Không tìm thấy sản phẩm của tem này." : "Không tìm thấy món nào có mã hoặc tên này.",
          options: line.suggestions
        }]));
        setLooking(count => count - batch.length);
      } catch (error) {
        if (!mounted.current) return;
        const rest = [...batch, ...queue.current.splice(0)];
        addRetry(rest, error instanceof ApiError ? error.message : OFFLINE_MESSAGE);
        setLooking(0);
      }
    }
    draining.current = false;
  }

  function lookUp(codes: readonly string[]) {
    queue.current.push(...codes);
    setLooking(count => count + codes.length);
    void drain();
  }

  /** A label or a typed line. The box is free again at once, so a hand scanner can go on. */
  function take(value: string) {
    const scan = readScan(value, window.location.origin);
    if (scan.kind === "empty") return;
    if (scan.kind === "foreign" || scan.kind === "typing" || value.length > MAX_LOOKUP_LINE_LENGTH) {
      addIssues([{ text: value.trim().slice(0, 80), message: scanProblems[scan.kind === "typing" ? "typing" : "foreign"], options: [] }]);
      return;
    }
    lookUp([value.trim()]);
  }

  function pick(item: VariantLookupItem) {
    clearText();
    receive([item]);
    inputRef.current?.focus();
  }

  function clearText() {
    setText("");
    setSettled("");
    setOpen(false);
    setActive(-1);
  }

  function submit() {
    if (disabled || !typed) return;
    // A lone suggestion is only close, so Enter takes it after the arrow keys have chosen it.
    const chosen = showList ? options[active] ?? fresh?.match ?? undefined : undefined;
    if (chosen) return pick(chosen);
    clearText();
    take(typed);
  }

  // A hand scanner that sends no Enter: a complete label is taken as soon as the typing rests.
  const takeSettled = useRef(() => {});
  useEffect(() => { takeSettled.current = () => { if (!disabled) submit(); }; });
  useEffect(() => { if (readingKind === "qr") takeSettled.current(); }, [readingKind, settled]);

  useImperativeHandle(ref, () => ({
    scan: take,
    focus: () => { if (!cameraOpen) inputRef.current?.focus(); }
  }));

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter") {
      // This box often stands inside a document form, which must not be sent.
      event.preventDefault();
      submit();
    } else if (showList && options.length && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
      event.preventDefault();
      setActive(current => (current + (event.key === "ArrowDown" ? 1 : current < 0 ? 0 : -1) + options.length) % options.length);
    } else if (event.key === "Escape" && showList) {
      event.preventDefault();
      setOpen(false);
    }
  }

  // A dialog around this box closes on Escape before the box hears of it, so the open list has to claim the key first.
  useEffect(() => {
    if (!showList) return;
    const keepDialog = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape" && event.target === inputRef.current) event.preventDefault();
    };
    window.addEventListener("keydown", keepDialog, true);
    return () => window.removeEventListener("keydown", keepDialog, true);
  }, [showList]);

  function onPaste(event: ClipboardEvent<HTMLInputElement>) {
    const pasted = event.clipboardData.getData("text");
    if (!list || pasted.split(/\r\n|\r|\n/).filter(line => line.trim()).length < 2) return;
    event.preventDefault();
    setSource({ kind: "text", text: pasted });
  }

  function openCamera() {
    signal.current?.close();
    signal.current = openScanSignal();
    setCameraOpen(true);
  }
  function closeCamera() {
    const last = signal.current;
    signal.current = null;
    // Lets the last beep end.
    window.setTimeout(() => last?.close(), 600);
    setCameraOpen(false);
  }
  const cameraFailed = useCallback((message: string) => {
    setCameraOpen(false);
    setIssues(current => capIssues([{ id: ++issueId.current, text: "", message, options: [] }, ...current]));
  }, []);

  async function readImages(files: readonly File[]) {
    if (!files.length || reading) return;
    const codes: string[] = [];
    const problems: Omit<Issue, "id">[] = [];
    for (const [index, file] of files.slice(0, MAX_IMAGES).entries()) {
      setReading(files.length > 1 ? `Đang đọc ảnh ${index + 1}/${Math.min(files.length, MAX_IMAGES)}…` : "Đang đọc ảnh…");
      // Lets the line above appear before the work starts.
      await new Promise(resolve => window.setTimeout(resolve, 0));
      try {
        const { codes: found, timedOut } = await readQrFile(file);
        codes.push(...found);
        if (timedOut) problems.push({ text: file.name, message: found.length ? `Ảnh quá phức tạp nên mới đọc được ${formatInt(found.length)} tem. Hãy đếm lại, chụp gần hơn các tem còn thiếu.` : "Ảnh quá phức tạp nên không đọc xong. Hãy chụp gần từng tem.", options: [] });
        else if (!found.length) problems.push({ text: file.name, message: "Không thấy mã QR trong ảnh. Hãy chụp gần và rõ hơn.", options: [] });
      } catch {
        problems.push({ text: file.name, message: "Không mở được ảnh này. Hãy dùng ảnh JPG hoặc PNG.", options: [] });
      }
      if (!mounted.current) return;
    }
    if (files.length > MAX_IMAGES) problems.push({ text: "", message: `Mỗi lần đọc tối đa ${MAX_IMAGES} ảnh. ${files.length - MAX_IMAGES} ảnh sau chưa được đọc.`, options: [] });
    if (codes.length > MAX_LOOKUP_LINES) problems.push({ text: "", message: `Đọc được ${formatInt(codes.length)} tem, chỉ nhận ${MAX_LOOKUP_LINES} tem đầu. Hãy chọn các ảnh còn lại ở lần sau.`, options: [] });
    setReading("");
    addIssues(problems);
    if (codes.length === 1) take(codes[0]);
    else if (codes.length && list) setSource({ kind: "codes", codes: codes.slice(0, MAX_LOOKUP_LINES), images: Math.min(files.length, MAX_IMAGES) });
    else if (codes.length) {
      try {
        const found = new Map((await api.lookup([...new Set(codes)].slice(0, MAX_LOOKUP_LINES))).flatMap(line => line.match ? [[line.match.variantId, line.match] as const] : []));
        if (!mounted.current) return;
        addIssues([{ text: `Ảnh có ${codes.length} tem`, message: found.size ? "Chọn một món:" : "Không tìm thấy sản phẩm của các tem này.", options: [...found.values()] }]);
      } catch (error) {
        if (mounted.current) addIssues([{ text: "", message: error instanceof ApiError ? error.message : OFFLINE_MESSAGE, options: [] }]);
      }
    }
  }

  const pending = issues.reduce((sum, issue) => sum + (issue.retry?.length ?? (issue.options.length ? 1 : 0)), 0) + looking + (reading ? 1 : 0);
  useEffect(() => { onPending?.(pending); }, [onPending, pending]);

  const outcome = received ? describe?.(received.item) : undefined;
  const dismiss = (issue: Issue) => setIssues(current => current.filter(other => other.id !== issue.id));

  return <div className="min-w-0 space-y-3" data-goods-entry="">
    <div className="space-y-1.5">
      <label htmlFor={`${id}-input`} className="block text-[13px] font-medium leading-5 text-[var(--fg)]">{label}</label>
      <div className="relative">
        <Input ref={inputRef} id={`${id}-input`} type="text" role="combobox" autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} enterKeyHint="done"
          aria-expanded={showList} aria-controls={`${id}-list`} aria-autocomplete="list" aria-describedby={`${id}-hint`}
          aria-activedescendant={showList && active >= 0 && options[active] ? `${id}-option-${active}` : undefined}
          autoFocus={autoFocus} disabled={disabled} maxLength={MAX_LOOKUP_LINE_LENGTH} value={text}
          leadingIcon={looking > 0 || (suggest.isFetching && typed.length >= 2) ? <Loader2 size={15} className="animate-spin" /> : <ScanLine size={15} />}
          onChange={event => { setText(event.target.value); setOpen(true); setActive(-1); }}
          onFocus={() => setOpen(true)} onBlur={() => setOpen(false)} onKeyDown={onKeyDown} onPaste={onPaste} />
        <div id={`${id}-list`} role="listbox" aria-label="Gợi ý sản phẩm" hidden={!showList || !options.length}
          className="absolute inset-x-0 top-full z-40 mt-1 max-h-[min(22rem,50dvh)] overflow-y-auto rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg)] p-1 shadow-[var(--shadow-popover)]">
          {options.map((item, index) => <div key={item.variantId} id={`${id}-option-${index}`} role="option" aria-selected={index === active}
            // The box keeps the cursor, so it does not close before the tap counts.
            onMouseDown={event => event.preventDefault()} onClick={() => pick(item)}
            className={cn("flex min-h-[44px] cursor-pointer items-center rounded-[var(--radius-sm)] px-2.5 py-2 hover:bg-[var(--accent)]", index === active && "bg-[var(--accent)]")}>
            <GoodsText item={item} />
          </div>)}
        </div>
      </div>
      <p id={`${id}-hint`} className="text-[12px] leading-relaxed text-[var(--muted)]">
        {showList && !options.length ? "Không có món nào khớp. Thử gõ ít chữ hơn." : showList && more > 0 ? `Còn ${formatInt(more)} món nữa, gõ thêm chữ để thu hẹp.`
          : hint ?? (list ? "Máy quét cầm tay: đặt con trỏ vào ô rồi quét liên tục." : "Máy quét cầm tay: đặt con trỏ vào ô rồi quét.")}
      </p>
    </div>

    <div className="flex gap-2">
      {cameraOpen
        ? <Button onClick={closeCamera}><X size={15} aria-hidden="true" /> Tắt camera</Button>
        : <Button disabled={disabled} onClick={openCamera}><Camera size={15} aria-hidden="true" /> <ButtonText phone="Camera" text="Quét bằng camera" /></Button>}
      <Button disabled={disabled || Boolean(reading)} onClick={() => fileRef.current?.click()}>
        {reading ? <Loader2 size={15} className="animate-spin" aria-hidden="true" /> : <ImageUp size={15} aria-hidden="true" />} <ButtonText phone="Ảnh QR" text="Chọn ảnh mã QR" />
      </Button>
      <input ref={fileRef} type="file" accept="image/*" multiple hidden aria-label="Ảnh mã QR" onChange={event => {
        const files = [...event.target.files ?? []];
        event.target.value = "";
        void readImages(files);
      }} />
      {list && <Button disabled={disabled} onClick={() => setSource({ kind: "text", text: "" })}><ClipboardList size={15} aria-hidden="true" /> <ButtonText phone="Dán" text="Dán danh sách" /></Button>}
    </div>
    {reading && <p role="status" className="text-[12.5px] text-[var(--muted)]">{reading}</p>}

    {cameraOpen && <div className="max-w-md space-y-2">
      <div className="relative overflow-hidden rounded-[var(--radius)]">
        <QrCamera onCode={take} onError={cameraFailed} paused={disabled || Boolean(paused) || source !== null} />
        {/* A new key replays the green frame for every label received. */}
        {received && <span key={received.count} aria-hidden="true" className="ui-scan-flash pointer-events-none absolute inset-0 rounded-[var(--radius)] border-4 border-[var(--ok)]" />}
        {received && outcome?.figure && <span aria-hidden="true" className="pointer-events-none absolute bottom-2 left-2 rounded-[var(--radius)] bg-[var(--bg)] px-3 py-1 text-[22px] font-bold tabular-nums text-[var(--fg)] shadow-[var(--shadow-popover)]">{outcome.figure}</span>}
      </div>
      <p className="text-[12.5px] text-[var(--muted)]">
        {paused ?? (cameraOnce ? "Đưa tem QR vào khung hình." : "Đưa lần lượt từng tem vào khung hình. Muốn quét lại cùng một tem thì đưa ra ngoài một chút rồi đưa vào.")}
      </p>
    </div>}

    <div role="status" aria-live="polite">
      {received && <div className={cn("rounded-[var(--radius)] border px-3 py-2 text-[13px] leading-5",
        outcome?.warn ? "border-[var(--border)] bg-[var(--warn-bg)] text-[var(--warn-fg)]" : "border-[var(--primary-border)] bg-[var(--ok-bg)] text-[var(--ok-fg)]")}>
        <strong className="break-words font-semibold">{received.item.sku} · {goodsName(received.item)}</strong>
        {outcome?.figure && <span aria-hidden="true" className="block text-[22px] font-bold leading-8 tabular-nums">{outcome.figure}</span>}
        <span className="block">{outcome?.text ?? "Đã nhận."}</span>
      </div>}
    </div>

    {issues.length > 0 && <ul className="m-0 max-h-[50dvh] list-none space-y-2 overflow-y-auto p-0" aria-label="Mã cần xem lại">
      {issues.map(issue => <li key={issue.id}>
        <Alert tone={issue.options.length ? "warn" : "bad"} role="alert"
          action={<div className="flex gap-1.5">
            {issue.retry && <Button size="sm" disabled={disabled} onClick={() => { dismiss(issue); lookUp(issue.retry!); }}>Thử lại</Button>}
            <Button size="sm" onClick={() => dismiss(issue)} aria-label={`Bỏ qua ${issue.text}`}>Bỏ qua</Button>
          </div>}>
          {issue.text && <p className="break-all font-medium">{issue.text}</p>}
          <p>{issue.message}</p>
          {issue.options.length > 0 && <ul className="m-0 mt-2 list-none space-y-1.5 p-0">
            {issue.options.map(item => <li key={item.variantId}>
              <button type="button" disabled={disabled} onClick={() => { dismiss(issue); receive([item]); }}
                className="block min-h-[44px] w-full cursor-pointer rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1.5 hover:bg-[var(--accent)]">
                <GoodsText item={item} />
              </button>
            </li>)}
          </ul>}
        </Alert>
      </li>)}
    </ul>}

    {list && source && <GoodsListDialog source={source} target={list} onClose={() => setSource(null)} />}
  </div>;
}
