"use client";

import { useMemo, useState } from "react";
import { QrCode } from "lucide-react";
import type { Variant } from "../../lib/products-api";
import { Button } from "../ui/index";
import { ProductLabelsDialog } from "./product-labels";

export function ProductQrButton({ productId, productName, variant, compact = false }: {
  productId: string; productName?: string; variant?: Variant;
  /** Icon only, for table rows. */
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const variantId = variant?.id;
  const ids = useMemo(() => variantId ? { variantIds: [variantId] } : { productIds: [productId] }, [productId, variantId]);
  return <>
    <Button type="button" variant="outline" size={compact ? "icon-sm" : "sm"} title="Tem QR" aria-label={`Tem QR ${variant?.sku ?? productName ?? "sản phẩm"}`} onClick={() => setOpen(true)}>
      <QrCode size={15} aria-hidden="true" />{!compact && " Tem QR"}
    </Button>
    <ProductLabelsDialog open={open} onOpenChange={setOpen} title="Tem QR cho biến thể" {...ids} />
  </>;
}
