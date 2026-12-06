"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";

type StoreCartContextValue = {
  totalQuantity: number;
  setTotalQuantity: (count: number) => void;
  refreshCartCount: () => Promise<void>;
};

const StoreCartContext = createContext<StoreCartContextValue>({
  totalQuantity: 0,
  setTotalQuantity: () => {},
  refreshCartCount: async () => {}
});

function parseTotalQuantity(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) return Math.trunc(value);
  if (typeof value === "string" && /^\d+$/.test(value.trim())) return Number(value.trim());
  return 0;
}

async function fetchCartTotalQuantity(): Promise<number | null> {
  const res = await fetch("/api/v1/store/cart", {
    method: "GET",
    headers: { Accept: "application/json" },
    credentials: "include",
    cache: "no-store"
  });
  if (!res.ok) return null;
  const data = (await res.json()) as { totalQuantity?: unknown };
  return parseTotalQuantity(data?.totalQuantity);
}

export function StoreCartProvider({ children }: { children: React.ReactNode }) {
  const [totalQuantity, setTotalQuantity] = useState(0);

  const refreshCartCount = useCallback(async () => {
    try {
      const qty = await fetchCartTotalQuantity();
      if (qty !== null) setTotalQuantity(qty);
    } catch {
      // Keep current badge count when API is temporarily unavailable.
    }
  }, []);

  useEffect(() => {
    let active = true;
    fetchCartTotalQuantity()
      .then((qty) => {
        if (active && qty !== null) setTotalQuantity(qty);
      })
      .catch(() => {
        // Ignore initial background sync failure.
      });
    return () => {
      active = false;
    };
  }, []);

  const value = useMemo(
    () => ({ totalQuantity, setTotalQuantity, refreshCartCount }),
    [totalQuantity, refreshCartCount]
  );

  return <StoreCartContext.Provider value={value}>{children}</StoreCartContext.Provider>;
}

export function useStoreCart(): StoreCartContextValue {
  return useContext(StoreCartContext);
}
