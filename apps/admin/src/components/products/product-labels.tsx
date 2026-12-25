"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Download, Minus, Plus, Printer } from "lucide-react";
import { cn } from "../../lib/cn";
import { formatInt } from "../../lib/inventory-forms";
import { MAX_COPIES, MAX_PRINTED_LABELS, countLabels, countPages, labelsPerSheet, printLabels, type LabelPaper } from "../../lib/label-sheet";
import { MAX_LABEL_IDS, ProductsApi, labelsKey, type ProductLabel, type ProductLabelSheet } from "../../lib/products-api";
import { LABEL_SIZES, createLabelPen, svgDataUrl, type LabelContent, type LabelPen, type LabelSize } from "../../lib/qr-label";
import { BRAND_MARK_URL } from "../shell/brand-mark";
import { useAdmin } from "../providers";
import { Alert, Button, FormErrorBanner, FormField, InlineLoading, Modal, Select, SwitchField, buttonClassName } from "../ui/index";
import { formatVndCompact } from "./product-list-helpers";

const ALL = "all";
const none: readonly string[] = [];

export interface ProductLabelsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Prints every variant for sale of these products. */
  productIds?: readonly string[];
  /** Prints exactly these variants. At most 500 ids together with `productIds`. */
  variantIds?: readonly string[];
  title?: string;
  layer?: "base" | "nested";
}

/** Prints QR labels for one product or for many. Needs only catalog.read. */
export function ProductLabelsDialog({ open, onOpenChange, productIds = none, variantIds = none, title = "In tem QR", layer }: ProductLabelsDialogProps) {
  return <Modal open={open} onOpenChange={onOpenChange} title={title} size="xl" layer={layer}
    subtitle="Dán lên hộp hoặc kệ. Khách quét thì xem được sản phẩm, nhân viên quét trong trang quản trị thì ra đúng mã hàng.">
    {open && (productIds.length + variantIds.length > MAX_LABEL_IDS
      ? <Alert tone="warn" role="alert">Mỗi lần in được tối đa {MAX_LABEL_IDS} sản phẩm. Hãy chọn bớt lại.</Alert>
      : <LabelPrinter productIds={productIds} variantIds={variantIds} />)}
  </Modal>;
}

export function contentOf(label: ProductLabel, showPrice: boolean): LabelContent {
  return {
    url: label.qrUrl,
    name: label.productName,
    variant: label.variantName,
    sku: label.sku,
    price: showPrice && label.priceVnd != null ? formatVndCompact(Number(label.priceVnd)) : null
  };
}

/** What staff must know before the codes go on goods. */
export function LabelNotices({ sheet, chosen = sheet.labels }: { sheet: ProductLabelSheet; chosen?: readonly ProductLabel[] }) {
  const hidden = new Set(chosen.filter(row => row.productStatus !== "active").map(row => row.productId)).size;
  const missing = sheet.missingIds.length;
  const oneProduct = new Set(sheet.labels.map(row => row.productId)).size === 1;
  return <>
    {sheet.testAddress && <Alert tone="warn" role="alert" title="Đừng dán tem in từ đây lên hàng">
      Đây là bản chạy thử, hoặc địa chỉ cửa hàng đang là địa chỉ thử ({sheet.storeBaseUrl}). Khách quét tem có thể không mở được sản phẩm.
    </Alert>}
    {missing > 0 && <Alert tone="warn">{formatInt(missing)} mục đã chọn không có phân loại đang bán nên không có tem.</Alert>}
    {hidden > 0 && <Alert tone="info">{oneProduct ? "Sản phẩm này" : `${formatInt(hidden)} sản phẩm`} chưa hiện trên web. In tem trước được, khách quét thì chưa xem được cho tới khi đăng bán.</Alert>}
  </>;
}

function LabelPrinter({ productIds, variantIds }: { productIds: readonly string[]; variantIds: readonly string[] }) {
  const { api } = useAdmin();
  const sheet = useQuery({
    queryKey: labelsKey(productIds, variantIds),
    queryFn: ({ signal }) => new ProductsApi(api).labels({ productIds, variantIds }, signal),
    refetchOnWindowFocus: false
  });
  const [pen, setPen] = useState<LabelPen>();
  const [penFailed, setPenFailed] = useState(false);
  const [variantId, setVariantId] = useState(ALL);
  const [size, setSize] = useState<LabelSize>("small");
  const [paper, setPaper] = useState<LabelPaper>("roll");
  const [byStock, setByStock] = useState(false);
  const [copies, setCopies] = useState(1);
  const [skip, setSkip] = useState(0);
  const [showPrice, setShowPrice] = useState(true);
  const [png, setPng] = useState<{ content: LabelContent; size: LabelSize; url: string }>();
  const [progress, setProgress] = useState<{ done: number; total: number }>();
  const [problem, setProblem] = useState("");
  const printing = useRef<AbortController>(null);

  useEffect(() => {
    let active = true;
    createLabelPen(BRAND_MARK_URL).then(made => { if (active) setPen(made); }, () => { if (active) setPenFailed(true); });
    // Closing the dialog stops the drawing.
    return () => { active = false; printing.current?.abort(); };
  }, []);

  const all = useMemo(() => sheet.data?.labels ?? [], [sheet.data]);
  const chosen = useMemo(() => variantId === ALL ? all : all.filter(row => row.variantId === variantId), [all, variantId]);
  const stockKnown = all.length > 0 && all.every(row => row.onHand != null);
  const labels = useMemo(() => chosen.map(row => ({
    content: contentOf(row, showPrice),
    copies: byStock && stockKnown ? Math.max(0, Number(row.onHand)) : copies
  })), [byStock, chosen, copies, showPrice, stockKnown]);
  const perSheet = labelsPerSheet(size).count;
  const job = { labels, size, paper, skip: Math.min(skip, perSheet - 1) };
  const total = countLabels(labels);
  const pages = countPages(job);
  const first = (labels.find(label => label.copies > 0) ?? labels[0])?.content;
  const only = labels.length === 1 ? first : undefined;
  const preview = useMemo(() => pen && first ? svgDataUrl(pen.svg(size, first)) : undefined, [first, pen, size]);

  useEffect(() => {
    if (!pen || !only) return;
    let active = true;
    pen.png(size, only).then(url => { if (active) setPng({ content: only, size, url }); }, () => {});
    return () => { active = false; };
  }, [only, pen, size]);

  async function print() {
    if (!pen || progress) return;
    const controller = new AbortController();
    printing.current = controller;
    setProblem("");
    setProgress({ done: 0, total });
    try {
      const outcome = await printLabels(pen, job, { signal: controller.signal, onProgress: (done, count) => setProgress({ done, total: count }) });
      if (outcome === "blocked") setProblem("Trình duyệt đã chặn cửa sổ in. Hãy cho phép trang này mở cửa sổ mới rồi bấm In lại.");
    } catch {
      setProblem("Không vẽ được tem. Hãy thử lại.");
    } finally {
      setProgress(undefined);
    }
  }

  if (sheet.isPending) return <InlineLoading label="Đang tải nội dung tem…" />;
  if (sheet.isError) return <><FormErrorBanner error={sheet.error} />
    <Button type="button" variant="outline" onClick={() => void sheet.refetch()}>Tải lại</Button></>;
  if (!all.length) return <p>Chưa có phân loại đang bán để in tem.</p>;
  if (penFailed) return <p role="alert">Không tải được phần vẽ mã QR. Hãy đóng hộp này rồi mở lại.</p>;

  const { width, height } = LABEL_SIZES[size];
  const oneProduct = new Set(all.map(row => row.productId)).size === 1;
  const busy = progress !== undefined;
  return <div className="space-y-4">
    <LabelNotices sheet={sheet.data} chosen={chosen} />
    <div className="grid gap-5 sm:grid-cols-[minmax(0,1fr)_232px]">
      <div className="flex min-h-[250px] flex-col items-center justify-center rounded-[var(--radius-lg)] bg-[var(--canvas)] p-5">
        {preview && first ? <figure className="w-full">
          {/* eslint-disable-next-line @next/next/no-img-element -- drawn in the browser for a printable label */}
          <img src={preview} alt={`Mã QR cho ${first.sku}`} className="mx-auto h-auto w-full max-w-[380px] rounded-[var(--radius)] shadow-[var(--shadow-popover)]" />
          <figcaption className="pt-3 text-center text-xs text-[var(--muted)]">
            {labels.length > 1 ? "Tem đầu tiên, các tem khác cùng kiểu" : "Tem in ra đúng như hình"}, cỡ {width} × {height} mm
          </figcaption>
        </figure> : <InlineLoading label="Đang tạo tem QR…" />}
      </div>

      <fieldset disabled={busy} className="min-w-0 space-y-4">
        {oneProduct && all.length > 1 && <FormField id="label-variant" label="Biến thể in tem">
          <Select id="label-variant" value={variantId} disabled={busy} onValueChange={setVariantId}
            options={[{ value: ALL, label: `Tất cả ${all.length} biến thể` }, ...all.map(row => ({ value: row.variantId, label: row.variantName ? `${row.variantName} · ${row.sku}` : row.sku }))]} />
        </FormField>}
        <FormField id="label-size" label="Cỡ tem">
          <Select id="label-size" searchable={false} value={size} disabled={busy} onValueChange={value => setSize(value as LabelSize)}
            options={(Object.keys(LABEL_SIZES) as LabelSize[]).map(id => ({ value: id, label: LABEL_SIZES[id].label }))} />
        </FormField>
        <FormField id="label-paper" label="Giấy in">
          <Select id="label-paper" searchable={false} value={paper} disabled={busy} onValueChange={value => setPaper(value as LabelPaper)}
            options={[{ value: "roll", label: "Cuộn tem, mỗi trang 1 tem" }, { value: "a4", label: `Giấy A4, mỗi tờ ${perSheet} tem` }]} />
        </FormField>
        {paper === "a4" && <Stepper id="label-skip" label="Bỏ trống mấy ô đầu tờ" value={job.skip} min={0} max={perSheet - 1} less="Bớt một ô trống" more="Thêm một ô trống" onChange={setSkip} />}
        {stockKnown && <SwitchField id="label-by-stock" label="Số tem theo tồn kho" description="Mỗi món in đủ số đang có trong kho" checked={byStock} disabled={busy} onChange={setByStock} />}
        {!(byStock && stockKnown) && <Stepper id="label-copies" label={all.length > 1 ? "Số tem mỗi biến thể" : "Số tem cần in"} value={copies} min={1} max={MAX_COPIES} less="Bớt một tem" more="Thêm một tem" onChange={setCopies} />}
        {chosen.some(row => row.priceVnd != null) && <SwitchField id="label-price" label="In giá lên tem" checked={showPrice} disabled={busy} onChange={setShowPrice} />}
      </fieldset>
    </div>

    <div className="space-y-3 border-t border-[var(--border-soft)] pt-4">
      {problem && <p role="alert" className="text-xs text-[var(--bad-fg)]">{problem}</p>}
      <p aria-live="polite" className="text-[13px] text-[var(--muted)]">
        {progress ? `Đang vẽ tem ${formatInt(progress.done)}/${formatInt(progress.total)}…`
          : total === 0 ? "Không có tem nào để in: các món đã chọn đang hết hàng."
            : total > MAX_PRINTED_LABELS ? `${formatInt(total)} tem là quá nhiều cho một lần. Mỗi lần in tối đa ${formatInt(MAX_PRINTED_LABELS)} tem, hãy chọn bớt lại.`
              : `Sẽ in ${formatInt(total)} tem trên ${formatInt(pages)} ${paper === "a4" ? "tờ A4" : "trang tem"}. Muốn lưu PDF thì chọn máy in “Lưu dưới dạng PDF”.`}
      </p>
      <div className="flex flex-wrap gap-2">
        {busy
          ? <Button type="button" variant="outline" onClick={() => printing.current?.abort()}>Hủy in</Button>
          : <Button type="button" variant="primary" disabled={!pen || total === 0 || total > MAX_PRINTED_LABELS} onClick={() => void print()}>
            <Printer size={16} aria-hidden="true" /> In tem
          </Button>}
        {!busy && only && png?.content === only && png.size === size && <a className={cn(buttonClassName({ variant: "outline", size: "md" }))} href={png.url} download={`tem-qr-${only.sku}.png`}>
          <Download size={16} aria-hidden="true" /> Tải PNG
        </a>}
      </div>
    </div>
  </div>;
}

function Stepper({ id, label, value, min, max, less, more, onChange }: {
  id: string; label: string; value: number; min: number; max: number; less: string; more: string; onChange: (value: number) => void;
}) {
  return <div>
    <span id={id} className="text-xs font-medium text-[var(--fg)]">{label}</span>
    <div role="group" aria-labelledby={id} className="mt-1.5 flex items-center gap-2">
      <Button type="button" variant="outline" size="icon" aria-label={less} disabled={value <= min} onClick={() => onChange(value - 1)}><Minus size={14} aria-hidden="true" /></Button>
      <span aria-live="polite" className="w-10 text-center text-sm font-semibold tabular-nums">{value}</span>
      <Button type="button" variant="outline" size="icon" aria-label={more} disabled={value >= max} onClick={() => onChange(value + 1)}><Plus size={14} aria-hidden="true" /></Button>
    </div>
  </div>;
}
