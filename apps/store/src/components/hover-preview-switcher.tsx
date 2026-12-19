"use client";

import { Suspense, lazy, useEffect, useSyncExternalStore } from "react";
import {
  getServerStudioVisibleSnapshot,
  readStudioVisibleSnapshot,
  subscribeStudioVisible,
  writeStudioVisible
} from "@/lib/preview-runtime";

const Panel = lazy(() => import("@/components/hover-preview-switcher-panel"));

function subStorage(cb: () => void) {
  if (typeof window === "undefined") return () => {};
  window.addEventListener("storage", cb);
  return () => window.removeEventListener("storage", cb);
}

function hasOverrides(): boolean {
  if (typeof window === "undefined") return false;
  try {
    for (const s of [localStorage, sessionStorage]) {
      for (let i = 0; i < s.length; i += 1) {
        const k = s.key(i);
        if (k && (k.startsWith("tra_tam_giao_studio_") || k.startsWith("trahien_"))) return true;
      }
    }
  } catch {}
  return false;
}

export function HoverPreviewSwitcher() {
  const visible = useSyncExternalStore(subscribeStudioVisible, readStudioVisibleSnapshot, getServerStudioVisibleSnapshot);
  const overrides = useSyncExternalStore(subStorage, hasOverrides, getServerStudioVisibleSnapshot);

  useEffect(() => {
    const p = new URLSearchParams(window.location.search).get("studio");
    if (p === "1" || p === "0") writeStudioVisible(p === "1");
  }, []);

  return visible || overrides ? <Suspense fallback={null}><Panel /></Suspense> : null;
}
