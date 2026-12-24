"use client";

import { useMemo, useRef, useState } from "react";
import { useQueries } from "@tanstack/react-query";
import { Plus, X } from "lucide-react";
import { CatalogApi, productDetailOptions } from "../../lib/catalog-api";
import type { CampaignProductView } from "../../lib/marketing-api";
import { ProductPicker } from "../catalog/product-picker";
import { useAdmin } from "../providers";
import { Button } from "../ui/index";

/** Same limit as CampaignRules.MaxProductsPerCampaign on the server. */
const MAX_CAMPAIGN_PRODUCTS = 200;

export function CampaignProducts({
  ids,
  saved,
  readOnly,
  pending,
  onChange
}: {
  ids: readonly string[];
  saved: readonly CampaignProductView[];
  readOnly: boolean;
  pending: boolean;
  onChange: (ids: string[]) => void;
}) {
  const { api } = useAdmin();
  const catalog = useMemo(() => new CatalogApi(api), [api]);
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const savedNames = useMemo(() => new Map(saved.map((p) => [p.productId, p.name])), [saved]);
  const addedIds = useMemo(() => ids.filter((id) => !savedNames.has(id)), [ids, savedNames]);
  // The picker already put these in the cache, so this normally sends no request.
  const added = useQueries({ queries: addedIds.map((id) => productDetailOptions(catalog, id)) });
  const nameOf = (id: string) =>
    savedNames.get(id) || added[addedIds.indexOf(id)]?.data?.name || "Sản phẩm chưa tải được tên";

  return (
    <div className="min-w-0 space-y-3">
      {ids.length === 0 ? (
        <p className="text-xs text-[var(--muted)]">Chưa gắn sản phẩm nào.</p>
      ) : (
        <ul aria-label="Sản phẩm đã chọn cho chiến dịch" className="flex flex-wrap gap-2">
          {ids.map((id) => {
            const name = nameOf(id);
            return (
              <li
                key={id}
                className="inline-flex min-w-0 max-w-full items-center gap-1 rounded-[var(--radius-md)] border border-[var(--primary-border)] bg-[var(--primary-soft)] py-1 pl-2.5 pr-1 text-xs font-medium text-[var(--primary-ink)]"
              >
                <span className="min-w-0 break-words">{name}</span>
                {!readOnly && (
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    disabled={pending}
                    aria-label={`Bỏ ${name}`}
                    title={`Bỏ ${name}`}
                    className="shrink-0"
                    onClick={() => {
                      onChange(ids.filter((value) => value !== id));
                      trigger.current?.focus();
                    }}
                  >
                    <X size={13} aria-hidden="true" />
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {!readOnly && (
        <Button
          ref={trigger}
          variant="outline"
          size="sm"
          disabled={pending}
          onClick={() => setOpen(true)}
        >
          <Plus size={14} aria-hidden="true" />
          <span>Thêm sản phẩm</span>
        </Button>
      )}

      {open && !readOnly && (
        <ProductPicker
          selectedIds={[...ids]}
          limit={MAX_CAMPAIGN_PRODUCTS}
          target="chiến dịch"
          onClose={() => setOpen(false)}
          returnFocus={() => trigger.current?.focus()}
          onAdd={(chosen) => {
            onChange([...new Set([...ids, ...chosen])].slice(0, MAX_CAMPAIGN_PRODUCTS));
            setOpen(false);
          }}
        />
      )}
    </div>
  );
}
