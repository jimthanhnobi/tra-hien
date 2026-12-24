"use client";

import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Download, Minus, Plus, Printer, QrCode } from "lucide-react";
import { cn } from "../../lib/cn";
import { inventoryQrHref, inventoryQrTarget } from "../../lib/inventory-qr";
import { editorKey, ProductsApi, type Variant } from "../../lib/products-api";
import { LABEL_SIZES, drawLabel, type LabelSize } from "../../lib/qr-label";
import { BRAND_MARK_URL } from "../shell/brand-mark";
import { useAdmin } from "../providers";
import { Button, FormErrorBanner, FormField, InlineLoading, Modal, Select, SwitchField, buttonClassName } from "../ui/index";
import { formatVndCompact } from "./product-list-helpers";

const MAX_COPIES = 100;

export function ProductQrButton({ productId, productName, variant, compact = false }: {
  productId: string; productName?: string; variant?: Variant;
  /** Icon only, for table rows. */
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return <>
    <Button type="button" variant="outline" size={compact ? "icon-sm" : "sm"} title="Tem QR" aria-label={`Tem QR ${variant?.sku ?? productName ?? "sản phẩm"}`} onClick={() => setOpen(true)}>
      <QrCode size={15} aria-hidden="true" />{!compact && " Tem QR"}
    </Button>
    <Modal open={open} onOpenChange={setOpen} title="Tem QR cho biến thể" subtitle="Dán lên hộp hoặc kệ. Quét tem để mở đúng sản phẩm và chỉnh tồn kho." size="xl">
      {open && <QrLabel productId={productId} productName={productName} variant={variant} />}
    </Modal>
  </>;
}

function QrLabel({ productId, productName, variant }: {
  productId: string; productName?: string; variant?: Variant;
}) {
  const { api } = useAdmin();
  const product = useQuery({
    queryKey: editorKey(productId),
    queryFn: ({ signal }) => new ProductsApi(api).get(productId, signal),
    enabled: !variant
  });
  const [chosenId, setChosenId] = useState("");
  const [size, setSize] = useState<LabelSize>("small");
  const [showPrice, setShowPrice] = useState(true);
  const [copies, setCopies] = useState(1);
  const [image, setImage] = useState<{ key: string; png: string }>();
  const [failedKey, setFailedKey] = useState("");
  const [printError, setPrintError] = useState(false);
  const variants = (variant ? [variant] : product.data?.variants ?? []).filter(row => inventoryQrTarget(productId, row.id));
  const chosen = variants.length === 1 ? variants[0] : variants.find(row => row.id === chosenId);
  const target = inventoryQrTarget(productId, chosen?.id);
  const href = target ? inventoryQrHref(target) : "";
  const secure = typeof window !== "undefined" && window.isSecureContext;

  const name = product.data?.name ?? productName ?? "";
  const variantName = chosen?.name ?? "";
  const sku = chosen?.sku ?? "";
  const price = chosen?.priceVnd == null ? "" : formatVndCompact(Number(chosen.priceVnd));
  const key = href ? JSON.stringify([href, size, name, variantName, sku, showPrice ? price : ""]) : "";

  useEffect(() => {
    if (!key || !secure) return;
    let active = true;
    const [link, labelSize, labelName, labelVariant, labelSku, labelPrice] = JSON.parse(key) as [string, LabelSize, string, string, string, string];
    void import("qrcode")
      .then(({ default: qr }) => qr.toDataURL(new URL(link, window.location.origin).href, { width: 1024, margin: 2, errorCorrectionLevel: "M" }))
      .then(png => drawLabel(png, BRAND_MARK_URL, labelSize, { name: labelName, variant: labelVariant, sku: labelSku, price: labelPrice }))
      .then(
        png => { if (active) setImage({ key, png }); },
        () => { if (active) setFailedKey(key); }
      );
    return () => { active = false; };
  }, [key, secure]);

  if (!variant && product.isPending) return <InlineLoading label="Đang tải biến thể…" />;
  if (!variant && product.isError) return <><FormErrorBanner error={product.error} />
    <Button type="button" variant="outline" onClick={() => void product.refetch()}>Tải lại</Button></>;
  if (!variants.length) return <p>Chưa có biến thể để tạo tem.</p>;
  if (!secure) return <p role="alert">Mở Admin qua HTTPS để tạo tem QR.</p>;

  // While a changed option is being redrawn, keep the previous picture of the same product on screen.
  const shown = image && href && image.key.startsWith(JSON.stringify([href]).slice(0, -1)) ? image.png : undefined;
  const ready = image?.key === key;
  const { width, height } = LABEL_SIZES[size];
  return (
    <div className="grid gap-5 sm:grid-cols-[minmax(0,1fr)_216px]">
      <div className="flex min-h-[250px] flex-col items-center justify-center rounded-[var(--radius-lg)] bg-[var(--canvas)] p-5">
        {!href && <p className="text-[13px] text-[var(--muted)]">Chọn biến thể để xem tem.</p>}
        {href && failedKey === key && <p role="alert" className="text-[13px] text-[var(--bad-fg)]">Không thể tạo tem QR. Hãy mở lại hộp thoại để thử lại.</p>}
        {href && failedKey !== key && !shown && <InlineLoading label="Đang tạo tem QR…" />}
        {shown && <figure className="w-full">
          {/* eslint-disable-next-line @next/next/no-img-element -- locally generated PNG for a printable label */}
          <img src={shown} alt={`Mã QR cho ${chosen?.sku ?? "biến thể"}`}
            className={cn("mx-auto h-auto w-full max-w-[380px] rounded-[var(--radius)] shadow-[var(--shadow-popover)] transition-opacity", !ready && "opacity-60")} />
          <figcaption className="pt-3 text-center text-xs text-[var(--muted)]">Tem in ra đúng như hình, cỡ {width} × {height} mm</figcaption>
        </figure>}
      </div>

      <div className="space-y-4">
        {variants.length > 1 && <FormField id="inventory-qr-variant" label="Biến thể in tem">
          <Select id="inventory-qr-variant" value={chosenId} placeholder="Chọn biến thể"
            onValueChange={value => { setChosenId(value); setPrintError(false); }}
            options={variants.flatMap(row => row.id ? [{ value: row.id, label: row.name ? `${row.name} · ${row.sku}` : row.sku ?? row.id }] : [])} />
        </FormField>}
        <FormField id="inventory-qr-size" label="Cỡ tem">
          <Select id="inventory-qr-size" searchable={false} value={size} onValueChange={value => setSize(value as LabelSize)}
            options={(Object.keys(LABEL_SIZES) as LabelSize[]).map(id => ({ value: id, label: LABEL_SIZES[id].label }))} />
        </FormField>
        {price && <SwitchField id="inventory-qr-price" label="In giá lên tem" checked={showPrice} onChange={setShowPrice} />}
        <div>
          <span id="inventory-qr-copies" className="text-xs font-medium text-[var(--fg)]">Số tem cần in</span>
          <div role="group" aria-labelledby="inventory-qr-copies" className="mt-1.5 flex items-center gap-2">
            <Button type="button" variant="outline" size="icon" aria-label="Bớt một tem" disabled={copies <= 1} onClick={() => setCopies(value => value - 1)}><Minus size={14} aria-hidden="true" /></Button>
            <span aria-live="polite" className="w-10 text-center text-sm font-semibold tabular-nums">{copies}</span>
            <Button type="button" variant="outline" size="icon" aria-label="Thêm một tem" disabled={copies >= MAX_COPIES} onClick={() => setCopies(value => value + 1)}><Plus size={14} aria-hidden="true" /></Button>
          </div>
        </div>
        {printError && <p role="alert" className="text-xs text-[var(--bad-fg)]">Trình duyệt đã chặn cửa sổ in. Hãy tải PNG để in tem.</p>}
        {shown && image && <div className="space-y-2 border-t border-[var(--border-soft)] pt-4">
          <Button type="button" variant="primary" className="w-full" disabled={!ready} onClick={() => setPrintError(!printLabels(image.png, copies, width, height))}>
            <Printer size={16} aria-hidden="true" /> In tem
          </Button>
          <a className={cn(buttonClassName({ variant: "outline", size: "md" }), "w-full")} href={image.png} download={`tem-qr-${chosen?.sku ?? target?.variantId}.png`}>
            <Download size={16} aria-hidden="true" /> Tải PNG
          </a>
        </div>}
      </div>
    </div>
  );
}

function printLabels(png: string, copies: number, width: number, height: number): boolean {
  const popup = window.open("", "_blank", "popup,width=560,height=620");
  if (!popup) return false;
  popup.opener = null;
  const { document } = popup;
  document.documentElement.lang = "vi";
  document.title = "Tem QR Trà Tâm Giao";
  // One label per page of exactly the label size, so a label printer needs no scaling.
  const style = document.createElement("style");
  style.textContent = `@page{size:${width}mm ${height}mm;margin:0}body{margin:0}img{display:block;width:${width}mm;height:${height}mm;break-after:page}img:last-child{break-after:auto}`;
  document.head.append(style);
  const images = Array.from({ length: copies }, () => {
    const image = document.createElement("img");
    image.alt = "Tem QR điều chỉnh tồn kho";
    image.src = png;
    return image;
  });
  document.body.replaceChildren(...images);
  void Promise.allSettled(images.map(image => image.decode())).then(() => popup.print());
  return true;
}
