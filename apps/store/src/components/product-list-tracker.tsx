"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import { useAnalyticsConsent } from "@/components/analytics-consent-provider";
import type { Ga4EcommerceItem, Ga4ItemInput } from "@/lib/analytics/ga4";

const clean = (s: string | null | undefined) =>
  typeof s === "string" ? s.replace(/[\u0000-\u001F\u007F]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 160) : "";

export function toGa4Item(input: Ga4ItemInput): Ga4EcommerceItem {
  const item: Ga4EcommerceItem = {
    item_id: clean(input.itemId) || "unknown",
    item_name: clean(input.itemName) || "Sản phẩm Trà Tâm Giao",
    price: Number.isFinite(input.price) && input.price >= 0 ? Math.round(input.price) : 0,
    quantity: typeof input.quantity === "number" && Number.isFinite(input.quantity) && input.quantity >= 1 ? Math.floor(input.quantity) : 1
  };
  const v = clean(input.itemVariant);
  if (v) item.item_variant = v;
  if (typeof input.index === "number" && Number.isFinite(input.index) && input.index >= 0) item.index = Math.floor(input.index);
  const lid = clean(input.itemListId);
  if (lid) item.item_list_id = lid;
  const lname = clean(input.itemListName);
  if (lname) item.item_list_name = lname;
  return item;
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
    const lid = clean(listId) || "catalog";
    const lname = clean(listName) || "Danh sách sản phẩm";
    if (
      trackEvent("view_item_list", {
        item_list_id: lid,
        item_list_name: lname,
        items: items.map((i, idx) => toGa4Item({ ...i, index: i.index ?? idx, itemListId: i.itemListId ?? lid, itemListName: i.itemListName ?? lname }))
      })
    ) {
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

  function handleClick() {
    const lid = clean(listId) || "catalog";
    const lname = clean(listName) || "Danh sách sản phẩm";
    trackEvent("select_item", {
      item_list_id: lid,
      item_list_name: lname,
      items: [toGa4Item({ ...item, itemListId: item.itemListId ?? lid, itemListName: item.itemListName ?? lname })]
    });
  }

  return (
    <Link href={href} onClick={handleClick} className={className}>
      {children}
    </Link>
  );
}
