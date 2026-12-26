"use client";

import Link from "next/link";
import { Loader2, RefreshCw } from "lucide-react";
import { cn } from "../../lib/cn";
import {
  SEO_BANDS,
  seoBand,
  seoIssuePoints,
  type ProductInsight,
  type ProductSeoInsight,
  type ProductSeoTotals
} from "../../lib/product-insights";
import { productRoute, type ProductListRow } from "../../lib/products-api";
import { Badge, Button, Modal, buttonClassName } from "../ui/index";
import { formatProductPrice, formatShortDate, formatVndCompact } from "./product-list-helpers";

const count = new Intl.NumberFormat("vi-VN");
const time = new Intl.DateTimeFormat("vi-VN", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" });
const BAND_DOT = { ok: "bg-[var(--ok)]", warn: "bg-[var(--warn)]", bad: "bg-[var(--bad)]" } as const;

export function ListPriceCell({ row, insight }: { row: ProductListRow; insight?: ProductInsight }) {
  const price = insight?.price;
  if (!price) return <PriceMissing row={row} />;
  const discounted = Number(price.discountPercent) > 0;
  return (
    <span className={cn("whitespace-nowrap text-[13px] tabular-nums", discounted ? "text-[var(--muted)] line-through" : "text-[var(--fg-2)]")}>
      {formatVndCompact(Number(price.listPriceVnd))}
    </span>
  );
}

export function SalePriceCell({ row, insight }: { row: ProductListRow; insight?: ProductInsight }) {
  const price = insight?.price;
  if (!price) return <PriceMissing row={row} strong />;
  const percent = Number(price.discountPercent);
  const title = percent > 0 && price.saleEndsAt
    ? `Giảm ${percent}% đến ${formatShortDate(price.saleEndsAt)}`
    : price.nextSaleStartsAt ? `Đã đặt lịch giảm giá, bắt đầu từ ${formatShortDate(price.nextSaleStartsAt)}. Hiện vẫn bán giá này.` : undefined;
  return (
    // Notes stand left of the price, so every price in the column ends at the same edge and line.
    // On a laptop they go under it: the width they took pushed the row buttons off the screen.
    <span className="inline-flex items-center justify-end gap-x-1.5 gap-y-0.5 whitespace-nowrap tabular-nums md:max-[1439px]:flex-col-reverse md:max-[1439px]:items-end" title={title}>
      {percent > 0 && <Badge tone="bad" className="px-1.5 py-0 text-[11px]">−{percent}%</Badge>}
      {percent === 0 && price.nextSaleStartsAt && (
        <span className="rounded-[var(--radius-sm)] bg-[var(--info-bg)] px-1.5 py-0.5 text-center text-[10.5px] font-medium leading-[13px] text-[var(--info-fg)]">
          Giảm từ<br />{formatShortDate(price.nextSaleStartsAt).slice(0, 5)}
        </span>
      )}
      <span className="text-[13px] font-semibold text-[var(--fg)]">{formatVndCompact(Number(price.salePriceVnd))}</span>
    </span>
  );
}

function PriceMissing({ row, strong = false }: { row: ProductListRow; strong?: boolean }) {
  const label = formatProductPrice(row);
  return (
    <span className={cn("whitespace-nowrap tabular-nums", label === "Chưa định giá" ? "text-xs italic text-[var(--faint)]" : cn("text-[13px]", strong && "font-semibold"))}>
      {label}
    </span>
  );
}

const STOCK_LABEL: Readonly<Record<string, { text: string; className: string; dot: string }>> = {
  out: { text: "Hết hàng", className: "text-[var(--bad-fg)]", dot: "bg-[var(--bad)]" },
  low: { text: "Sắp hết", className: "text-[var(--warn-fg)]", dot: "bg-[var(--warn)]" },
  in: { text: "Còn hàng", className: "text-[var(--fg-2)]", dot: "bg-[var(--ok)]" }
};

export function StockCell({ insight, loading, allowed }: { insight?: ProductInsight; loading: boolean; allowed: boolean }) {
  if (!allowed) return <span title="Cần quyền xem kho để xem số tồn" className="text-[var(--faint)]">—</span>;
  if (!insight && loading) return <Loader2 size={13} className="ml-auto animate-spin text-[var(--faint)]" aria-label="Đang tải tồn kho" />;
  const stock = insight?.stock;
  if (!stock) return <span title="Sản phẩm chưa có phân loại đang bán nên chưa có tồn kho" className="text-[var(--faint)]">—</span>;
  const meta = STOCK_LABEL[stock.level] ?? STOCK_LABEL.in!;
  const parts = [meta.text];
  if (stock.available != null) {
    parts.push(`bán được ${count.format(Number(stock.available))}`);
    if (Number(stock.reserved) > 0) parts.push(`đang giữ cho đơn ${count.format(Number(stock.reserved))}`);
    if (Number(stock.lowStockThreshold) > 0) parts.push(`báo sắp hết khi còn ${count.format(Number(stock.lowStockThreshold))}`);
  }
  return (
    <span title={parts.join(" · ")} className={cn("inline-flex items-center justify-end gap-1.5 whitespace-nowrap text-[13px] font-semibold tabular-nums", meta.className)}>
      <span aria-hidden="true" className={cn("h-1.5 w-1.5 rounded-full", meta.dot)} />
      {stock.available == null ? meta.text : count.format(Math.max(0, Number(stock.available)))}
      {stock.available != null && <span className="sr-only">, {meta.text}</span>}
    </span>
  );
}

export function SeoScoreCell({ row, insight, onOpen }: { row: ProductListRow; insight?: ProductInsight; onOpen: (row: ProductListRow, seo: ProductSeoInsight) => void }) {
  const seo = insight?.seo;
  if (!seo) {
    const label = row.status === "draft" ? "Chưa bán" : row.status === "archived" ? "Ngừng bán" : insight ? "Chưa chấm" : "…";
    return <span title={row.status === "active" ? (insight ? "Chưa có điểm: bấm Chấm lại, hoặc chờ lượt chấm ban đêm" : "Đang tải điểm") : "Chỉ chấm sản phẩm đang bán, vì Google không thấy các sản phẩm khác"} className="text-[11.5px] text-[var(--faint)]">{label}</span>;
  }
  const band = seoBand(seo.grade);
  return (
    <button
      type="button"
      onClick={() => onOpen(row, seo)}
      aria-label={`Điểm SEO ${seo.score}, ${band.label}. Xem cần sửa gì cho ${row.name ?? "sản phẩm"}`}
      title={`${band.label}${seo.issues.length ? `: ${seo.issues.length} điểm cần sửa` : ""}${seo.stale ? " (điểm cũ, sản phẩm vừa được sửa)" : ""}`}
      className="rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)]"
    >
      <Badge tone={band.tone} showDot className={cn("px-2 tabular-nums hover:underline", seo.stale && "opacity-60")}>{seo.score}</Badge>
    </button>
  );
}

export function SeoLegend({ totals, stale, rescoring, onRescore }: { totals?: ProductSeoTotals; stale: boolean; rescoring: boolean; onRescore: () => void }) {
  const counts = { good: totals?.good, needs_improvement: totals?.needsImprovement, poor: totals?.poor };
  return (
    <section aria-label="Chú thích điểm SEO" className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--bg)] px-4 py-2.5 text-xs text-[var(--muted)]">
      <span className="font-semibold text-[var(--fg)]">
        Điểm SEO{totals ? ` · trung bình ${String(totals.average).replace(".", ",")}/100` : ""}
      </span>
      {SEO_BANDS.map((band) => (
        <span key={band.id} className="inline-flex items-center gap-1.5">
          <span aria-hidden="true" className={cn("h-2.5 w-2.5 rounded-full", BAND_DOT[band.tone])} />
          <span className="font-medium tabular-nums text-[var(--fg)]">{band.range}</span>
          <span>{band.label}{counts[band.id] != null ? ` (${count.format(Number(counts[band.id]))})` : ""}</span>
        </span>
      ))}
      <span title="Mỗi lỗi trừ 20 điểm, mỗi nhắc nhở trừ 8 điểm">Bấm vào điểm để xem cần sửa gì.</span>
      <span className="ml-auto inline-flex items-center gap-2">
        <Button variant="outline" size="sm" disabled={rescoring} onClick={onRescore} title={totals ? `Chấm lần cuối lúc ${time.format(new Date(totals.ranAt))}` : undefined}>
          <RefreshCw size={13} aria-hidden="true" className={cn(rescoring && "animate-spin")} />
          <span>{rescoring ? "Đang chấm…" : stale ? "Chấm lại (có sửa mới)" : "Chấm lại"}</span>
        </Button>
      </span>
    </section>
  );
}

export function SeoDetailModal({ selected, onClose }: { selected: { row: ProductListRow; seo: ProductSeoInsight } | null; onClose: () => void }) {
  const band = selected ? seoBand(selected.seo.grade) : null;
  return (
    <Modal open={selected !== null} onOpenChange={(open) => { if (!open) onClose(); }} title="Điểm SEO của sản phẩm" subtitle={selected?.row.name} size="md">
      {selected && band && (
        <div className="space-y-4">
          <div className="flex items-center gap-3">
            <span className="text-3xl font-bold tabular-nums text-[var(--fg)]">{selected.seo.score}<span className="text-sm font-medium text-[var(--muted)]">/100</span></span>
            <Badge tone={band.tone} showDot>{band.label}</Badge>
          </div>
          {selected.seo.issues.length === 0 ? (
            <p className="text-[13px] text-[var(--fg-2)]">Không có điểm nào cần sửa.</p>
          ) : (
            <ul className="divide-y divide-[var(--border-soft)] rounded-[var(--radius)] border border-[var(--border-soft)]">
              {selected.seo.issues.map((issue, index) => (
                <li key={`${issue.code}-${index}`} className="flex items-start gap-3 px-3 py-2.5">
                  <Badge tone={issue.level === "error" ? "bad" : "warn"} className="mt-0.5 shrink-0 tabular-nums">−{seoIssuePoints(issue.level)}</Badge>
                  <div className="min-w-0 text-[13px]">
                    <p className="font-medium text-[var(--fg)]">{issue.label}</p>
                    {issue.detail && <p className="mt-0.5 break-words text-xs leading-5 text-[var(--muted)]">{issue.detail}</p>}
                  </div>
                </li>
              ))}
            </ul>
          )}
          <Link href={`${productRoute}/${selected.row.id}#section-seo`} className={buttonClassName({ variant: "primary", size: "md" })}>Mở sản phẩm để sửa</Link>
        </div>
      )}
    </Modal>
  );
}
