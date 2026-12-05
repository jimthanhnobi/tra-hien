"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { storeApi } from "@/lib/browser-api";
import { toNumber } from "@/lib/format";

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

export function StoreCartProvider({ children }: { children: React.ReactNode }) {
  const [totalQuantity, setTotalQuantity] = useState(0);

  const refreshCartCount = useCallback(async () => {
    try {
      const cart = await storeApi.getCart();
      setTotalQuantity(toNumber(cart.totalQuantity));
    } catch {
      // Keep current badge count when API is temporarily unavailable.
    }
  }, []);

  useEffect(() => {
    let active = true;
    storeApi
      .getCart()
      .then((cart) => {
        if (active) setTotalQuantity(toNumber(cart.totalQuantity));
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
