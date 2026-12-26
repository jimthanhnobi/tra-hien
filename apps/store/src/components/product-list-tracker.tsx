"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import { useAnalyticsConsent } from "@/components/analytics-consent-provider";
import type { Ga4EcommerceItem, Ga4ItemInput } from "@/lib/analytics/ga4";

const clean = (s: string | null | undefined) => (s ?? "").replace(/[\u0000-\u001F\u007F\s]+/g, " ").trim().slice(0, 160);

export function toGa4Item(input: Ga4ItemInput): Ga4EcommerceItem {
  const item: Ga4EcommerceItem = {
    item_id: clean(input.itemId) || "unknown",
    item_name: clean(input.itemName) || "Sản phẩm Trà Tâm Giao",
    price: Math.max(0, Math.round(input.price)) || 0,
    quantity: Math.max(1, Math.floor(input.quantity ?? 1)) || 1
  };
  const variant = clean(input.itemVariant);
  const listId = clean(input.itemListId);
  const listName = clean(input.itemListName);
  if (variant) item.item_variant = variant;
  if (input.index !== undefined && input.index >= 0) item.index = input.index;
  if (listId) item.item_list_id = listId;
  if (listName) item.item_list_name = listName;
  return item;
}

function listEvent(listId: string | undefined, listName: string | undefined, items: ReadonlyArray<Ga4ItemInput>) {
  const itemListId = clean(listId) || "catalog";
  const itemListName = clean(listName) || "Danh sách sản phẩm";
  return {
    item_list_id: itemListId,
    item_list_name: itemListName,
    items: items.map((i) => toGa4Item({ ...i, itemListId: i.itemListId ?? itemListId, itemListName: i.itemListName ?? itemListName }))
  };
}

export function ProductListTracker({
  listId,
  listName,
  items
}: {
  listId: string;
  listName: string;
  items: ReadonlyArray<Ga4ItemInput>;
}) {
  const { analyticsGranted, trackEvent } = useAnalyticsConsent();
  const sentRef = useRef<string | null>(null);
  const sig = `${listId}::${items.map((i) => `${i.itemId}:${i.price}`).join("|")}`;

  useEffect(() => {
    if (!analyticsGranted || items.length === 0 || sentRef.current === sig) return;
    if (trackEvent("view_item_list", listEvent(listId, listName, items.map((i, index) => ({ ...i, index: i.index ?? index }))))) {
      sentRef.current = sig;
    }
  }, [analyticsGranted, items, listId, listName, sig, trackEvent]);

  return null;
}

export function TrackedProductLink({
  href,
  className,
  listId,
  listName,
  item,
  children
}: {
  href: string;
  className?: string;
  listId?: string;
  listName?: string;
  item: Ga4ItemInput;
  children: React.ReactNode;
}) {
  const { trackEvent } = useAnalyticsConsent();

  return (
    <Link href={href} onClick={() => trackEvent("select_item", listEvent(listId, listName, [item]))} className={className}>
      {children}
    </Link>
  );
}
