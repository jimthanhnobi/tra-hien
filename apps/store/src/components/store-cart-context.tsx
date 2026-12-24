"use client";

import { Suspense, createContext, lazy, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { CartToastItem } from "@/components/store-cart-toast";

const StoreCartToast = lazy(() => import("@/components/store-cart-toast"));

type StoreCartContextValue = {
  totalQuantity: number;
  setTotalQuantity: (count: number) => void;
  refreshCartCount: () => Promise<void>;
  showCartToast: (payload: Omit<CartToastItem, "id">) => void;
  dismissCartToast: () => void;
};

const Ctx = createContext<StoreCartContextValue>({
  totalQuantity: 0,
  setTotalQuantity: () => {},
  refreshCartCount: async () => {},
  showCartToast: () => {},
  dismissCartToast: () => {}
});

async function fetchQty(): Promise<number | null> {
  const res = await fetch("/api/v1/store/cart", { headers: { Accept: "application/json" }, credentials: "include", cache: "no-store" });
  if (!res.ok) return null;
  const n = Number(((await res.json()) as { totalQuantity?: unknown } | null)?.totalQuantity);
  return n > 0 && n < Infinity ? Math.trunc(n) : 0;
}

export function StoreCartProvider({ children }: { children: React.ReactNode }) {
  const [totalQuantity, setTotalQuantity] = useState(0);
  const seq = useRef(0);
  const [toast, setToast] = useState<CartToastItem | null>(null);

  const showCartToast = useCallback((p: Omit<CartToastItem, "id">) => {
    setToast({ ...p, id: ++seq.current });
  }, []);
  const dismissCartToast = useCallback(() => setToast(null), []);
  const refreshCartCount = useCallback(async () => {
    try { const q = await fetchQty(); if (q !== null) setTotalQuantity(q); } catch {}
  }, []);

  useEffect(() => {
    let ok = true;
    fetchQty().then((q) => { if (ok && q !== null) setTotalQuantity(q); }).catch(() => {});
    return () => { ok = false; };
  }, []);

  const value = useMemo(
    () => ({ totalQuantity, setTotalQuantity, refreshCartCount, showCartToast, dismissCartToast }),
    [totalQuantity, refreshCartCount, showCartToast, dismissCartToast]
  );

  return (
    <Ctx.Provider value={value}>
      {children}
      {toast ? <Suspense fallback={null}><StoreCartToast key={toast.id} toast={toast} onClose={dismissCartToast} /></Suspense> : null}
    </Ctx.Provider>
  );
}

export const useStoreCart = () => useContext(Ctx);
