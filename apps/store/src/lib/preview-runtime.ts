// Lightweight client-safe runtime store slices for Trà Tâm Giao storefront.
// Keeps full Studio preset catalogs (preview-theme-config.ts & preview-studio-setups.ts)
// out of the first-load JS bundle until the user opens the Studio panel.

export type HeaderLayoutId = "single-row" | "two-tier-left" | "two-tier-center" | "two-tier-editorial";
export type BrandStackMode = "inline" | "stacked";
export type HeaderFrameBoundsId = "full-bar" | "content-fit" | "nav-tight";
export type CatBtnIconId = "grid-4" | "none" | "bars-3" | "bars-stagger" | "diamond-compass" | "seal-square" | "tea-leaf";
export type PdpBadgePosId = "below-title" | "above-title" | "inline-after-title" | "beside-price" | "gallery-corner";
export type PdpAutoplayId = "on" | "off";
export type PdpThumbTriggerId = "click" | "hover";
export type HeroBgId =
  | "hero-minimal-ceramic"
  | "hero-artisan-garden"
  | "hero-zisha-sunlight"
  | "hero-celadon-walnut"
  | "hero-gaiwan-ash"
  | "hero-gongfu-classic"
  | "hero-dark-pavilion"
  | "hero-shan-mist";

export const STUDIO_VISIBLE_STORAGE_KEY = "tra_tam_giao_studio_visible_v1";

const subs = new Set<() => void>();
const mem = new Map<string, string>();
const emit = () => subs.forEach((cb) => cb());

export function subStudio(cb: () => void): () => void {
  subs.add(cb);
  return () => { subs.delete(cb); };
}

export function rStudio<T extends string>(k: string, def: T): T {
  if (typeof window === "undefined") return def;
  try {
    const v = sessionStorage.getItem(k);
    if (v) { mem.set(k, v); return v as T; }
  } catch {}
  return (mem.get(k) as T | undefined) ?? def;
}

export function wStudio(k: string, v: string, ds?: string): void {
  mem.set(k, v);
  if (typeof window !== "undefined") {
    try { sessionStorage.setItem(k, v); } catch {}
    if (ds) document.documentElement.dataset[ds] = v;
  }
  emit();
}

let memVis = false;
export function readStudioVisibleSnapshot(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const raw = localStorage.getItem(STUDIO_VISIBLE_STORAGE_KEY);
    if (raw === "1" || raw === "0") return (memVis = raw === "1");
  } catch {}
  return memVis;
}
export const getServerStudioVisibleSnapshot = (): boolean => false;
export function subscribeStudioVisible(cb: () => void): () => void {
  const unsub = subStudio(cb);
  if (typeof window === "undefined") return unsub;
  const onS = (e: StorageEvent) => { if (!e.key || e.key === STUDIO_VISIBLE_STORAGE_KEY) cb(); };
  window.addEventListener("storage", onS);
  return () => { unsub(); window.removeEventListener("storage", onS); };
}
export function writeStudioVisible(next: boolean): void {
  memVis = next;
  if (typeof window !== "undefined") {
    try { localStorage.setItem(STUDIO_VISIBLE_STORAGE_KEY, next ? "1" : "0"); } catch {}
  }
  emit();
}
export function toggleStudioVisible(): boolean {
  const next = !readStudioVisibleSnapshot();
  writeStudioVisible(next);
  return next;
}
export const readHeaderOverrideSnapshot = (): boolean =>
  rStudio("trahien_hdr_layout_preset", "two-tier-editorial") !== "two-tier-editorial" ||
  rStudio("trahien_brand_stack_mode", "inline") !== "inline" ||
  rStudio("trahien_hdr_bounds_preset", "full-bar") !== "full-bar" ||
  rStudio("trahien_cat_btn_icon_preset", "bars-stagger") !== "bars-stagger";
