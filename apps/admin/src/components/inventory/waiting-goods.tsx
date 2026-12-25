"use client";

import { X } from "lucide-react";
import type { VariantNames } from "../../lib/inventory-api";
import { shortVariantId } from "../../lib/inventory-forms";
import { Button } from "../ui/index";

/** Goods scanned ahead of the form that takes them one at a time. */
export function WaitingGoods({ title, ids, labels, disabled, onOpen, onDrop }: {
  title: string; ids: readonly string[]; labels: Readonly<Record<string, VariantNames>>; disabled: boolean;
  onOpen: (variantId: string) => void; onDrop: (variantId: string) => void;
}) {
  return <section aria-label={title} className="mb-4 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--canvas)] p-3">
    <h3 className="mb-2 text-[13px] font-medium text-[var(--fg)]">{title} ({ids.length})</h3>
    <ul className="m-0 flex max-h-56 list-none flex-wrap gap-2 overflow-y-auto p-0">
      {ids.map(id => {
        const label = labels[id.toLowerCase()];
        const name = label?.sku ?? shortVariantId(id);
        return <li key={id} className="flex max-w-full items-center rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg)]">
          <Button variant="ghost" size="sm" disabled={disabled} onClick={() => onOpen(id)} title={label?.productName} className="min-w-0"><span className="truncate font-mono">{name}</span></Button>
          <Button variant="ghost" size="icon-sm" disabled={disabled} aria-label={`Bỏ ${name} khỏi danh sách chờ`} onClick={() => onDrop(id)}><X size={13} aria-hidden="true" /></Button>
        </li>;
      })}
    </ul>
  </section>;
}
