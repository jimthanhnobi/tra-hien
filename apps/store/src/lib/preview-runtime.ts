// Lightweight client-safe runtime store slices for Trà Tâm Giao storefront.
// Keeps full Studio preset catalogs (preview-theme-config.ts & preview-studio-setups.ts)
// out of the first-load JS bundle until the user opens the Studio panel.

export type HeaderLayoutId = "single-row" | "two-tier-left" | "two-tier-center" | "two-tier-editorial";
export type BrandStackMode = "inline" | "stacked";
export type HeaderFrameBoundsId = "full-bar" | "content-fit" | "nav-tight";
export type CatBtnIconId = "grid-4" | "none" | "bars-3" | "bars-stagger" | "diamond-compass" | "seal-square" | "tea-leaf";
export type CatMenuStyleId = "plain" | "icons" | "tiles" | "lacquer" | "photo" | "children" | "children-columns" | "children-rows" | "flyout";
export type CatGapId = "tight" | "snug" | "normal" | "wide";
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
  | "hero-shan-mist"
  | "hero-am-rot-tra-den"
  | "hero-am-rot-tra-toi"
  | "hero-am-rot-tra-nau"
  | "hero-am-rot-tra-kem"
  | "hero-am-rot-tra-reu"
  | "hero-am-tia-nang"
  | "hero-am-tren-da"
  | "hero-am-qua-bi"
  | "hero-am-dau-rong"
  | "hero-am-mai-tim"
  | "hero-am-dot-truc"
  | "hero-am-son-thuy"
  | "hero-am-nen-xanh"
  | "hero-am-ban-go-sang"
  | "hero-tra-khay-go-den"
  | "hero-tra-chen-va-am"
  | "hero-tra-tay-rot"
  | "hero-tra-do-cam"
  | "hero-tra-do-cam-chen"
  | "hero-tra-nui-xanh"
  | "hero-tra-do-ban-go"
  | "hero-tra-khac-chu"
  | "hero-tra-khay-tre"
  | "hero-tra-hoa-sen"
  | "hero-tra-tay-cam-ngang"
  | "hero-tra-bay-chen"
  | "hero-tra-am-gang-rot-nuoc"
  | "hero-tra-am-do-khoi-tra";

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
  rStudio("trahien_cat_btn_icon_preset", "bars-stagger") !== "bars-stagger" ||
  rStudio("trahien_cat_menu_style", "plain") !== "plain";

export const DEFAULT_CAT_GAP: CatGapId = "snug";
export const getServerCatGapSnapshot = (): CatGapId => DEFAULT_CAT_GAP;
export const readCatGapXSnapshot = (): CatGapId => rStudio("trahien_cat_gap_x", DEFAULT_CAT_GAP);
export const readCatGapYSnapshot = (): CatGapId => rStudio("trahien_cat_gap_y", DEFAULT_CAT_GAP);
