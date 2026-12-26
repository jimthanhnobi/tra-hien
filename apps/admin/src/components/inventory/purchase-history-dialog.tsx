"use client";

import { useMemo, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { formatCny, formatRate } from "../../lib/cny";
import { InventoryApi, inventoryPurchasesKey, type PurchaseHistoryItem } from "../../lib/inventory-api";
import { formatCostVnd, formatInt, formatVnDateTime } from "../../lib/inventory-forms";
import { useAdmin } from "../providers";
import { Button, EmptyState, FormErrorBanner, Modal, PanelLoading } from "../ui/index";

const PAGE_SIZE = 20;

/** "100 tệ × 3.650", or nothing for a purchase priced in đồng. */
export function yuanPrice(cny: number | string | null | undefined, rate: number | string | null | undefined): string | null {
  return cny == null || rate == null ? null : `${formatCny(cny)} × ${formatRate(rate)}`;
}

function Purchase({ item }: { item: PurchaseHistoryItem }) {
  const corrected = item.correctedUnitCostVnd != null;
  const yuan = yuanPrice(item.unitCostCny, item.exchangeRate);
  const correctedYuan = yuanPrice(item.correctedUnitCostCny, item.correctedExchangeRate);
  return (
    <li className="grid gap-x-4 gap-y-1 px-4 py-3 text-[13px] sm:grid-cols-[minmax(0,1fr)_auto]">
      <div className="min-w-0 space-y-0.5">
        <p className="m-0 font-medium tabular-nums text-[var(--fg)]">{formatVnDateTime(item.occurredAt)}</p>
        <p className="m-0 break-words text-[12.5px] text-[var(--muted)]">
          {item.receiptCode ? `Phiếu ${item.receiptCode}` : "Tồn đầu kỳ nhập từ tệp"}
          {item.supplierName ? ` · ${item.supplierName}` : ""}
        </p>
      </div>
      <div className="space-y-0.5 tabular-nums sm:text-right">
        <p className="m-0 text-[var(--fg)]">
          {formatInt(item.quantity)} cái ×{" "}
          <strong className={corrected ? "font-normal text-[var(--muted)] line-through" : "font-semibold"}>
            {formatCostVnd(item.unitCostVnd)}
          </strong>
        </p>
        {yuan && <p className="m-0 text-[12.5px] text-[var(--muted)]">{yuan}</p>}
        {corrected && (
          <p className="m-0 text-[12.5px] text-[var(--fg-2)]">
            Đã sửa thành <strong className="font-semibold">{formatCostVnd(item.correctedUnitCostVnd)}</strong>
            {correctedYuan ? ` (${correctedYuan})` : ""}
          </p>
        )}
      </div>
    </li>
  );
}

export function PurchaseHistoryDialog({ variantId, title, onClose }: {
  variantId: string;
  title: string;
  onClose: () => void;
}) {
  const { api: admin } = useAdmin();
  const api = useMemo(() => new InventoryApi(admin), [admin]);
  const [page, setPage] = useState(1);
  const history = useQuery({
    queryKey: [...inventoryPurchasesKey(variantId), page],
    queryFn: ({ signal }) => api.listPurchases(variantId, { page, pageSize: PAGE_SIZE }, signal),
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: false
  });
  const total = Number(history.data?.totalItems ?? 0);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <Modal
      open
      onOpenChange={open => {
        if (!open) onClose();
      }}
      size="lg"
      title="Lịch sử giá nhập"
      subtitle={title}
      footer={
        <>
          {pages > 1 && (
            <div className="mr-auto flex items-center gap-2 text-[12.5px] tabular-nums text-[var(--muted)]">
              <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Mới hơn</Button>
              <span>Trang {page}/{pages}</span>
              <Button variant="outline" size="sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>Cũ hơn</Button>
            </div>
          )}
          <Button variant="outline" size="md" onClick={onClose}>Đóng</Button>
        </>
      }
    >
      {history.isError && <FormErrorBanner error={history.error} onReload={() => void history.refetch()} reloadLabel="Thử tải lại" />}
      {history.isPending && <PanelLoading label="Đang tải lịch sử giá nhập…" rows={3} />}
      {history.data && total === 0 && (
        <EmptyState title="Chưa nhập lần nào" description="Giá nhập hiện ở đây sau khi chốt phiếu nhập có sản phẩm này." />
      )}
      {history.data && total > 0 && (
        <ul
          aria-label="Các lần nhập, mới nhất trước"
          className="m-0 list-none divide-y divide-[var(--border-soft)] rounded-[var(--radius)] border border-[var(--border)] p-0"
        >
          {history.data.items.map(item => <Purchase key={item.movementId} item={item} />)}
        </ul>
      )}
    </Modal>
  );
}
