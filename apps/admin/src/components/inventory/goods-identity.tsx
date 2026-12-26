"use client";

import type { VariantLookupItem } from "../../lib/inventory-api";
import { formatInt } from "../../lib/inventory-forms";
import { INVENTORY_AVAILABILITY_BADGE, PRODUCT_STATUS_BADGE, StatusBadge } from "../ui/index";

export const goodsName = (item: Pick<VariantLookupItem, "productName" | "variantName">) =>
  item.variantName ? `${item.productName} · ${item.variantName}` : item.productName;

/** Name, code and stock in plain text, for use inside a button or a list option. */
export function GoodsText({ item }: { item: VariantLookupItem }) {
  const selling = item.productStatus === "active" && item.variantStatus === "active";
  const stock = INVENTORY_AVAILABILITY_BADGE[item.availability];
  const status = selling ? undefined : item.productStatus === "active" ? PRODUCT_STATUS_BADGE.archived : PRODUCT_STATUS_BADGE[item.productStatus];
  return <span className="block min-w-0 text-left">
    <span className="block break-words text-[13.5px] font-medium leading-5 text-[var(--fg)]">{goodsName(item)}</span>
    <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] leading-5 text-[var(--muted)]">
      <span className="break-all font-mono">{item.sku}</span>
      {item.onHand != null ? <span className="tabular-nums">Tồn {formatInt(item.onHand)}</span> : stock && <StatusBadge label={stock.label} tone={stock.tone} />}
      {item.isUniquePiece && <span>Độc bản</span>}
      {status && <StatusBadge label={status.label} tone={status.tone} />}
    </span>
  </span>;
}
