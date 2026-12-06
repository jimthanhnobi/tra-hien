"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import { useAnalyticsConsent } from "@/components/analytics-consent-provider";
import {
  buildSelectItemParams,
  buildViewItemListParams,
  type Ga4ItemInput
} from "@/lib/analytics/ga4";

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
  const sentSignatureRef = useRef<string | null>(null);

  const signature = `${listId}::${items.map((item) => `${item.itemId}:${item.price}`).join("|")}`;

  useEffect(() => {
    if (!analyticsGranted || items.length === 0) return;
    if (sentSignatureRef.current === signature) return;
    const sent = trackEvent(
      "view_item_list",
      buildViewItemListParams({
        listId,
        listName,
        items
      })
    );
    if (sent) {
      sentSignatureRef.current = signature;
    }
  }, [analyticsGranted, items, listId, listName, signature, trackEvent]);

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
    trackEvent(
      "select_item",
      buildSelectItemParams({
        listId: listId || "catalog",
        listName: listName || "Danh sách sản phẩm",
        item
      })
    );
  }

  return (
    <Link href={href} onClick={handleClick} className={className}>
      {children}
    </Link>
  );
}
