"use client";

import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Download, Printer, QrCode } from "lucide-react";
import { inventoryQrHref, inventoryQrTarget } from "../../lib/inventory-qr";
import { editorKey, ProductsApi, type Variant } from "../../lib/products-api";
import { useAdmin } from "../providers";
import { Button, FormErrorBanner, FormField, InlineLoading, Modal, Select, buttonClassName } from "../ui/index";

export function ProductQrButton({ productId, productName, variant }: {
  productId: string; productName?: string; variant?: Variant;
}) {
  const [open, setOpen] = useState(false);
  return <>
    <Button type="button" variant="outline" size="sm" aria-label={`Tem QR ${variant?.sku ?? productName ?? "sản phẩm"}`} onClick={() => setOpen(true)}>
      <QrCode size={15} aria-hidden="true" /> Tem QR
    </Button>
    <Modal open={open} onOpenChange={setOpen} title="Tem QR cho biến thể" subtitle="Quét tem để mở Điều chỉnh tồn kho cho đúng biến thể." size="lg">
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
  const [image, setImage] = useState<{ href: string; png: string }>();
  const [failedHref, setFailedHref] = useState("");
  const [printError, setPrintError] = useState(false);
  const variants = (variant ? [variant] : product.data?.variants ?? []).filter(row => inventoryQrTarget(productId, row.id));
  const chosen = variants.length === 1 ? variants[0] : variants.find(row => row.id === chosenId);
  const target = inventoryQrTarget(productId, chosen?.id);
  const href = target ? inventoryQrHref(target) : "";
  const secure = typeof window !== "undefined" && window.isSecureContext;

  useEffect(() => {
    if (!href || !secure) return;
    let active = true;
    void import("qrcode").then(({ default: qr }) => qr.toDataURL(new URL(href, window.location.origin).href, {
      width: 512, margin: 4, errorCorrectionLevel: "M"
    })).then(
      png => { if (active) setImage({ href, png }); },
      () => { if (active) setFailedHref(href); }
    );
    return () => { active = false; };
  }, [href, secure]);

  if (!variant && product.isPending) return <InlineLoading label="Đang tải biến thể…" />;
  if (!variant && product.isError) return <><FormErrorBanner error={product.error} />
    <Button type="button" variant="outline" onClick={() => void product.refetch()}>Tải lại</Button></>;
  if (!variants.length) return <p>Chưa có biến thể để tạo tem.</p>;
  if (!secure) return <p role="alert">Mở Admin qua HTTPS để tạo tem QR.</p>;

  const name = product.data?.name ?? productName ?? "";
  const png = image?.href === href ? image.png : undefined;
  const printedName = [name, chosen?.name, chosen?.sku].filter(Boolean).join(" · ");
  return <>
    {variants.length > 1 && <FormField id="inventory-qr-variant" label="Biến thể in tem">
      <Select id="inventory-qr-variant" value={chosenId} placeholder="Chọn biến thể"
        onValueChange={value => { setChosenId(value); setPrintError(false); }}
        options={variants.flatMap(row => row.id ? [{ value: row.id, label: row.name ? `${row.name} · ${row.sku}` : row.sku ?? row.id }] : [])} />
    </FormField>}
    {href && failedHref === href && !png && <p role="alert">Không thể tạo tem QR. Hãy mở lại hộp thoại để thử lại.</p>}
    {href && failedHref !== href && !png && <InlineLoading label="Đang tạo tem QR…" />}
    {png && <>
      <figure>
        {/* eslint-disable-next-line @next/next/no-img-element -- locally generated PNG for a printable label */}
        <img src={png} width={192} height={192} alt={`Mã QR cho ${chosen?.sku ?? "biến thể"}`} />
        <figcaption>{printedName}</figcaption>
      </figure>
      {printError && <p role="alert">Trình duyệt đã chặn cửa sổ in. Hãy tải PNG để in tem.</p>}
      <div className="flex flex-wrap items-center gap-2">
        <a className={buttonClassName({ variant: "outline", size: "sm" })} href={png} download={`tem-qr-${chosen?.sku ?? target?.variantId}.png`}>
          <Download size={16} aria-hidden="true" /> Tải PNG
        </a>
        <Button type="button" onClick={() => setPrintError(!printLabel(png, printedName))}>
          <Printer size={16} aria-hidden="true" /> In tem
        </Button>
      </div>
    </>}
  </>;
}

function printLabel(png: string, name: string): boolean {
  const popup = window.open("", "_blank", "popup,width=460,height=520");
  if (!popup) return false;
  popup.opener = null;
  const { document } = popup;
  document.documentElement.lang = "vi";
  document.title = "Tem QR Trà Tâm Giao";
  const image = document.createElement("img");
  image.alt = "Tem QR điều chỉnh tồn kho";
  image.width = 192;
  image.height = 192;
  image.addEventListener("load", () => popup.print(), { once: true });
  const caption = document.createElement("p");
  caption.textContent = name;
  document.body.replaceChildren(image, caption);
  image.src = png;
  return true;
}
