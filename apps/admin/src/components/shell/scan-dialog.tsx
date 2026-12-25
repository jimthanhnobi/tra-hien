"use client";

import { useState } from "react";
import Link from "next/link";
import { BookOpen, ExternalLink, PackagePlus, PackageSearch, PencilLine, SlidersHorizontal } from "lucide-react";
import type { VariantLookupItem } from "../../lib/inventory-api";
import { formatInt, inventoryPermissions } from "../../lib/inventory-forms";
import { inventoryQrHref } from "../../lib/inventory-qr";
import { encodeVariantCode } from "../../lib/product-qr";
import { resolveStorePublicBaseUrl } from "../../lib/store-url";
import { GoodsEntry } from "../inventory/goods-entry";
import { GoodsText } from "../inventory/goods-identity";
import { Modal, buttonClassName } from "../ui/index";

/** Scan from any page, then go on with what the staff member may do. The page behind keeps what was typed in it. */
export function ScanDialog({ permissions, onClose }: { permissions: readonly string[]; onClose: () => void }) {
  const [item, setItem] = useState<VariantLookupItem | null>(null);
  const perms = inventoryPermissions(permissions);
  const actions = item ? [
    ...(perms.canAdjust && perms.canReadCatalog ? [{ href: inventoryQrHref(item), label: "Điều chỉnh tồn", icon: SlidersHorizontal }] : []),
    { href: `/inventory?productId=${item.productId}`, label: "Xem tồn kho", icon: PackageSearch },
    ...(perms.canViewMovements ? [{ href: `/inventory/${item.variantId}/movements`, label: "Lịch sử kho", icon: BookOpen }] : []),
    ...(perms.canUseReceipts ? [{ href: `/inventory/receipts/new?variantId=${item.variantId}`, label: "Nhập thêm", icon: PackagePlus }] : []),
    ...(perms.canReadCatalog ? [{ href: `/catalog/products/${item.productId}`, label: permissions.includes("catalog.write") ? "Sửa sản phẩm" : "Xem sản phẩm", icon: PencilLine }] : [])
  ] : [];
  const selling = item?.productStatus === "active" && item.variantStatus === "active";

  return <Modal open onOpenChange={open => { if (!open) onClose(); }} title="Quét mã" size="lg" subtitle="Quét tem, gõ mã hoặc tên để mở nhanh một sản phẩm.">
    <div className="space-y-4">
      <GoodsEntry autoFocus cameraOnce cameraFirst onAdd={items => setItem(items[items.length - 1])} describe={() => ({ text: "Chọn việc cần làm bên dưới." })} />
      {item && <section aria-label="Sản phẩm vừa quét" className="space-y-3 rounded-[var(--radius)] border border-[var(--border)] p-3.5">
        <GoodsText item={item} />
        {item.onHand != null && <p className="text-[13px] tabular-nums text-[var(--fg-2)]">Đang giữ {formatInt(item.reserved)} · Khả dụng {formatInt(item.available)}</p>}
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {actions.map(({ href, label, icon: Icon }) => <Link key={label} href={href} onClick={onClose} className={buttonClassName({ size: "lg" })}><Icon size={15} aria-hidden="true" /> {label}</Link>)}
          {selling && <a href={`${resolveStorePublicBaseUrl()}/q/${encodeVariantCode(item.variantId)}`} target="_blank" rel="noopener" className={buttonClassName({ size: "lg" })}><ExternalLink size={15} aria-hidden="true" /> Xem trang khách thấy</a>}
        </div>
        {!selling && <p className="text-[12.5px] text-[var(--muted)]">Món này chưa bán trên web nên khách chưa xem được.</p>}
      </section>}
    </div>
  </Modal>;
}
