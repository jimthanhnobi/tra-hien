"use client";

import { useCallback, useMemo, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { BookOpen, PackagePlus, SlidersHorizontal, X } from "lucide-react";
import { InventoryApi, MAX_LOOKUP_LINES, inventoryStockKey, type VariantLookupItem } from "../../lib/inventory-api";
import { formatInt, type InventoryPermissions } from "../../lib/inventory-forms";
import { inventoryQrHref } from "../../lib/inventory-qr";
import { encodeVariantCode } from "../../lib/product-qr";
import { useAdmin } from "../providers";
import { Alert, Button, CopyableText, FormErrorBanner, INVENTORY_AVAILABILITY_BADGE, PanelLoading, SectionCard, SectionCardBody, StatusBadge, buttonClassName } from "../ui/index";
import { GoodsEntry, type GoodsListTarget } from "./goods-entry";
import { goodsName } from "./goods-identity";

const chosenKey = ["inventory-chosen"] as const;

/** Kept in memory for a while, so going to a ledger or an adjustment and back shows the same goods. */
export function useChosenStock() {
  const { queries } = useAdmin();
  const [ids, setIds] = useState<readonly string[]>(() => queries.getQueryData<readonly string[]>(chosenKey) ?? []);
  const change = useCallback((next: readonly string[]) => {
    queries.setQueryDefaults(chosenKey, { gcTime: 10 * 60_000 });
    queries.setQueryData(chosenKey, next);
    setIds(next);
  }, [queries]);
  return [ids, change] as const;
}

/** Exactly the goods that were scanned or pasted, newest first, with the way to their ledger and adjustment. */
export function ChosenStock({ ids, onChange, onClose, perms, canAdjust }: {
  ids: readonly string[]; onChange: (ids: readonly string[]) => void; onClose: () => void; perms: InventoryPermissions; canAdjust: boolean;
}) {
  const { api: admin } = useAdmin();
  const api = useMemo(() => new InventoryApi(admin), [admin]);
  const stock = useQuery({
    queryKey: [...inventoryStockKey, "chosen", ids],
    // The label address names the variant itself, whatever its SKU is by now.
    queryFn: async ({ signal }) => (await api.lookup(ids.map(id => `https://shop/q/${encodeVariantCode(id)}`), signal)).flatMap(line => line.match ? [line.match] : []),
    enabled: ids.length > 0,
    placeholderData: previous => previous,
    refetchOnWindowFocus: false
  });

  function add(items: readonly VariantLookupItem[]) {
    const added = [...new Set(items.map(item => item.variantId))].reverse();
    onChange([...added, ...ids.filter(id => !added.includes(id))].slice(0, MAX_LOOKUP_LINES));
  }
  const list: GoodsListTarget = {
    title: "Tìm nhiều món trong kho",
    columns: {},
    submitLabel: count => `Xem ${formatInt(count)} món`,
    refuse: goods => new Set([...ids, ...goods.map(({ item }) => item.variantId)]).size > MAX_LOOKUP_LINES
      ? `Mỗi lần xem tối đa ${MAX_LOOKUP_LINES} món. Hãy bấm Xem cả kho để làm lại từ đầu.` : undefined,
    onAdd: goods => {
      add(goods.map(({ item }) => item).reverse());
      return { saved: goods.map(({ item }) => item.variantId) };
    }
  };
  const rows = stock.data?.filter(row => ids.includes(row.variantId)) ?? [];

  return <SectionCard aria-label="Tìm theo tem hoặc danh sách">
    <SectionCardBody className="space-y-4">
      <GoodsEntry autoFocus onAdd={add} list={list} describe={() => ({ text: "Đã đưa vào danh sách bên dưới." })} />
      {ids.length === 0 ? <Button variant="ghost" size="sm" onClick={onClose}><X size={13} aria-hidden="true" /> Đóng phần tìm</Button> : <>
        <Alert tone="info" role="status" action={<Button size="sm" onClick={onClose}>Xem cả kho</Button>}>Đang xem {formatInt(ids.length)} món đã quét hoặc dán.</Alert>
        {stock.isError && <FormErrorBanner error={stock.error} onReload={() => void stock.refetch()} reloadLabel="Tải lại" />}
        {stock.isPending && <PanelLoading label="Đang tải tồn kho của các món…" rows={3} />}
        {rows.length > 0 && <ol className="m-0 list-none divide-y divide-[var(--border-soft)] rounded-[var(--radius)] border border-[var(--border)] p-0" aria-label="Các món đã tìm">
          {rows.map((item, index) => {
            const badge = INVENTORY_AVAILABILITY_BADGE[item.availability] ?? INVENTORY_AVAILABILITY_BADGE.in_stock;
            return <li key={item.variantId} className="flex flex-col gap-2.5 px-3 py-3 md:flex-row md:items-center md:gap-4">
              <div className="flex min-w-0 flex-1 items-start gap-2.5">
                <span className="mt-0.5 min-w-6 shrink-0 text-center text-[12px] font-medium tabular-nums text-[var(--muted)]">{index + 1}</span>
                <div className="min-w-0 flex-1 space-y-1">
                  <CopyableText variant="inline-hover" value={goodsName(item)} label="tên sản phẩm" textClassName="text-[13.5px] font-medium text-[var(--fg)]" />
                  <div className="flex flex-wrap items-center gap-1.5"><CopyableText variant="code-badge" size="xs" value={item.sku} label="SKU" /><StatusBadge label={badge.label} tone={badge.tone} /></div>
                </div>
              </div>
              {item.onHand != null && <dl className="m-0 grid shrink-0 grid-cols-3 gap-4 text-[12px] tabular-nums">
                {([["Tồn kho", item.onHand], ["Đang giữ", item.reserved], ["Khả dụng", item.available]] as const).map(([name, value]) =>
                  <div key={name}><dt className="text-[var(--muted)]">{name}</dt><dd className="m-0 text-[14px] font-semibold text-[var(--fg)]">{formatInt(value)}</dd></div>)}
              </dl>}
              <div className="flex shrink-0 flex-wrap gap-1.5">
                {canAdjust && <Link href={inventoryQrHref(item)} aria-label={`Điều chỉnh ${item.sku}`} className={buttonClassName({ size: "sm" })}><SlidersHorizontal size={13} aria-hidden="true" /> Điều chỉnh</Link>}
                {perms.canViewMovements && <Link href={`/inventory/${item.variantId}/movements`} aria-label={`Xem sổ kho ${item.sku}`} className={buttonClassName({ size: "sm" })}><BookOpen size={13} aria-hidden="true" /> Sổ kho</Link>}
                {perms.canUseReceipts && <Link href={`/inventory/receipts/new?variantId=${item.variantId}`} aria-label={`Nhập thêm ${item.sku}`} className={buttonClassName({ size: "sm" })}><PackagePlus size={13} aria-hidden="true" /> Nhập thêm</Link>}
                <Button variant="ghost" size="icon-sm" aria-label={`Bỏ ${item.sku} khỏi danh sách`} title="Bỏ khỏi danh sách" onClick={() => onChange(ids.filter(id => id !== item.variantId))}><X size={14} aria-hidden="true" /></Button>
              </div>
            </li>;
          })}
        </ol>}
        {stock.isSuccess && !stock.isPlaceholderData && rows.length < ids.length && <p className="text-[12.5px] text-[var(--muted)]">{formatInt(ids.length - rows.length)} món không còn trong hệ thống.</p>}
      </>}
    </SectionCardBody>
  </SectionCard>;
}
