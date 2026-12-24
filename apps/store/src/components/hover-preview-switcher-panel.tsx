"use client";
// Temporary Owner preview studio — optimized lazy-mounted tab panels (0 hidden thumbnails, 0 page re-renders)

import { getServerCatGapSnapshot, readCatGapXSnapshot, readCatGapYSnapshot, subStudio } from "@/lib/preview-runtime";
import Image from "next/image";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
type StudioIconProps = { className?: string; "aria-hidden"?: boolean | "true" | "false" };
const HERO_PRESETS_TEAPOT_FIRST = [
  ...HERO_BG_PRESETS.filter((item) => item.id.startsWith("hero-tra-")),
  ...HERO_BG_PRESETS.filter((item) => item.id.startsWith("hero-am-")),
  ...HERO_BG_PRESETS.filter((item) => !/^hero-(tra|am)-/.test(item.id))
];

function mkIcon(d: string) {
  return function Icon({ className }: StudioIconProps) {
    return (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
        <path d={d} />
      </svg>
    );
  };
}
const Ban = mkIcon("M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm-7.07 2.93 14.14 14.14");
const BookmarkCheck = mkIcon("m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2ZM9 10l2 2 4-4");
const Check = mkIcon("M20 6 9 17l-5-5");
const ChevronUp = mkIcon("m18 15-6-6-6 6");
const Copy = mkIcon("M8 8h12v12H8zM4 16V4h12");
const Download = mkIcon("M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3");
const ImageIcon = mkIcon("M3 5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Zm6 4a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0Zm12 7-5-5L5 21");
const Palette = mkIcon("M12 2a10 10 0 0 0 0 20c1.7 0 2.5-1 2.5-2.2 0-.6-.2-1.1-.6-1.5-.4-.4-.6-.9-.6-1.5 0-1.1.9-2 2-2h2.2c2.5 0 4.5-2 4.5-4.5C22 5.7 17.5 2 12 2Z");
const Pin = mkIcon("M12 17v5M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16h14v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1Z");
const Plus = mkIcon("M5 12h14M12 5v14");
const RotateCcw = mkIcon("M3 12a9 9 0 1 0 3-6.7L3 8m0-5v5h5");
const Save = mkIcon("M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2ZM17 21v-8H7v8M7 3v5h8");
const SlidersHorizontal = mkIcon("M21 4h-7M10 4H3M21 12h-9M8 12H3M21 20h-5M12 20H3M14 2v4M8 10v4M16 18v4");
const Sparkles = mkIcon("m12 3 1.9 5.8L20 11l-6.1 2.2L12 19l-1.9-5.8L4 11l6.1-2.2Z");
const Trash2 = mkIcon("M3 6h18M8 6V4h8v2m1 0v14a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2V6h10ZM10 11v6M14 11v6");
const Upload = mkIcon("M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12");
import {
  MAX_STUDIO_SETUPS,
  addNewSetupSlot,
  applyStudioConfigSnapshot,
  captureCurrentStudioConfig,
  clearOrDeleteSetupSlot,
  formatSavedTimeVi,
  formatSetupForHandoff,
  getServerStudioSetupsSnapshot,
  getServerStudioVisibleSnapshot,
  getSetupSummaryHighlights,
  parseImportedSetupConfig,
  readStudioSetupsSnapshot,
  readStudioVisibleSnapshot,
  restoreLastPersistedStudioConfig,
  saveCurrentConfigToSlot,
  selectSetupSlot,
  subscribeStudioSetups,
  subscribeStudioVisible,
  updateSetupSlotNote,
  writeStudioVisible,
  type StudioSetupSlot
} from "@/lib/preview-studio-setups";
import { CategoryTriggerIcon } from "@/components/header-nav-tree";
import {
  CAT_BTN_ICON_PRESETS,
  CAT_MENU_STYLE_PRESETS,
  CAT_BTN_STYLE_PRESETS,
  CAT_HOVER_PRESETS,
  FONT_PRESET_OPTIONS,
  HEADER_FRAME_BOUNDS_PRESETS,
  HEADER_FRAME_PRESETS,
  HEADER_HEIGHT_PRESETS,
  HEADER_LAYOUT_PRESETS,
  HEADER_TOP_BG_PRESETS,
  HEADER_WIDTH_PRESETS,
  HERO_BG_PRESETS,
  HERO_GAP_PRESETS,
  HERO_LAYOUT_PRESETS,
  MEANDER_POS_PRESETS,
  NAV_ALIGN_PRESETS,
  NAV_SPACING_PRESETS,
  OOS_SEAL_VARIANT_PRESETS,
  OOS_STYLE_PRESETS,
  PAGE_BG_PRESETS,
  PDP_BADGE_POS_PRESETS,
  PDP_BUY_TONE_PRESETS,
  PDP_GALLERY_ANIM_PRESETS,
  PDP_IMG_FRAME_PRESETS,
  PDP_INFO_GAP_PRESETS,
  PDP_SPEC_DENSITY_PRESETS,
  PROMO_STYLE_PRESETS,
  PROMO_TONE_PRESETS,
  SIDEBAR_STYLE_PRESETS,
  STOCK_BADGE_STYLE_PRESETS,
  UI_THEME_PRESETS,
  WIDGET_THEME_PRESETS,
  getFontPresetOption,
  getHeaderHeightPreset,
  getHeaderWidthPreset,
  getHeroBgPreset,
  getHeroLayoutPreset,
  getOosSealVariantPreset,
  getOosStylePreset,
  getPageBgPreset,
  getPdpBadgePosPreset,
  getPdpBuyTonePreset,
  getPdpGalleryAnimPreset,
  getPdpImgFramePreset,
  getPdpInfoGapPreset,
  getPdpSpecDensityPreset,
  getPromoStylePreset,
  getPromoTonePreset,
  getSidebarStylePreset,
  getServerBrandStackSnapshot,
  getServerCardShineSnapshot,
  getServerCardSwapImgSnapshot,
  getServerCatBtnIconSnapshot,
  CAT_GAP_PRESETS,
  getServerCatMenuStyleSnapshot,
  getServerCatBtnStyleSnapshot,
  getServerCatHoverSnapshot,
  getServerFontPresetSnapshot,
  getServerHeaderFrameBoundsSnapshot,
  getServerHeaderFrameSnapshot,
  getServerHeaderHeightSnapshot,
  getServerHeaderLayoutSnapshot,
  getServerHeaderTopBgSnapshot,
  getServerHeaderWidthSnapshot,
  getServerHeroBgSnapshot,
  getServerHeroCaptionSnapshot,
  getServerHeroGapSnapshot,
  getServerHeroLayoutSnapshot,
  getServerMeanderPosSnapshot,
  getServerNavAlignSnapshot,
  getServerNavSpacingSnapshot,
  getServerOosSealVariantSnapshot,
  getServerOosStyleSnapshot,
  getServerPageBgSnapshot,
  getServerPdpAutoplaySnapshot,
  getServerPdpBadgePosSnapshot,
  getServerPdpBuyToneSnapshot,
  getServerPdpGalleryAnimSnapshot,
  getServerPdpImgFrameSnapshot,
  getServerPdpInfoGapSnapshot,
  getServerPdpSpecDensitySnapshot,
  getServerPdpThumbTriggerSnapshot,
  getServerPromoRibbonSnapshot,
  getServerPromoStyleSnapshot,
  getServerPromoToneSnapshot,
  getServerSidebarStyleSnapshot,
  getServerStockBadgeStyleSnapshot,
  getServerUiThemeScopeSnapshot,
  getServerUiThemeSnapshot,
  getServerWidgetThemeSnapshot,
  getStockBadgeStylePreset,
  getUiThemePreset,
  getWidgetThemePreset,
  hydratePreviewDatasetsFromSession,
  readBrandStackSnapshot,
  readCardShineSnapshot,
  readCardSwapImgSnapshot,
  readCatBtnIconSnapshot,
  readCatMenuStyleSnapshot,
  readCatBtnStyleSnapshot,
  readCatHoverSnapshot,
  readFontPresetSnapshot,
  readHeaderFrameBoundsSnapshot,
  readHeaderFrameSnapshot,
  readHeaderHeightSnapshot,
  readHeaderLayoutSnapshot,
  readHeaderTopBgSnapshot,
  readHeaderWidthSnapshot,
  readHeroBgSnapshot,
  readHeroCaptionSnapshot,
  readHeroGapSnapshot,
  readHeroLayoutSnapshot,
  readMeanderPosSnapshot,
  readNavAlignSnapshot,
  readNavSpacingSnapshot,
  readOosSealVariantSnapshot,
  readOosStyleSnapshot,
  readPageBgSnapshot,
  readPdpAutoplaySnapshot,
  readPdpBadgePosSnapshot,
  readPdpBuyToneSnapshot,
  readPdpGalleryAnimSnapshot,
  readPdpImgFrameSnapshot,
  readPdpInfoGapSnapshot,
  readPdpSpecDensitySnapshot,
  readPdpThumbTriggerSnapshot,
  readPromoRibbonSnapshot,
  readPromoStyleSnapshot,
  readPromoToneSnapshot,
  readSidebarStyleSnapshot,
  readStockBadgeStyleSnapshot,
  readUiThemeScopeSnapshot,
  readUiThemeSnapshot,
  readWidgetThemeSnapshot,
  resetPreviewStudioDefaults,
  subscribeBrandStack,
  subscribeCardShine,
  subscribeCardSwapImg,
  subscribeCatBtnIcon,
  subscribeCatMenuStyle,
  subscribeCatBtnStyle,
  subscribeCatHover,
  subscribeFontPreset,
  subscribeHeaderFrame,
  subscribeHeaderFrameBounds,
  subscribeHeaderHeight,
  subscribeHeaderLayout,
  subscribeHeaderTopBg,
  subscribeHeaderWidth,
  subscribeHeroBg,
  subscribeHeroCaption,
  subscribeHeroGap,
  subscribeHeroLayout,
  subscribeMeanderPos,
  subscribeNavAlign,
  subscribeNavSpacing,
  subscribeOosSealVariant,
  subscribeOosStyle,
  subscribePageBg,
  subscribePdpAutoplay,
  subscribePdpBadgePos,
  subscribePdpBuyTone,
  subscribePdpGalleryAnim,
  subscribePdpImgFrame,
  subscribePdpInfoGap,
  subscribePdpSpecDensity,
  subscribePdpThumbTrigger,
  subscribePromoRibbon,
  subscribePromoStyle,
  subscribePromoTone,
  subscribeSidebarStyle,
  subscribeStockBadgeStyle,
  subscribeUiTheme,
  subscribeUiThemeScope,
  subscribeWidgetTheme,
  writeBrandStack,
  writeCardShine,
  writeCardSwapImg,
  writeCatBtnIcon,
  writeCatMenuStyle,
  writeCatGapX,
  writeCatGapY,
  writeCatBtnStyle,
  writeCatHover,
  writeFontPreset,
  writeHeaderFrame,
  writeHeaderFrameBounds,
  writeHeaderHeight,
  writeHeaderLayout,
  writeHeaderTopBg,
  writeHeaderWidth,
  writeHeroBg,
  writeHeroCaption,
  writeHeroGap,
  writeHeroLayout,
  writeMeanderPos,
  writeNavAlign,
  writeNavSpacing,
  writeOosSealVariant,
  writeOosStyle,
  writePageBg,
  writePdpAutoplay,
  writePdpBadgePos,
  writePdpBuyTone,
  writePdpGalleryAnim,
  writePdpImgFrame,
  writePdpInfoGap,
  writePdpSpecDensity,
  writePdpThumbTrigger,
  writePromoRibbon,
  writePromoStyle,
  writePromoTone,
  writeSidebarStyle,
  writeStockBadgeStyle,
  writeUiTheme,
  writeUiThemeScope,
  writeWidgetTheme
} from "@/lib/preview-theme-config";

type HoverPresetId =
  | "gold-dragon-cloud"
  | "gold-phoenix-lotus"
  | "gold-meander"
  | "gold-royal-crest"
  | "gold-lacquer-mat";

type StudioTab = "color" | "header" | "hero" | "hover" | "setups";
type HeaderSubTab = "layout" | "frame";
type FrameSubTab = "product" | "pdp" | "header" | "category";

interface HoverPresetOption {
  id: HoverPresetId;
  label: string;
  desc: string;
}

const HOVER_STORAGE_KEY = "trahien_img_hover_preset";
const DEFAULT_HOVER_PRESET: HoverPresetId = "gold-phoenix-lotus";

const HOVER_PRESETS: ReadonlyArray<HoverPresetOption> = [
  {
    id: "gold-dragon-cloud",
    label: "1. Long Vân Ánh Kim",
    desc: "Khung kép vàng kim + hoa văn rồng cuộn mây 4 góc"
  },
  {
    id: "gold-phoenix-lotus",
    label: "2. Phượng Vũ Liên Hoa",
    desc: "Cánh phượng & đài sen ánh kim mềm mại"
  },
  {
    id: "gold-meander",
    label: "3. Hồi Văn Tử Sa",
    desc: "Đường triện hồi văn gốm cổ Nghi Hưng"
  },
  {
    id: "gold-royal-crest",
    label: "4. Long Phụng Đại Lễ",
    desc: "Rồng cuộn 4 góc + vân khánh như ý tâm viền"
  },
  {
    id: "gold-lacquer-mat",
    label: "5. Khung Kép Sơn Mài",
    desc: "Khung kép vàng ánh kim tối giản sang trọng"
  }
];

const VALID_HOVER_IDS = new Set<string>(HOVER_PRESETS.map((item) => item.id));

let memoryHoverPreset: HoverPresetId = DEFAULT_HOVER_PRESET;
const hoverListeners = new Set<() => void>();

function isHoverPresetId(value: string | null): value is HoverPresetId {
  return value !== null && VALID_HOVER_IDS.has(value);
}

function readHoverPresetSnapshot(): HoverPresetId {
  if (typeof window === "undefined") return DEFAULT_HOVER_PRESET;
  try {
    const saved = window.sessionStorage.getItem(HOVER_STORAGE_KEY);
    if (isHoverPresetId(saved)) {
      memoryHoverPreset = saved;
      return saved;
    }
  } catch {
    // Ignore storage errors
  }
  return memoryHoverPreset;
}

function getServerHoverPresetSnapshot(): HoverPresetId {
  return DEFAULT_HOVER_PRESET;
}

function subscribeHoverPreset(onStoreChange: () => void): () => void {
  hoverListeners.add(onStoreChange);
  return () => {
    hoverListeners.delete(onStoreChange);
  };
}

function writeHoverPreset(next: HoverPresetId): void {
  memoryHoverPreset = next;
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.setItem(HOVER_STORAGE_KEY, next);
    } catch {
      // Ignore storage errors
    }
    document.documentElement.dataset.imgHover = next;
  }
  for (const listener of hoverListeners) {
    listener();
  }
}

function writeHoverPresetAny(next: string): void {
  if (isHoverPresetId(next)) {
    writeHoverPreset(next);
  }
}

function HeaderFramePanel() {
  const hdrFrameBounds = useSyncExternalStore(
    subscribeHeaderFrameBounds,
    readHeaderFrameBoundsSnapshot,
    getServerHeaderFrameBoundsSnapshot
  );
  const meanderPos = useSyncExternalStore(
    subscribeMeanderPos,
    readMeanderPosSnapshot,
    getServerMeanderPosSnapshot
  );
  const hdrFrame = useSyncExternalStore(
    subscribeHeaderFrame,
    readHeaderFrameSnapshot,
    getServerHeaderFrameSnapshot
  );

  return (
    <div className="space-y-2.5">
      <div className="rounded-[3px] border border-[#E5E0D7] bg-[#FAF8F4] p-2">
        <p className="mb-1.5 text-[10.5px] font-bold uppercase tracking-[0.05em] text-[#3B1F11]">
          Phạm vi bo khung Header
        </p>
        <div className="grid grid-cols-3 gap-1">
          {HEADER_FRAME_BOUNDS_PRESETS.map((item) => {
            const isActive = item.id === hdrFrameBounds;
            return (
              <button
                key={item.id}
                type="button"
                data-testid={`hdr-bounds-${item.id}`}
                aria-pressed={isActive}
                onClick={() => writeHeaderFrameBounds(item.id)}
                className={`cursor-pointer rounded-[2px] border px-1.5 py-1.5 text-center text-[10.5px] font-semibold transition-colors ${
                  isActive
                    ? "border-[#3B1F11] bg-[#3B1F11] text-[#FAF3E6]"
                    : "border-[#E3DDD2] bg-white text-[#5A5853] hover:border-[#3B1F11] hover:text-[#232220]"
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="rounded-[3px] border border-[#E5E0D7] bg-[#FAF8F4] p-2">
        <p className="mb-1.5 text-[10.5px] font-bold uppercase tracking-[0.05em] text-[#3B1F11]">
          Vị trí Hồi Văn &amp; hoa văn góc
        </p>
        <div className="flex flex-wrap gap-1">
          {MEANDER_POS_PRESETS.map((item) => {
            const isActive = item.id === meanderPos;
            return (
              <button
                key={item.id}
                type="button"
                data-testid={`meander-pos-${item.id}`}
                aria-pressed={isActive}
                onClick={() => writeMeanderPos(item.id)}
                className={`cursor-pointer rounded-[2px] border px-2 py-1 text-[10.5px] font-semibold transition-colors ${
                  isActive
                    ? "border-[#9E661F] bg-[#FDF5E6] text-[#3B1F11]"
                    : "border-[#E3DDD2] bg-white text-[#5A5853] hover:border-[#3B1F11] hover:text-[#232220]"
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="space-y-1.5">
        {HEADER_FRAME_PRESETS.map((item) => {
          const isActive = item.id === hdrFrame;
          return (
            <button
              key={item.id}
              type="button"
              data-testid={`hdr-frame-${item.id}`}
              aria-pressed={isActive}
              onClick={() => writeHeaderFrame(item.id)}
              className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-[3px] px-2.5 py-2 text-left transition-colors ${
                isActive
                  ? "bg-[#3B1F11] text-white"
                  : "border border-[#ECE7DF] bg-white text-[#232220] hover:bg-[#FAF6F0]"
              }`}
            >
              <span className="min-w-0 flex-1">
                <span className="block text-xs font-semibold leading-snug">{item.label}</span>
                <span
                  className={`mt-0.5 block text-[11px] leading-snug ${
                    isActive ? "text-[#F7DDC5]" : "text-[#5A5853]"
                  }`}
                >
                  {item.desc}
                </span>
              </span>
              {isActive ? (
                <Check className="h-4 w-4 shrink-0 text-[#F5B332]" aria-hidden="true" />
              ) : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function ColorTabPanel() {
  const themeId = useSyncExternalStore(
    subscribeUiTheme,
    readUiThemeSnapshot,
    getServerUiThemeSnapshot
  );
  const themeScope = useSyncExternalStore(
    subscribeUiThemeScope,
    readUiThemeScopeSnapshot,
    getServerUiThemeScopeSnapshot
  );
  const pageBg = useSyncExternalStore(
    subscribePageBg,
    readPageBgSnapshot,
    getServerPageBgSnapshot
  );
  const widgetTheme = useSyncExternalStore(
    subscribeWidgetTheme,
    readWidgetThemeSnapshot,
    getServerWidgetThemeSnapshot
  );
  const sidebarStyle = useSyncExternalStore(
    subscribeSidebarStyle,
    readSidebarStyleSnapshot,
    getServerSidebarStyleSnapshot
  );
  const fontPreset = useSyncExternalStore(
    subscribeFontPreset,
    readFontPresetSnapshot,
    getServerFontPresetSnapshot
  );

  const activeTheme = getUiThemePreset(themeId);
  const activePageBg = getPageBgPreset(pageBg);
  const activeWidgetTheme = getWidgetThemePreset(widgetTheme);
  const activeSidebarStyle = getSidebarStylePreset(sidebarStyle);
  const activeFontPreset = getFontPresetOption(fontPreset);
  const recommendedHero = getHeroBgPreset(activeTheme.recommendedHeroId);

  return (
    <div className="space-y-2.5">
      <div className="grid grid-cols-2 gap-1 rounded-[3px] border border-[#E5E0D7] bg-[#F6F4EE] p-1">
        <button
          type="button"
          data-testid="theme-scope-full"
          aria-pressed={themeScope === "full"}
          onClick={() => writeUiThemeScope("full")}
          className={`cursor-pointer rounded-[2px] px-2 py-1.5 text-[11px] font-semibold transition-colors ${
            themeScope === "full"
              ? "bg-[#3B1F11] text-[#FAF3E6]"
              : "text-[#5A5853] hover:text-[#232220]"
          }`}
        >
          Đồng bộ toàn trang
        </button>
        <button
          type="button"
          data-testid="theme-scope-header-only"
          aria-pressed={themeScope === "header-only"}
          onClick={() => writeUiThemeScope("header-only")}
          className={`cursor-pointer rounded-[2px] px-2 py-1.5 text-[11px] font-semibold transition-colors ${
            themeScope === "header-only"
              ? "bg-[#3B1F11] text-[#FAF3E6]"
              : "text-[#5A5853] hover:text-[#232220]"
          }`}
        >
          Chỉ đổi Header
        </button>
      </div>

      <div className="rounded-[3px] border border-[#E5E0D7] bg-[#FAF8F4] p-2">
        <div className="mb-1.5 flex items-center justify-between">
          <span className="text-[11px] font-bold uppercase tracking-[0.05em] text-[#3B1F11]">
            Màu nền trang
          </span>
          <span className="font-mono text-[10px] text-[#63605A]">{activePageBg.hexLabel}</span>
        </div>
        <div className="grid grid-cols-5 gap-1">
          {PAGE_BG_PRESETS.map((item) => {
            const isActive = item.id === pageBg;
            return (
              <button
                key={item.id}
                type="button"
                data-testid={`page-bg-${item.id}`}
                aria-pressed={isActive}
                onClick={() => writePageBg(item.id)}
                className={`flex cursor-pointer flex-col items-center gap-1 rounded-[3px] border px-1 py-1.5 text-center transition-colors ${
                  isActive
                    ? "border-[#3B1F11] bg-white shadow-xs"
                    : "border-transparent bg-transparent hover:border-[#D5CEC2] hover:bg-white/70"
                }`}
              >
                <span
                  aria-hidden="true"
                  style={{ background: item.swatch }}
                  className="h-4 w-4 rounded-full border border-black/20"
                />
                <span className="w-full truncate text-[10px] font-medium leading-tight text-[#232220]">
                  {item.label}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-1.5">
        {UI_THEME_PRESETS.map((item) => {
          const isActive = item.id === themeId;
          return (
            <button
              key={item.id}
              type="button"
              data-testid={`theme-preset-${item.id}`}
              aria-pressed={isActive}
              onClick={() => writeUiTheme(item.id)}
              className={`flex w-full cursor-pointer items-center gap-2.5 rounded-[3px] border px-2.5 py-2 text-left transition-colors ${
                isActive
                  ? "border-[#3B1F11] bg-[#FAF4EC]"
                  : "border-[#ECE7DF] bg-white hover:border-[#CFC8BC] hover:bg-[#FAF8F4]"
              }`}
            >
              <span className="flex shrink-0 items-center -space-x-1">
                {item.swatches.map((hex, idx) => (
                  <span
                    key={`${item.id}-${idx}`}
                    aria-hidden="true"
                    style={{ backgroundColor: hex }}
                    className="h-5 w-5 rounded-full border border-black/20 shadow-xs"
                  />
                ))}
              </span>

              <span className="min-w-0 flex-1">
                <span className="flex items-center justify-between gap-2">
                  <span className="truncate text-xs font-semibold text-[#232220]">
                    {item.label}
                  </span>
                  <span className="shrink-0 font-mono text-[10px] text-[#63605A]">
                    {item.swatches[0]}
                  </span>
                </span>
                <span className="mt-0.5 block truncate text-[11px] text-[#5A5853]">{item.desc}</span>
              </span>

              {isActive ? (
                <Check className="h-4 w-4 shrink-0 text-[#3B1F11]" aria-hidden="true" />
              ) : null}
            </button>
          );
        })}
      </div>

      <button
        type="button"
        data-testid="preview-apply-recommended-hero"
        onClick={() => writeHeroBg(activeTheme.recommendedHeroId)}
        className="flex w-full cursor-pointer items-center justify-between rounded-[3px] border border-dashed border-[#C7B9A5] bg-[#FAF6F0] px-2.5 py-2 text-left text-[11.5px] font-medium text-[#3B1F11] transition-colors hover:border-[#3B1F11] hover:bg-[#F3EADD]"
      >
        <span className="truncate">
          Áp ảnh hợp tông: <strong>{recommendedHero.shortLabel}</strong>
        </span>
        <ImageIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      </button>

      <div className="rounded-[3px] border border-[#E5E0D7] bg-[#FAF8F4] p-2">
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <span className="text-[11px] font-bold uppercase tracking-[0.05em] text-[#3B1F11]">
            Màu Danh mục &amp; Cam kết (5★)
          </span>
          <span className="truncate text-[10px] font-medium text-[#63605A]">
            {activeWidgetTheme.shortLabel}
          </span>
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          {WIDGET_THEME_PRESETS.map((item) => {
            const isActive = item.id === widgetTheme;
            return (
              <button
                key={item.id}
                type="button"
                data-testid={`widget-theme-${item.id}`}
                aria-pressed={isActive}
                onClick={() => writeWidgetTheme(item.id)}
                className={`flex cursor-pointer flex-col gap-1 rounded-[3px] border p-1.5 text-left transition-colors ${
                  isActive
                    ? "border-[#3B1F11] bg-white shadow-xs ring-1 ring-[#3B1F11]/20"
                    : "border-[#E6E0D6] bg-white/75 hover:border-[#C7B9A5] hover:bg-white"
                }`}
              >
                <span className="flex w-full items-center gap-1" aria-hidden="true">
                  <span
                    style={{
                      background: item.headerSwatch,
                      borderBottom: `2px solid ${item.accentColor}`
                    }}
                    className="h-3.5 flex-1 rounded-[2px] border border-black/15"
                  />
                  <span
                    style={{ background: item.trustSwatch }}
                    className="h-3.5 w-5 shrink-0 rounded-[2px] border border-black/15"
                  />
                </span>
                <span className="flex items-center justify-between gap-1">
                  <span className="truncate text-[11px] font-semibold text-[#232220]">
                    {item.label}
                  </span>
                  {isActive ? (
                    <Check className="h-3 w-3 shrink-0 text-[#3B1F11]" aria-hidden="true" />
                  ) : null}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="rounded-[3px] border border-[#E5E0D7] bg-[#FAF8F4] p-2">
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <span className="text-[11px] font-bold uppercase tracking-[0.05em] text-[#3B1F11]">
            Kiểu Sidebar Danh mục &amp; Bộ lọc (5 kiểu)
          </span>
          <span className="truncate text-[10px] font-medium text-[#63605A]">
            {activeSidebarStyle.shortLabel}
          </span>
        </div>
        <div className="space-y-1.5">
          {SIDEBAR_STYLE_PRESETS.map((item) => {
            const isActive = item.id === sidebarStyle;
            return (
              <button
                key={item.id}
                type="button"
                data-testid={`sidebar-style-${item.id}`}
                aria-pressed={isActive}
                onClick={() => writeSidebarStyle(item.id)}
                className={`flex w-full cursor-pointer items-center gap-2.5 rounded-[3px] border px-2.5 py-2 text-left transition-colors ${
                  isActive
                    ? "border-[#3B1F11] bg-white shadow-xs ring-1 ring-[#3B1F11]/20"
                    : "border-[#ECE7DF] bg-white/85 hover:border-[#CFC8BC] hover:bg-white"
                }`}
              >
                <span
                  aria-hidden="true"
                  style={{
                    background: `linear-gradient(135deg, ${item.swatches[0]} 50%, ${item.swatches[1]} 50%)`
                  }}
                  className="h-5 w-5 shrink-0 rounded-full border border-black/20 shadow-xs"
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[11.5px] font-semibold text-[#232220]">
                    {item.label}
                  </span>
                  <span className="mt-0.5 block text-[10px] leading-snug text-[#5A5853]">
                    {item.desc}
                  </span>
                </span>
                {isActive ? (
                  <Check className="h-4 w-4 shrink-0 text-[#3B1F11]" aria-hidden="true" />
                ) : null}
              </button>
            );
          })}
        </div>
      </div>

      <div className="rounded-[3px] border border-[#E5E0D7] bg-[#FAF8F4] p-2">
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <span className="text-[11px] font-bold uppercase tracking-[0.05em] text-[#3B1F11]">
            Font chữ toàn trang (5 kiểu)
          </span>
          <span className="truncate text-[10px] font-medium text-[#63605A]">
            {activeFontPreset.pairLabel.split("·")[0]?.trim()}
          </span>
        </div>
        <div className="space-y-1.5">
          {FONT_PRESET_OPTIONS.map((item) => {
            const isActive = item.id === fontPreset;
            return (
              <button
                key={item.id}
                type="button"
                data-testid={`font-preset-${item.id}`}
                aria-pressed={isActive}
                onClick={() => writeFontPreset(item.id)}
                className={`flex w-full cursor-pointer items-start justify-between gap-2 rounded-[3px] border px-2.5 py-2 text-left transition-colors ${
                  isActive
                    ? "border-[#3B1F11] bg-white shadow-xs ring-1 ring-[#3B1F11]/20"
                    : "border-[#ECE7DF] bg-white/85 hover:border-[#CFC8BC] hover:bg-white"
                }`}
              >
                <span className="min-w-0 flex-1">
                  <span className="flex items-center justify-between gap-1.5">
                    <span className="truncate text-[11.5px] font-semibold text-[#232220]">
                      {item.label}
                    </span>
                  </span>
                  <span className="mt-0.5 block truncate text-[10px] font-medium text-[#63605A]">
                    {item.pairLabel}
                  </span>
                  <span className="mt-1 block rounded-[2px] border border-[#EFEAE1] bg-[#FAF8F4] px-2 py-1">
                    <span
                      style={{ fontFamily: item.previewSerif }}
                      className="block truncate text-[13px] font-semibold leading-snug text-[#3B1F11]"
                    >
                      Trà Tâm Giao · Ấm Tử Sa
                    </span>
                    <span
                      style={{ fontFamily: item.previewSans }}
                      className="block truncate text-[10.5px] leading-snug text-[#5A5853]"
                    >
                      Đất nguyên khoáng Nghi Hưng thủ công
                    </span>
                  </span>
                </span>
                {isActive ? (
                  <Check className="mt-0.5 h-4 w-4 shrink-0 text-[#3B1F11]" aria-hidden="true" />
                ) : null}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function HeaderTabPanel({
  headerSubTab,
  setHeaderSubTab
}: {
  headerSubTab: HeaderSubTab;
  setHeaderSubTab: (next: HeaderSubTab) => void;
}) {
  const hdrLayout = useSyncExternalStore(
    subscribeHeaderLayout,
    readHeaderLayoutSnapshot,
    getServerHeaderLayoutSnapshot
  );
  const brandStack = useSyncExternalStore(
    subscribeBrandStack,
    readBrandStackSnapshot,
    getServerBrandStackSnapshot
  );
  const hdrTopBg = useSyncExternalStore(
    subscribeHeaderTopBg,
    readHeaderTopBgSnapshot,
    getServerHeaderTopBgSnapshot
  );
  const navAlign = useSyncExternalStore(
    subscribeNavAlign,
    readNavAlignSnapshot,
    getServerNavAlignSnapshot
  );
  const navSpacing = useSyncExternalStore(
    subscribeNavSpacing,
    readNavSpacingSnapshot,
    getServerNavSpacingSnapshot
  );
  const hdrHeight = useSyncExternalStore(
    subscribeHeaderHeight,
    readHeaderHeightSnapshot,
    getServerHeaderHeightSnapshot
  );
  const hdrWidth = useSyncExternalStore(
    subscribeHeaderWidth,
    readHeaderWidthSnapshot,
    getServerHeaderWidthSnapshot
  );

  const isTwoTier = hdrLayout !== "single-row";
  const activeHdrHeight = getHeaderHeightPreset(hdrHeight);
  const activeHdrWidth = getHeaderWidthPreset(hdrWidth);

  return (
    <div className="space-y-2.5">
      <div className="grid grid-cols-2 gap-1 rounded-[3px] border border-[#E5E0D7] bg-[#F6F4EE] p-1">
        <button
          type="button"
          data-testid="hdr-subtab-layout"
          aria-pressed={headerSubTab === "layout"}
          onClick={() => setHeaderSubTab("layout")}
          className={`cursor-pointer rounded-[2px] px-2 py-1.5 text-[11px] font-semibold transition-colors ${
            headerSubTab === "layout"
              ? "bg-[#3B1F11] text-[#FAF3E6]"
              : "text-[#5A5853] hover:text-[#232220]"
          }`}
        >
          Bố cục &amp; Cỡ
        </button>
        <button
          type="button"
          data-testid="hdr-subtab-frame"
          aria-pressed={headerSubTab === "frame"}
          onClick={() => setHeaderSubTab("frame")}
          className={`cursor-pointer rounded-[2px] px-2 py-1.5 text-[11px] font-semibold transition-colors ${
            headerSubTab === "frame"
              ? "bg-[#3B1F11] text-[#FAF3E6]"
              : "text-[#5A5853] hover:text-[#232220]"
          }`}
        >
          Khung &amp; Hồi văn (8)
        </button>
      </div>

      {headerSubTab === "layout" ? (
        <div className="space-y-2.5">
          <div>
            <p className="mb-1.5 text-[10.5px] font-bold uppercase tracking-[0.06em] text-[#3B1F11]">
              Mẫu bố cục Header (4 kiểu)
            </p>
            <div className="grid grid-cols-1 gap-1.5">
              {HEADER_LAYOUT_PRESETS.map((item) => {
                const isActive = item.id === hdrLayout;
                return (
                  <button
                    key={item.id}
                    type="button"
                    data-testid={`hdr-layout-${item.id}`}
                    aria-pressed={isActive}
                    onClick={() => writeHeaderLayout(item.id)}
                    className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-[3px] border px-2.5 py-2 text-left transition-colors ${
                      isActive
                        ? "border-[#3B1F11] bg-[#FAF4EC]"
                        : "border-[#ECE7DF] bg-white hover:border-[#CFC8BC] hover:bg-[#FAF8F4]"
                    }`}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block text-xs font-semibold text-[#232220]">
                        {item.label}
                      </span>
                      <span className="mt-0.5 block text-[10.5px] leading-snug text-[#5A5853]">
                        {item.desc}
                      </span>
                    </span>
                    {isActive ? (
                      <Check className="h-4 w-4 shrink-0 text-[#3B1F11]" aria-hidden="true" />
                    ) : null}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="rounded-[3px] border border-[#E5E0D7] bg-[#FAF8F4] p-2">
            <p className="mb-1.5 text-[10.5px] font-bold uppercase tracking-[0.05em] text-[#3B1F11]">
              Vị trí chữ &ldquo;Trà Tâm Giao&rdquo; với Logo
            </p>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                data-testid="brand-stack-inline"
                aria-pressed={brandStack === "inline"}
                onClick={() => writeBrandStack("inline")}
                className={`cursor-pointer rounded-[2px] border px-2 py-1.5 text-[11px] font-semibold transition-colors ${
                  brandStack === "inline"
                    ? "border-[#3B1F11] bg-[#3B1F11] text-[#FAF3E6]"
                    : "border-[#E3DDD2] bg-white text-[#5A5853] hover:border-[#3B1F11]"
                }`}
              >
                Chữ ngang cạnh Logo
              </button>
              <button
                type="button"
                data-testid="brand-stack-stacked"
                aria-pressed={brandStack === "stacked"}
                onClick={() => writeBrandStack("stacked")}
                className={`cursor-pointer rounded-[2px] border px-2 py-1.5 text-[11px] font-semibold transition-colors ${
                  brandStack === "stacked"
                    ? "border-[#3B1F11] bg-[#3B1F11] text-[#FAF3E6]"
                    : "border-[#E3DDD2] bg-white text-[#5A5853] hover:border-[#3B1F11]"
                }`}
              >
                Chữ nằm dưới Logo
              </button>
            </div>
          </div>

          <div className="rounded-[3px] border border-[#E5E0D7] bg-[#FAF8F4] p-2">
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <span className="text-[10.5px] font-bold uppercase tracking-[0.05em] text-[#3B1F11]">
                Màu tầng trên Header
              </span>
              <span className="text-[10px] text-[#63605A]">
                {isTwoTier ? "Đang áp dụng" : "Tự bật 2 tầng khi chọn"}
              </span>
            </div>
            <div className="grid grid-cols-4 gap-1">
              {HEADER_TOP_BG_PRESETS.map((item) => {
                const isActive = item.id === hdrTopBg;
                return (
                  <button
                    key={item.id}
                    type="button"
                    data-testid={`hdr-top-bg-${item.id}`}
                    aria-pressed={isActive}
                    onClick={() => {
                      writeHeaderTopBg(item.id);
                      if (!isTwoTier) {
                        writeHeaderLayout("two-tier-center");
                      }
                    }}
                    className={`flex cursor-pointer flex-col items-center gap-1 rounded-[3px] border px-1 py-1.5 text-center transition-colors ${
                      isActive
                        ? "border-[#3B1F11] bg-white shadow-xs"
                        : "border-transparent hover:border-[#D5CEC2] hover:bg-white/70"
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      style={{ background: item.swatch }}
                      className="h-4 w-4 rounded-full border border-black/20"
                    />
                    <span className="w-full truncate text-[10px] font-medium text-[#232220]">
                      {item.label}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-2 rounded-[3px] border border-[#E5E0D7] bg-[#FAF8F4] p-2">
            <div>
              <div className="mb-1 flex items-center justify-between">
                <span className="text-[10.5px] font-bold uppercase tracking-[0.05em] text-[#3B1F11]">
                  Căn lề thanh Menu (2 tầng)
                </span>
              </div>
              <div className="grid grid-cols-5 gap-1">
                {NAV_ALIGN_PRESETS.map((item) => {
                  const isActive = item.id === navAlign;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      data-testid={`nav-align-${item.id}`}
                      aria-pressed={isActive}
                      onClick={() => {
                        writeNavAlign(item.id);
                        if (!isTwoTier && item.id !== "auto") {
                          writeHeaderLayout("two-tier-center");
                        }
                      }}
                      className={`cursor-pointer rounded-[2px] border px-1 py-1 text-center text-[10px] font-semibold transition-colors ${
                        isActive
                          ? "border-[#3B1F11] bg-[#3B1F11] text-[#FAF3E6]"
                          : "border-[#E3DDD2] bg-white text-[#5A5853] hover:border-[#3B1F11]"
                      }`}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <span className="mb-1 block text-[10.5px] font-bold uppercase tracking-[0.05em] text-[#3B1F11]">
                Khoảng cách các mục Menu
              </span>
              <div className="grid grid-cols-4 gap-1">
                {NAV_SPACING_PRESETS.map((item) => {
                  const isActive = item.id === navSpacing;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      data-testid={`nav-spacing-${item.id}`}
                      aria-pressed={isActive}
                      onClick={() => writeNavSpacing(item.id)}
                      className={`cursor-pointer rounded-[2px] border px-1 py-1 text-center text-[10px] font-semibold transition-colors ${
                        isActive
                          ? "border-[#3B1F11] bg-[#3B1F11] text-[#FAF3E6]"
                          : "border-[#E3DDD2] bg-white text-[#5A5853] hover:border-[#3B1F11]"
                      }`}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between">
                <span className="text-[10.5px] font-bold uppercase tracking-[0.05em] text-[#3B1F11]">
                  Độ dày &amp; Bề rộng Header
                </span>
                <span className="font-mono text-[10px] text-[#63605A]">
                  {activeHdrHeight.shortPx} / {activeHdrWidth.shortPx}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-1">
                {HEADER_HEIGHT_PRESETS.map((item) => {
                  const isActive = item.id === hdrHeight;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      data-testid={`hdr-height-${item.id}`}
                      aria-pressed={isActive}
                      onClick={() => writeHeaderHeight(item.id)}
                      className={`cursor-pointer rounded-[2px] border px-1.5 py-1 text-[10.5px] font-semibold transition-colors ${
                        isActive
                          ? "border-[#3B1F11] bg-[#3B1F11] text-[#FAF3E6]"
                          : "border-[#E3DDD2] bg-white text-[#5A5853] hover:border-[#3B1F11]"
                      }`}
                    >
                      {item.label} {item.shortPx}
                    </button>
                  );
                })}
              </div>
              <div className="mt-1 grid grid-cols-3 gap-1">
                {HEADER_WIDTH_PRESETS.map((item) => {
                  const isActive = item.id === hdrWidth;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      data-testid={`hdr-width-${item.id}`}
                      aria-pressed={isActive}
                      onClick={() => writeHeaderWidth(item.id)}
                      className={`cursor-pointer rounded-[2px] border px-1.5 py-1 text-[10.5px] font-semibold transition-colors ${
                        isActive
                          ? "border-[#3B1F11] bg-[#3B1F11] text-[#FAF3E6]"
                          : "border-[#E3DDD2] bg-white text-[#5A5853] hover:border-[#3B1F11]"
                      }`}
                    >
                      {item.shortPx}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      ) : (
        <HeaderFramePanel />
      )}
    </div>
  );
}

function HeroTabPanel() {
  const heroLayout = useSyncExternalStore(
    subscribeHeroLayout,
    readHeroLayoutSnapshot,
    getServerHeroLayoutSnapshot
  );
  const heroGap = useSyncExternalStore(
    subscribeHeroGap,
    readHeroGapSnapshot,
    getServerHeroGapSnapshot
  );
  const heroCaption = useSyncExternalStore(
    subscribeHeroCaption,
    readHeroCaptionSnapshot,
    getServerHeroCaptionSnapshot
  );
  const heroId = useSyncExternalStore(
    subscribeHeroBg,
    readHeroBgSnapshot,
    getServerHeroBgSnapshot
  );

  const activeHeroLayout = getHeroLayoutPreset(heroLayout);

  return (
    <div className="space-y-2.5">
      <div className="rounded-[3px] border border-[#E5E0D7] bg-[#FAF8F4] p-2">
        <div className="mb-1.5 flex items-center justify-between">
          <span className="text-[11px] font-bold uppercase tracking-[0.05em] text-[#3B1F11]">
            Độ rộng &amp; tỷ lệ khung Hero
          </span>
          <span className="font-mono text-[10px] text-[#63605A]">{activeHeroLayout.shortPx}</span>
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          {HERO_LAYOUT_PRESETS.map((item) => {
            const isActive = item.id === heroLayout;
            return (
              <button
                key={item.id}
                type="button"
                data-testid={`hero-layout-${item.id}`}
                aria-pressed={isActive}
                onClick={() => writeHeroLayout(item.id)}
                className={`flex cursor-pointer flex-col rounded-[3px] border px-2 py-1.5 text-left transition-colors ${
                  isActive
                    ? "border-[#3B1F11] bg-white shadow-xs"
                    : "border-[#E6E0D6] bg-white/60 hover:border-[#C7B9A5] hover:bg-white"
                }`}
              >
                <span className="flex items-center justify-between gap-1">
                  <span className="truncate text-[11px] font-semibold text-[#232220]">
                    {item.label}
                  </span>
                  <span className="shrink-0 font-mono text-[9.5px] font-semibold text-[#3B1F11]">
                    {item.shortPx}
                  </span>
                </span>
                <span className="mt-0.5 truncate text-[10px] text-[#63605A]">{item.desc}</span>
              </button>
            );
          })}
        </div>

        <div className="mt-2">
          <div className="mb-1 flex items-center justify-between">
            <span className="text-[10.5px] font-bold uppercase tracking-[0.05em] text-[#3B1F11]">
              Khoảng cách Hero với Header
            </span>
            <span className="font-mono text-[10px] text-[#63605A]">{heroGap}px</span>
          </div>
          <div className="grid grid-cols-5 gap-1">
            {HERO_GAP_PRESETS.map((item) => {
              const isActive = item.id === heroGap;
              return (
                <button
                  key={item.id}
                  type="button"
                  data-testid={`hero-gap-${item.id}`}
                  aria-pressed={isActive}
                  onClick={() => writeHeroGap(item.id)}
                  className={`cursor-pointer rounded-[2px] border px-1 py-1 text-center text-[10px] font-semibold transition-colors ${
                    isActive
                      ? "border-[#3B1F11] bg-[#3B1F11] text-[#FAF3E6]"
                      : "border-[#E3DDD2] bg-white text-[#5A5853] hover:border-[#3B1F11]"
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>
        </div>

        <button
          type="button"
          data-testid="hero-caption-toggle"
          aria-pressed={heroCaption === "show"}
          onClick={() => writeHeroCaption(heroCaption === "show" ? "hide" : "show")}
          className="mt-2 flex w-full cursor-pointer items-center justify-between rounded-[2px] border border-[#E5E0D7] bg-white px-2.5 py-1.5 text-[11px] font-medium text-[#232220] transition-colors hover:border-[#3B1F11]"
        >
          <span>Chữ thơ trên ảnh Hero</span>
          <span
            className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
              heroCaption === "show"
                ? "bg-[#3B1F11] text-[#F5B332]"
                : "bg-[#E6E0D6] text-[#5A5853]"
            }`}
          >
            {heroCaption === "show" ? "HIỆN" : "ẨN"}
          </span>
        </button>
      </div>

      <p className="text-[11px] text-[#63605A]">
        Chọn ảnh nền Hero trên trang chủ ({HERO_BG_PRESETS.length} ảnh: ảnh trên mạng, ảnh ấm của shop, ảnh cũ):
      </p>
      <div className="grid grid-cols-2 gap-2">
        {HERO_PRESETS_TEAPOT_FIRST.map((item) => {
          const isActive = item.id === heroId;
          return (
            <button
              key={item.id}
              type="button"
              data-testid={`hero-preset-${item.id}`}
              aria-pressed={isActive}
              onClick={() => writeHeroBg(item.id)}
              className={`group flex cursor-pointer flex-col overflow-hidden rounded-[3px] border text-left transition-all ${
                isActive
                  ? "border-[#3B1F11] ring-1 ring-[#3B1F11]"
                  : "border-[#E4DFD6] hover:border-[#A89C8B]"
              }`}
            >
              <span className="relative block aspect-[16/9] w-full overflow-hidden bg-[#2C2A27]">
                <Image
                  src={item.src}
                  alt={item.label}
                  width={160}
                  height={90}
                  sizes="160px"
                  className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                />
                {isActive ? (
                  <span className="absolute right-1 top-1 inline-flex h-5 w-5 items-center justify-center rounded-full bg-[#3B1F11] text-[#FAF3E6] shadow">
                    <Check className="h-3 w-3" aria-hidden="true" />
                  </span>
                ) : null}
              </span>
              <span className="block bg-white px-2 py-1.5">
                <span className="block truncate text-[11.5px] font-semibold text-[#232220]">
                  {item.label}
                </span>
                <span className="block truncate text-[10px] text-[#63605A]">{item.desc}</span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function PdpStudioSubPanel() {
  const pdpBuyTone = useSyncExternalStore(
    subscribePdpBuyTone,
    readPdpBuyToneSnapshot,
    getServerPdpBuyToneSnapshot
  );
  const pdpBadgePos = useSyncExternalStore(
    subscribePdpBadgePos,
    readPdpBadgePosSnapshot,
    getServerPdpBadgePosSnapshot
  );
  const pdpGalleryAnim = useSyncExternalStore(
    subscribePdpGalleryAnim,
    readPdpGalleryAnimSnapshot,
    getServerPdpGalleryAnimSnapshot
  );
  const pdpAutoplay = useSyncExternalStore(
    subscribePdpAutoplay,
    readPdpAutoplaySnapshot,
    getServerPdpAutoplaySnapshot
  );
  const pdpThumbTrigger = useSyncExternalStore(
    subscribePdpThumbTrigger,
    readPdpThumbTriggerSnapshot,
    getServerPdpThumbTriggerSnapshot
  );
  const pdpInfoGap = useSyncExternalStore(
    subscribePdpInfoGap,
    readPdpInfoGapSnapshot,
    getServerPdpInfoGapSnapshot
  );
  const pdpSpecDensity = useSyncExternalStore(
    subscribePdpSpecDensity,
    readPdpSpecDensitySnapshot,
    getServerPdpSpecDensitySnapshot
  );
  const pdpImgFrame = useSyncExternalStore(
    subscribePdpImgFrame,
    readPdpImgFrameSnapshot,
    getServerPdpImgFrameSnapshot
  );

  const activeBuyTone = getPdpBuyTonePreset(pdpBuyTone);
  const activeBadgePos = getPdpBadgePosPreset(pdpBadgePos);
  const activeGalleryAnim = getPdpGalleryAnimPreset(pdpGalleryAnim);
  const activeInfoGap = getPdpInfoGapPreset(pdpInfoGap);
  const activeSpecDensity = getPdpSpecDensityPreset(pdpSpecDensity);
  const activeImgFrame = getPdpImgFramePreset(pdpImgFrame);

  return (
    <div className="space-y-2.5">
      {/* 1. Màu nút Mua ngay */}
      <div className="rounded-[3px] border border-[#E5E0D7] bg-[#FAF8F4] p-2">
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <span className="text-[10.5px] font-bold uppercase tracking-[0.05em] text-[#3B1F11]">
            Màu nút Mua ngay
          </span>
          <span className="truncate text-[10px] font-medium text-[#63605A]">
            {activeBuyTone.label}
          </span>
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          {PDP_BUY_TONE_PRESETS.map((item) => {
            const isActive = item.id === pdpBuyTone;
            return (
              <button
                key={item.id}
                type="button"
                data-testid={`pdp-buy-tone-${item.id}`}
                aria-pressed={isActive}
                title={item.desc}
                onClick={() => writePdpBuyTone(item.id)}
                className={`flex cursor-pointer items-center gap-1.5 rounded-[3px] border px-2 py-1.5 text-left transition-colors ${
                  isActive
                    ? "border-[#3B1F11] bg-white shadow-xs ring-1 ring-[#3B1F11]/20"
                    : "border-[#E6E0D6] bg-white/80 hover:border-[#C7B9A5] hover:bg-white"
                }`}
              >
                <span
                  aria-hidden="true"
                  style={{ backgroundColor: item.swatch }}
                  className="h-3.5 w-3.5 shrink-0 rounded-full border border-[#D8B46A]"
                />
                <span className="min-w-0 flex-1 truncate text-[10.5px] font-semibold text-[#232220]">
                  {item.label}
                </span>
                {isActive ? (
                  <Check className="h-3 w-3 shrink-0 text-[#3B1F11]" aria-hidden="true" />
                ) : null}
              </button>
            );
          })}
        </div>
        <p className="mt-1 text-[10px] leading-snug text-[#63605A]">{activeBuyTone.desc}</p>
      </div>

      {/* 2. Vị trí Badge kho (Chi tiết SP) */}
      <div className="rounded-[3px] border border-[#E5E0D7] bg-[#FAF8F4] p-2">
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <span className="text-[10.5px] font-bold uppercase tracking-[0.05em] text-[#3B1F11]">
            Vị trí Badge kho (Chi tiết SP)
          </span>
          <span className="truncate text-[10px] font-medium text-[#63605A]">
            {activeBadgePos.label}
          </span>
        </div>
        <div className="flex flex-wrap gap-1">
          {PDP_BADGE_POS_PRESETS.map((item) => {
            const isActive = item.id === pdpBadgePos;
            return (
              <button
                key={item.id}
                type="button"
                data-testid={`pdp-badge-pos-${item.id}`}
                aria-pressed={isActive}
                title={item.desc}
                onClick={() => writePdpBadgePos(item.id)}
                className={`cursor-pointer rounded-[2px] border px-2 py-1 text-[10.5px] font-semibold transition-colors ${
                  isActive
                    ? "border-[#3B1F11] bg-[#3B1F11] text-[#FAF3E6]"
                    : "border-[#E3DDD2] bg-white text-[#5A5853] hover:border-[#3B1F11] hover:text-[#232220]"
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>
        <p className="mt-1 text-[10px] leading-snug text-[#63605A]">{activeBadgePos.desc}</p>
      </div>

      {/* 3. Hiệu ứng chuyển ảnh SP */}
      <div className="rounded-[3px] border border-[#E5E0D7] bg-[#FAF8F4] p-2">
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <span className="text-[10.5px] font-bold uppercase tracking-[0.05em] text-[#3B1F11]">
            Hiệu ứng chuyển ảnh SP
          </span>
          <span className="truncate text-[10px] font-medium text-[#63605A]">
            {activeGalleryAnim.label}
          </span>
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          {PDP_GALLERY_ANIM_PRESETS.map((item) => {
            const isActive = item.id === pdpGalleryAnim;
            return (
              <button
                key={item.id}
                type="button"
                data-testid={`pdp-gallery-anim-${item.id}`}
                aria-pressed={isActive}
                title={item.desc}
                onClick={() => writePdpGalleryAnim(item.id)}
                className={`flex cursor-pointer flex-col justify-between gap-0.5 rounded-[3px] border p-1.5 text-left transition-colors ${
                  isActive
                    ? "border-[#3B1F11] bg-[#3B1F11] text-white shadow-xs"
                    : "border-[#ECE7DF] bg-white text-[#232220] hover:border-[#C7B9A5] hover:bg-[#FAF6F0]"
                }`}
              >
                <span className="flex items-start justify-between gap-1">
                  <span className="text-[10.5px] font-semibold leading-snug">{item.label}</span>
                  {isActive ? (
                    <Check
                      className="mt-0.5 h-3 w-3 shrink-0 text-[#F5B332]"
                      aria-hidden="true"
                    />
                  ) : null}
                </span>
                <span
                  className={`line-clamp-2 text-[9.5px] leading-snug ${
                    isActive ? "text-[#F7DDC5]" : "text-[#5A5853]"
                  }`}
                >
                  {item.desc}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* 4. Tự động chuyển ảnh (4.5s) */}
      <div className="rounded-[3px] border border-[#E5E0D7] bg-[#FAF8F4] p-2">
        <p className="mb-1.5 text-[10.5px] font-bold uppercase tracking-[0.05em] text-[#3B1F11]">
          Tự động chuyển ảnh (4.5s)
        </p>
        <div className="grid grid-cols-2 gap-1">
          <button
            type="button"
            data-testid="pdp-autoplay-on"
            aria-pressed={pdpAutoplay === "on"}
            onClick={() => writePdpAutoplay("on")}
            className={`cursor-pointer rounded-[2px] border px-2 py-1.5 text-[10.5px] font-semibold transition-colors ${
              pdpAutoplay === "on"
                ? "border-[#3B1F11] bg-[#3B1F11] text-[#FAF3E6]"
                : "border-[#E3DDD2] bg-white text-[#5A5853] hover:border-[#3B1F11] hover:text-[#232220]"
            }`}
          >
            Bật tự động
          </button>
          <button
            type="button"
            data-testid="pdp-autoplay-off"
            aria-pressed={pdpAutoplay === "off"}
            onClick={() => writePdpAutoplay("off")}
            className={`cursor-pointer rounded-[2px] border px-2 py-1.5 text-[10.5px] font-semibold transition-colors ${
              pdpAutoplay === "off"
                ? "border-[#3B1F11] bg-[#3B1F11] text-[#FAF3E6]"
                : "border-[#E3DDD2] bg-white text-[#5A5853] hover:border-[#3B1F11] hover:text-[#232220]"
            }`}
          >
            Tắt (Tự bấm)
          </button>
        </div>
      </div>

      {/* 5. Tương tác ảnh nhỏ (Thumbnail) */}
      <div className="rounded-[3px] border border-[#E5E0D7] bg-[#FAF8F4] p-2">
        <p className="mb-1.5 text-[10.5px] font-bold uppercase tracking-[0.05em] text-[#3B1F11]">
          Tương tác ảnh nhỏ (Thumbnail)
        </p>
        <div className="grid grid-cols-2 gap-1">
          <button
            type="button"
            data-testid="pdp-thumb-trigger-click"
            aria-pressed={pdpThumbTrigger === "click"}
            onClick={() => writePdpThumbTrigger("click")}
            className={`cursor-pointer rounded-[2px] border px-2 py-1.5 text-[10.5px] font-semibold transition-colors ${
              pdpThumbTrigger === "click"
                ? "border-[#3B1F11] bg-[#3B1F11] text-[#FAF3E6]"
                : "border-[#E3DDD2] bg-white text-[#5A5853] hover:border-[#3B1F11] hover:text-[#232220]"
            }`}
          >
            Click chọn ảnh
          </button>
          <button
            type="button"
            data-testid="pdp-thumb-trigger-hover"
            aria-pressed={pdpThumbTrigger === "hover"}
            onClick={() => writePdpThumbTrigger("hover")}
            className={`cursor-pointer rounded-[2px] border px-2 py-1.5 text-[10.5px] font-semibold transition-colors ${
              pdpThumbTrigger === "hover"
                ? "border-[#3B1F11] bg-[#3B1F11] text-[#FAF3E6]"
                : "border-[#E3DDD2] bg-white text-[#5A5853] hover:border-[#3B1F11] hover:text-[#232220]"
            }`}
          >
            Hover lướt xem
          </button>
        </div>
      </div>

      {/* 6. Khoảng cách các mục (Chi tiết SP) */}
      <div className="rounded-[3px] border border-[#E5E0D7] bg-[#FAF8F4] p-2">
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <span className="text-[10.5px] font-bold uppercase tracking-[0.05em] text-[#3B1F11]">
            Khoảng cách các mục (Chi tiết SP)
          </span>
          <span className="truncate text-[10px] font-medium text-[#63605A]">
            {activeInfoGap.label}
          </span>
        </div>
        <div className="grid grid-cols-3 gap-1">
          {PDP_INFO_GAP_PRESETS.map((item) => {
            const isActive = item.id === pdpInfoGap;
            return (
              <button
                key={item.id}
                type="button"
                data-testid={`pdp-info-gap-${item.id}`}
                aria-pressed={isActive}
                title={item.desc}
                onClick={() => writePdpInfoGap(item.id)}
                className={`cursor-pointer rounded-[2px] border px-1.5 py-1.5 text-center text-[10.5px] font-semibold transition-colors ${
                  isActive
                    ? "border-[#3B1F11] bg-[#3B1F11] text-[#FAF3E6]"
                    : "border-[#E3DDD2] bg-white text-[#5A5853] hover:border-[#3B1F11] hover:text-[#232220]"
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>
        <p className="mt-1 text-[10px] leading-snug text-[#63605A]">{activeInfoGap.desc}</p>
      </div>

      {/* 7. Độ thoáng bảng thông số */}
      <div className="rounded-[3px] border border-[#E5E0D7] bg-[#FAF8F4] p-2">
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <span className="text-[10.5px] font-bold uppercase tracking-[0.05em] text-[#3B1F11]">
            Độ thoáng bảng thông số
          </span>
          <span className="truncate text-[10px] font-medium text-[#63605A]">
            {activeSpecDensity.label}
          </span>
        </div>
        <div className="grid grid-cols-3 gap-1">
          {PDP_SPEC_DENSITY_PRESETS.map((item) => {
            const isActive = item.id === pdpSpecDensity;
            return (
              <button
                key={item.id}
                type="button"
                data-testid={`pdp-spec-density-${item.id}`}
                aria-pressed={isActive}
                title={item.desc}
                onClick={() => writePdpSpecDensity(item.id)}
                className={`cursor-pointer rounded-[2px] border px-1.5 py-1.5 text-center text-[10.5px] font-semibold transition-colors ${
                  isActive
                    ? "border-[#3B1F11] bg-[#3B1F11] text-[#FAF3E6]"
                    : "border-[#E3DDD2] bg-white text-[#5A5853] hover:border-[#3B1F11] hover:text-[#232220]"
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>
        <p className="mt-1 text-[10px] leading-snug text-[#63605A]">{activeSpecDensity.desc}</p>
      </div>

      {/* 8. Kiểu viền / khung ảnh SP */}
      <div className="rounded-[3px] border border-[#E5E0D7] bg-[#FAF8F4] p-2">
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <span className="text-[10.5px] font-bold uppercase tracking-[0.05em] text-[#3B1F11]">
            Kiểu viền / khung ảnh SP
          </span>
          <span className="truncate text-[10px] font-medium text-[#63605A]">
            {activeImgFrame.label}
          </span>
        </div>
        <div className="flex flex-wrap gap-1">
          {PDP_IMG_FRAME_PRESETS.map((item) => {
            const isActive = item.id === pdpImgFrame;
            return (
              <button
                key={item.id}
                type="button"
                data-testid={`pdp-img-frame-${item.id}`}
                aria-pressed={isActive}
                title={item.desc}
                onClick={() => writePdpImgFrame(item.id)}
                className={`cursor-pointer rounded-[2px] border px-2 py-1 text-[10.5px] font-semibold transition-colors ${
                  isActive
                    ? "border-[#3B1F11] bg-[#3B1F11] text-[#FAF3E6]"
                    : "border-[#E3DDD2] bg-white text-[#5A5853] hover:border-[#3B1F11] hover:text-[#232220]"
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>
        <p className="mt-1 text-[10px] leading-snug text-[#63605A]">{activeImgFrame.desc}</p>
      </div>
    </div>
  );
}

function FrameTabPanel({
  frameSubTab,
  setFrameSubTab,
  pinCategoryMenu,
  setPinCategoryMenu
}: {
  frameSubTab: FrameSubTab;
  setFrameSubTab: (next: FrameSubTab) => void;
  pinCategoryMenu: boolean;
  setPinCategoryMenu: (updater: (prev: boolean) => boolean) => void;
}) {
  const catBtnStyle = useSyncExternalStore(
    subscribeCatBtnStyle,
    readCatBtnStyleSnapshot,
    getServerCatBtnStyleSnapshot
  );
  const catBtnIcon = useSyncExternalStore(
    subscribeCatBtnIcon,
    readCatBtnIconSnapshot,
    getServerCatBtnIconSnapshot
  );
  const catGapX = useSyncExternalStore(subStudio, readCatGapXSnapshot, getServerCatGapSnapshot);
  const catGapY = useSyncExternalStore(subStudio, readCatGapYSnapshot, getServerCatGapSnapshot);
  const catMenuStyle = useSyncExternalStore(
    subscribeCatMenuStyle,
    readCatMenuStyleSnapshot,
    getServerCatMenuStyleSnapshot
  );
  const catHover = useSyncExternalStore(
    subscribeCatHover,
    readCatHoverSnapshot,
    getServerCatHoverSnapshot
  );
  const hoverPreset = useSyncExternalStore(
    subscribeHoverPreset,
    readHoverPresetSnapshot,
    getServerHoverPresetSnapshot
  );
  const oosStyle = useSyncExternalStore(
    subscribeOosStyle,
    readOosStyleSnapshot,
    getServerOosStyleSnapshot
  );
  const oosSealVariant = useSyncExternalStore(
    subscribeOosSealVariant,
    readOosSealVariantSnapshot,
    getServerOosSealVariantSnapshot
  );
  const stockBadgeStyle = useSyncExternalStore(
    subscribeStockBadgeStyle,
    readStockBadgeStyleSnapshot,
    getServerStockBadgeStyleSnapshot
  );
  const promoRibbon = useSyncExternalStore(
    subscribePromoRibbon,
    readPromoRibbonSnapshot,
    getServerPromoRibbonSnapshot
  );
  const promoStyle = useSyncExternalStore(
    subscribePromoStyle,
    readPromoStyleSnapshot,
    getServerPromoStyleSnapshot
  );
  const promoTone = useSyncExternalStore(
    subscribePromoTone,
    readPromoToneSnapshot,
    getServerPromoToneSnapshot
  );
  const cardSwapImg = useSyncExternalStore(
    subscribeCardSwapImg,
    readCardSwapImgSnapshot,
    getServerCardSwapImgSnapshot
  );
  const cardShine = useSyncExternalStore(
    subscribeCardShine,
    readCardShineSnapshot,
    getServerCardShineSnapshot
  );

  const activeOosStyle = getOosStylePreset(oosStyle);
  const activeOosSealVariant = getOosSealVariantPreset(oosSealVariant);
  const activePromoStyle = getPromoStylePreset(promoStyle);
  const activePromoTone = getPromoTonePreset(promoTone);
  const activeStockBadgeStyle = getStockBadgeStylePreset(stockBadgeStyle);

  return (
    <div className="space-y-2.5">
      <div className="grid grid-cols-4 gap-1 rounded-[3px] border border-[#E5E0D7] bg-[#F6F4EE] p-1">
        <button
          type="button"
          data-testid="frame-subtab-header"
          aria-pressed={frameSubTab === "header"}
          onClick={() => setFrameSubTab("header")}
          className={`cursor-pointer whitespace-nowrap rounded-[2px] px-1 py-1.5 text-[10px] font-semibold transition-colors ${
            frameSubTab === "header"
              ? "bg-[#3B1F11] text-[#FAF3E6]"
              : "text-[#5A5853] hover:text-[#232220]"
          }`}
        >
          Header (8)
        </button>
        <button
          type="button"
          data-testid="frame-subtab-category"
          aria-pressed={frameSubTab === "category"}
          onClick={() => setFrameSubTab("category")}
          className={`cursor-pointer whitespace-nowrap rounded-[2px] px-1 py-1.5 text-[10px] font-semibold transition-colors ${
            frameSubTab === "category"
              ? "bg-[#3B1F11] text-[#FAF3E6]"
              : "text-[#5A5853] hover:text-[#232220]"
          }`}
        >
          Danh mục (5)
        </button>
        <button
          type="button"
          data-testid="frame-subtab-product"
          aria-pressed={frameSubTab === "product"}
          onClick={() => setFrameSubTab("product")}
          className={`cursor-pointer whitespace-nowrap rounded-[2px] px-1 py-1.5 text-[10px] font-semibold transition-colors ${
            frameSubTab === "product"
              ? "bg-[#3B1F11] text-[#FAF3E6]"
              : "text-[#5A5853] hover:text-[#232220]"
          }`}
        >
          Sản phẩm (5)
        </button>
        <button
          type="button"
          data-testid="frame-subtab-pdp"
          aria-pressed={frameSubTab === "pdp"}
          onClick={() => setFrameSubTab("pdp")}
          className={`cursor-pointer whitespace-nowrap rounded-[2px] px-1 py-1.5 text-[10px] font-semibold transition-colors ${
            frameSubTab === "pdp"
              ? "bg-[#3B1F11] text-[#FAF3E6]"
              : "text-[#5A5853] hover:text-[#232220]"
          }`}
        >
          Chi tiết SP
        </button>
      </div>

      {frameSubTab === "header" ? <HeaderFramePanel /> : null}

      {frameSubTab === "pdp" ? <PdpStudioSubPanel /> : null}

      {frameSubTab === "category" ? (
        <div className="space-y-2.5">
          <div className="rounded-[3px] border border-[#E5E0D7] bg-[#FAF8F4] p-2">
            <p className="mb-1.5 text-[10.5px] font-bold uppercase tracking-[0.05em] text-[#3B1F11]">
              Mẫu menu danh mục (9 mẫu)
            </p>
            <div className="flex flex-wrap gap-1">
              {CAT_MENU_STYLE_PRESETS.map((item) => {
                const isActive = item.id === catMenuStyle;
                return (
                  <button
                    key={item.id}
                    type="button"
                    data-testid={`cat-menu-style-${item.id}`}
                    aria-pressed={isActive}
                    title={item.desc}
                    onClick={() => writeCatMenuStyle(item.id)}
                    className={`cursor-pointer rounded-[2px] border px-2 py-1 text-[10.5px] font-semibold transition-colors ${
                      isActive
                        ? "border-[#3B1F11] bg-[#3B1F11] text-[#FAF3E6]"
                        : "border-[#E3DDD2] bg-white text-[#5A5853] hover:border-[#3B1F11]"
                    }`}
                  >
                    {item.shortLabel}
                  </button>
                );
              })}
            </div>
            {catMenuStyle.startsWith("children") ? (
              <div className="mt-2 space-y-1.5 border-t border-[#E5E0D7] pt-2">
                {(
                  [
                    { axis: "x", label: "Giãn cách ngang", value: catGapX, write: writeCatGapX },
                    { axis: "y", label: "Giãn cách dọc", value: catGapY, write: writeCatGapY }
                  ] as const
                ).map((row) => (
                  <div key={row.axis} role="group" aria-label={row.label} className="flex items-center gap-1">
                    <span className="w-[98px] shrink-0 text-[10.5px] font-semibold text-[#5A5853]">{row.label}</span>
                    {CAT_GAP_PRESETS.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        data-testid={`cat-gap-${row.axis}-${item.id}`}
                        aria-pressed={item.id === row.value}
                        onClick={() => row.write(item.id)}
                        className={`flex-1 cursor-pointer rounded-[2px] border px-2 py-1 text-[10.5px] font-semibold transition-colors ${
                          item.id === row.value
                            ? "border-[#3B1F11] bg-[#3B1F11] text-[#FAF3E6]"
                            : "border-[#E3DDD2] bg-white text-[#5A5853] hover:border-[#3B1F11]"
                        }`}
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>
                ))}
              </div>
            ) : null}
          </div>

          <div className="rounded-[3px] border border-[#E5E0D7] bg-[#FAF8F4] p-2">
            <p className="mb-1.5 text-[10.5px] font-bold uppercase tracking-[0.05em] text-[#3B1F11]">
              Kiểu nút &ldquo;Danh mục sản phẩm&rdquo; (5 mẫu)
            </p>
            <div className="flex flex-wrap gap-1">
              {CAT_BTN_STYLE_PRESETS.map((item) => {
                const isActive = item.id === catBtnStyle;
                return (
                  <button
                    key={item.id}
                    type="button"
                    data-testid={`cat-btn-style-${item.id}`}
                    aria-pressed={isActive}
                    onClick={() => writeCatBtnStyle(item.id)}
                    className={`cursor-pointer rounded-[2px] border px-2 py-1 text-[10.5px] font-semibold transition-colors ${
                      isActive
                        ? "border-[#3B1F11] bg-[#3B1F11] text-[#FAF3E6]"
                        : "border-[#E3DDD2] bg-white text-[#5A5853] hover:border-[#3B1F11]"
                    }`}
                  >
                    {item.shortLabel}
                  </button>
                );
              })}
            </div>

            <div className="mt-2.5 border-t border-[#E8E2D8] pt-2.5">
              <p className="mb-1.5 text-[10.5px] font-bold uppercase tracking-[0.05em] text-[#3B1F11]">
                Icon nút &ldquo;Danh mục sản phẩm&rdquo; (7 kiểu · có ẩn)
              </p>
              <div className="flex flex-wrap gap-1">
                {CAT_BTN_ICON_PRESETS.map((item) => {
                  const isActive = item.id === catBtnIcon;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      data-testid={`cat-btn-icon-${item.id}`}
                      aria-pressed={isActive}
                      onClick={() => writeCatBtnIcon(item.id)}
                      title={item.desc}
                      className={`inline-flex cursor-pointer items-center gap-1 rounded-[2px] border px-2 py-1 text-[10.5px] font-semibold transition-colors ${
                        isActive
                          ? "border-[#3B1F11] bg-[#3B1F11] text-[#FAF3E6]"
                          : "border-[#E3DDD2] bg-white text-[#5A5853] hover:border-[#3B1F11]"
                      }`}
                    >
                      {item.id === "none" ? (
                        <Ban className="h-3 w-3 shrink-0 opacity-70" aria-hidden="true" />
                      ) : (
                        <CategoryTriggerIcon icon={item.id} className="h-3 w-3 shrink-0" />
                      )}
                      <span>{item.shortLabel}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <button
            type="button"
            data-testid="cat-pin-toggle"
            aria-pressed={pinCategoryMenu}
            onClick={() => setPinCategoryMenu((prev) => !prev)}
            className={`flex w-full cursor-pointer items-center justify-between rounded-[3px] border px-2.5 py-2 text-left text-[11.5px] font-semibold transition-colors ${
              pinCategoryMenu
                ? "border-[#9E661F] bg-[#FDF5E6] text-[#3B1F11]"
                : "border-dashed border-[#C7B9A5] bg-[#FAF6F0] text-[#5A5853] hover:border-[#3B1F11] hover:text-[#232220]"
            }`}
          >
            <span className="inline-flex items-center gap-1.5">
              <Pin className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>
                {pinCategoryMenu
                  ? "Đang ghim mở sẵn Danh mục"
                  : "Ghim mở sẵn Danh mục để xem thử"}
              </span>
            </span>
            <span
              className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                pinCategoryMenu ? "bg-[#3B1F11] text-[#F5B332]" : "bg-[#E6E0D6] text-[#5A5853]"
              }`}
            >
              {pinCategoryMenu ? "BẬT" : "TẮT"}
            </span>
          </button>

          <div className="space-y-1.5">
            {CAT_HOVER_PRESETS.map((item) => {
              const isActive = item.id === catHover;
              return (
                <button
                  key={item.id}
                  type="button"
                  data-testid={`cat-hover-${item.id}`}
                  aria-pressed={isActive}
                  onClick={() => writeCatHover(item.id)}
                  className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-[3px] px-2.5 py-2 text-left transition-colors ${
                    isActive
                      ? "bg-[#3B1F11] text-white"
                      : "border border-[#ECE7DF] bg-white text-[#232220] hover:bg-[#FAF6F0]"
                  }`}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block text-xs font-semibold leading-snug">{item.label}</span>
                    <span
                      className={`mt-0.5 block text-[11px] leading-snug ${
                        isActive ? "text-[#F7DDC5]" : "text-[#5A5853]"
                      }`}
                    >
                      {item.desc}
                    </span>
                  </span>
                  {isActive ? (
                    <Check className="h-4 w-4 shrink-0 text-[#F5B332]" aria-hidden="true" />
                  ) : null}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      {frameSubTab === "product" ? (
        <div className="space-y-2.5">
          {/* 1. Hiệu ứng ảnh & Nhãn Khuyến Mãi (3 công tắc + 6 kiểu + 4 tông màu) */}
          <div className="space-y-2 rounded-[3px] border border-[#E5E0D7] bg-[#FAF8F4] p-2">
            <p className="text-[10.5px] font-bold uppercase tracking-[0.05em] text-[#3B1F11]">
              Hiệu ứng ảnh &amp; Nhãn Khuyến Mãi
            </p>
            <div className="space-y-1.5">
              <button
                type="button"
                data-testid="card-swap-img-toggle"
                aria-pressed={cardSwapImg === "on"}
                onClick={() => writeCardSwapImg(cardSwapImg === "on" ? "off" : "on")}
                className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-[2px] border border-[#E5E0D7] bg-white px-2.5 py-1.5 text-left text-[11px] font-medium text-[#232220] transition-colors hover:border-[#3B1F11]"
              >
                <span>Hover đổi sang ảnh góc khác</span>
                <span
                  className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                    cardSwapImg === "on"
                      ? "bg-[#3B1F11] text-[#F5B332]"
                      : "bg-[#E6E0D6] text-[#5A5853]"
                  }`}
                >
                  {cardSwapImg === "on" ? "BẬT" : "TẮT"}
                </span>
              </button>

              <button
                type="button"
                data-testid="card-shine-toggle"
                aria-pressed={cardShine === "on"}
                onClick={() => writeCardShine(cardShine === "on" ? "off" : "on")}
                className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-[2px] border border-[#E5E0D7] bg-white px-2.5 py-1.5 text-left text-[11px] font-medium text-[#232220] transition-colors hover:border-[#3B1F11]"
              >
                <span>Ánh sáng trượt qua ảnh</span>
                <span
                  className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                    cardShine === "on"
                      ? "bg-[#3B1F11] text-[#F5B332]"
                      : "bg-[#E6E0D6] text-[#5A5853]"
                  }`}
                >
                  {cardShine === "on" ? "BẬT" : "TẮT"}
                </span>
              </button>

              <button
                type="button"
                data-testid="promo-ribbon-toggle"
                aria-pressed={promoRibbon === "on"}
                onClick={() => writePromoRibbon(promoRibbon === "on" ? "off" : "on")}
                className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-[2px] border border-[#E5E0D7] bg-white px-2.5 py-1.5 text-left text-[11px] font-medium text-[#232220] transition-colors hover:border-[#3B1F11]"
              >
                <span>Nhãn khuyến mãi (Sale / Hot / Bán chạy)</span>
                <span
                  className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                    promoRibbon === "on"
                      ? "bg-[#3B1F11] text-[#F5B332]"
                      : "bg-[#E6E0D6] text-[#5A5853]"
                  }`}
                >
                  {promoRibbon === "on" ? "BẬT" : "TẮT"}
                </span>
              </button>
            </div>

            {promoRibbon === "on" ? (
              <div className="space-y-2 border-t border-[#E8E2D7] pt-2">
                <div>
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <span className="text-[10px] font-bold uppercase tracking-[0.05em] text-[#3B1F11]">
                      6 kiểu Nhãn Khuyến Mãi (Sale / Hot / Bán chạy)
                    </span>
                    <span className="truncate text-[10px] font-medium text-[#63605A]">
                      {activePromoStyle.shortLabel}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {PROMO_STYLE_PRESETS.map((item) => {
                      const isActive = item.id === promoStyle;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          data-testid={`promo-style-${item.id}`}
                          aria-pressed={isActive}
                          title={item.desc}
                          onClick={() => writePromoStyle(item.id)}
                          className={`flex cursor-pointer flex-col justify-between gap-0.5 rounded-[3px] border p-1.5 text-left transition-colors ${
                            isActive
                              ? "border-[#3B1F11] bg-[#3B1F11] text-white shadow-xs"
                              : "border-[#ECE7DF] bg-white text-[#232220] hover:border-[#C7B9A5] hover:bg-[#FAF6F0]"
                          }`}
                        >
                          <span className="flex items-start justify-between gap-1">
                            <span className="text-[10.5px] font-semibold leading-snug">
                              {item.label}
                            </span>
                            {isActive ? (
                              <Check
                                className="mt-0.5 h-3 w-3 shrink-0 text-[#F5B332]"
                                aria-hidden="true"
                              />
                            ) : null}
                          </span>
                          <span
                            className={`line-clamp-2 text-[9.5px] leading-snug ${
                              isActive ? "text-[#F7DDC5]" : "text-[#5A5853]"
                            }`}
                          >
                            {item.desc}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <span className="text-[10px] font-bold uppercase tracking-[0.05em] text-[#3B1F11]">
                      4 tông màu Nhãn
                    </span>
                    <span className="truncate text-[10px] font-medium text-[#63605A]">
                      {activePromoTone.label}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {PROMO_TONE_PRESETS.map((item) => {
                      const isActive = item.id === promoTone;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          data-testid={`promo-tone-${item.id}`}
                          aria-pressed={isActive}
                          onClick={() => writePromoTone(item.id)}
                          className={`flex cursor-pointer items-center gap-1.5 rounded-[3px] border px-2 py-1.5 text-left transition-colors ${
                            isActive
                              ? "border-[#3B1F11] bg-white shadow-xs ring-1 ring-[#3B1F11]/20"
                              : "border-[#E6E0D6] bg-white/80 hover:border-[#C7B9A5] hover:bg-white"
                          }`}
                        >
                          <span
                            aria-hidden="true"
                            style={{ background: item.swatch }}
                            className="h-3.5 w-3.5 shrink-0 rounded-full border border-[#D8B46A]"
                          />
                          <span className="min-w-0 flex-1 truncate text-[10.5px] font-semibold text-[#232220]">
                            {item.label}
                          </span>
                          {isActive ? (
                            <Check className="h-3 w-3 shrink-0 text-[#3B1F11]" aria-hidden="true" />
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            ) : null}
          </div>

          {/* 2. Kiểu Logo Hết hàng (4 kiểu + 6 mẫu Dấu Tròn) */}
          <div className="space-y-2 rounded-[3px] border border-[#E5E0D7] bg-[#FAF8F4] p-2">
            <div>
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <span className="text-[10.5px] font-bold uppercase tracking-[0.05em] text-[#3B1F11]">
                  Kiểu Logo Hết hàng (4 kiểu)
                </span>
                <span className="truncate text-[10px] font-medium text-[#63605A]">
                  {activeOosStyle.shortLabel}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {OOS_STYLE_PRESETS.map((item) => {
                  const isActive = item.id === oosStyle;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      data-testid={`oos-style-${item.id}`}
                      aria-pressed={isActive}
                      onClick={() => writeOosStyle(item.id)}
                      className={`flex cursor-pointer flex-col justify-between gap-1 rounded-[3px] border p-2 text-left transition-colors ${
                        isActive
                          ? "border-[#3B1F11] bg-[#3B1F11] text-white shadow-xs"
                          : "border-[#ECE7DF] bg-white text-[#232220] hover:border-[#C7B9A5] hover:bg-[#FAF6F0]"
                      }`}
                    >
                      <span className="flex items-start justify-between gap-1">
                        <span className="text-[11px] font-semibold leading-snug">
                          {item.label}
                        </span>
                        {isActive ? (
                          <Check
                            className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#F5B332]"
                            aria-hidden="true"
                          />
                        ) : null}
                      </span>
                      <span
                        className={`text-[10px] leading-snug ${
                          isActive ? "text-[#F7DDC5]" : "text-[#5A5853]"
                        }`}
                      >
                        {item.desc}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {oosStyle === "ceramic-seal" ? (
              <div className="border-t border-[#E8E2D7] pt-2">
                <div className="mb-1 flex items-center justify-between gap-2">
                  <span className="text-[10px] font-bold uppercase tracking-[0.05em] text-[#3B1F11]">
                    6 mẫu Màu &amp; Họa tiết Dấu Tròn
                  </span>
                  <span className="truncate text-[10px] font-medium text-[#63605A]">
                    {activeOosSealVariant.shortLabel}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  {OOS_SEAL_VARIANT_PRESETS.map((item) => {
                    const isActive = item.id === oosSealVariant;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        data-testid={`oos-seal-variant-${item.id}`}
                        aria-pressed={isActive}
                        title={item.desc}
                        onClick={() => writeOosSealVariant(item.id)}
                        className={`flex cursor-pointer items-center gap-2 rounded-[3px] border px-2 py-1.5 text-left transition-colors ${
                          isActive
                            ? "border-[#3B1F11] bg-white shadow-xs ring-1 ring-[#3B1F11]/20"
                            : "border-[#E6E0D6] bg-white/80 hover:border-[#C7B9A5] hover:bg-white"
                        }`}
                      >
                        <span
                          aria-hidden="true"
                          style={{
                            backgroundColor: item.swatchBg,
                            borderColor: item.swatchRing,
                            boxShadow: `inset 0 0 0 1.5px ${item.swatchRing}`
                          }}
                          className="h-4 w-4 shrink-0 rounded-full border-2"
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[10.5px] font-semibold text-[#232220]">
                            {item.label}
                          </span>
                        </span>
                        {isActive ? (
                          <Check className="h-3 w-3 shrink-0 text-[#3B1F11]" aria-hidden="true" />
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : null}
          </div>

          {/* 3. Kiểu Badge kho Trang chi tiết (3 kiểu) */}
          <div className="rounded-[3px] border border-[#E5E0D7] bg-[#FAF8F4] p-2">
            <div>
              <div className="mb-1 flex items-center justify-between gap-2">
                <span className="text-[10.5px] font-bold uppercase tracking-[0.05em] text-[#3B1F11]">
                  Kiểu Badge kho Trang chi tiết (3 kiểu)
                </span>
                <span className="truncate text-[10px] font-medium text-[#63605A]">
                  {activeStockBadgeStyle.label}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-1">
                {STOCK_BADGE_STYLE_PRESETS.map((item) => {
                  const isActive = item.id === stockBadgeStyle;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      data-testid={`stock-badge-style-${item.id}`}
                      aria-pressed={isActive}
                      title={item.desc}
                      onClick={() => writeStockBadgeStyle(item.id)}
                      className={`flex cursor-pointer flex-col items-center justify-center rounded-[2px] border px-1.5 py-1.5 text-center transition-colors ${
                        isActive
                          ? "border-[#3B1F11] bg-[#3B1F11] text-[#FAF3E6]"
                          : "border-[#E3DDD2] bg-white text-[#5A5853] hover:border-[#3B1F11] hover:text-[#232220]"
                      }`}
                    >
                      <span className="text-[10.5px] font-semibold leading-tight">
                        {item.label}
                      </span>
                    </button>
                  );
                })}
              </div>
              <p className="mt-1 text-[10px] leading-snug text-[#63605A]">
                {activeStockBadgeStyle.desc}
              </p>
            </div>
          </div>

          {/* 4. Khung vàng khi hover sản phẩm (5 mẫu) */}
          <div className="space-y-1.5">
            <p className="text-[10.5px] font-bold uppercase tracking-[0.05em] text-[#3B1F11]">
              Khung vàng khi hover sản phẩm (5 mẫu)
            </p>
            <div className="grid grid-cols-1 gap-1.5">
              {HOVER_PRESETS.map((item) => {
                const isActive = item.id === hoverPreset;
                return (
                  <button
                    key={item.id}
                    type="button"
                    data-testid={`hover-preset-${item.id}`}
                    aria-pressed={isActive}
                    onClick={() => writeHoverPreset(item.id)}
                    className={`block w-full cursor-pointer rounded-[3px] px-2.5 py-2 text-left transition-colors ${
                      isActive
                        ? "bg-[#3B1F11] text-white"
                        : "border border-[#ECE7DF] bg-white text-[#232220] hover:bg-[#FAF6F0]"
                    }`}
                  >
                    <span className="block text-xs font-semibold leading-snug">{item.label}</span>
                    <span
                      className={`mt-0.5 block text-[11px] leading-snug ${
                        isActive ? "text-[#F7DDC5]" : "text-[#5A5853]"
                      }`}
                    >
                      {item.desc}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

interface SetupsTabPanelProps {
  slots: ReadonlyArray<StudioSetupSlot>;
  activeSlotId: string;
  onApplySlot: (slot: StudioSetupSlot) => void;
  onSaveToSlot: (slot: StudioSetupSlot) => void;
  onImportConfig: (rawText: string) => { ok: boolean; message: string };
  handoffSlotId: string | null;
  setHandoffSlotId: (slotId: string | null) => void;
}

function SetupsTabPanel({
  slots,
  activeSlotId,
  onApplySlot,
  onSaveToSlot,
  onImportConfig,
  handoffSlotId,
  setHandoffSlotId
}: SetupsTabPanelProps) {
  const [copiedSlotId, setCopiedSlotId] = useState<string | null>(null);
  const [importText, setImportText] = useState("");
  const [importFeedback, setImportFeedback] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const handoffSlot =
    handoffSlotId !== null
      ? (slots.find((slot) => slot.id === handoffSlotId && slot.config !== null) ?? null)
      : null;

  function handleCopyHandoff(slot: StudioSetupSlot) {
    if (!slot.config) return;
    const text = formatSetupForHandoff(slot);
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text).catch(() => undefined);
    }
    setHandoffSlotId(slot.id);
    setCopiedSlotId(slot.id);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      setCopiedSlotId(null);
      copyTimerRef.current = null;
    }, 2200);
  }

  function handleDownloadJson(slot: StudioSetupSlot) {
    if (!slot.config || typeof window === "undefined") return;
    const payload = {
      brand: "Trà Tâm Giao",
      id: slot.id,
      name: slot.name,
      note: slot.note,
      savedAt: slot.savedAt,
      config: slot.config
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: "application/json;charset=utf-8"
    });
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `tra-tam-giao-${slot.id}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => {
      window.URL.revokeObjectURL(url);
    }, 1000);
  }

  function handleImportSubmit() {
    const result = onImportConfig(importText);
    setImportFeedback(result);
    if (result.ok) {
      setImportText("");
    }
  }

  return (
    <div className="space-y-2.5">
      <p className="rounded-[3px] border border-[#E5DEC9] bg-[#FAF7EE] px-2.5 py-2 text-[11px] leading-snug text-[#4E473D]">
        Lưu nhiều phương án (Setup 1, 2, 3...) vào máy để so sánh nhanh. Khi ưng ý, bấm «Sao chép
        chốt» gửi lại để cố định giao diện.
      </p>

      <div className="space-y-2">
        {slots.map((slot) => {
          const isActive = slot.id === activeSlotId;
          const isSaved = slot.config !== null;
          const isCopied = copiedSlotId === slot.id;
          const savedLabel =
            isSaved && slot.savedAt ? `Đã lưu ${formatSavedTimeVi(slot.savedAt)}` : isSaved ? "Đã lưu" : "Trống";
          const highlights = slot.config ? getSetupSummaryHighlights(slot.config) : [];

          return (
            <div
              key={slot.id}
              className={`space-y-1.5 rounded-[3px] border p-2 transition-colors ${
                isActive
                  ? "border-[#3B1F11] bg-[#FDFBF7] ring-1 ring-[#3B1F11]/15"
                  : "border-[#E5E0D7] bg-white"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-1.5">
                  <span className="text-xs font-bold text-[#232220]">{slot.name}</span>
                  {isActive ? (
                    <span className="rounded-[2px] bg-[#3B1F11] px-1.5 py-0.5 text-[9.5px] font-semibold leading-none text-[#FAF6EE]">
                      Đang chọn
                    </span>
                  ) : null}
                </div>
                <span
                  className={`shrink-0 text-[10px] font-medium ${
                    isSaved ? "text-[#1B6B53]" : "text-[#8A847A]"
                  }`}
                >
                  {savedLabel}
                </span>
              </div>

              <input
                type="text"
                aria-label={`Ghi chú cho ${slot.name}`}
                value={slot.note}
                onChange={(event) => updateSetupSlotNote(slot.id, event.target.value)}
                placeholder="Ghi chú ngắn (vd: Bản tối giản nền trắng)..."
                className="w-full rounded-[2px] border border-[#E5E0D7] bg-white px-2 py-1 text-[11px] text-[#232220] placeholder:text-[#9A9389] focus:border-[#3B1F11] focus:outline-none"
              />

              {highlights.length > 0 ? (
                <div className="flex flex-wrap gap-1">
                  {highlights.map((item) => (
                    <span
                      key={item}
                      className="rounded-[2px] border border-[#EAE4D9] bg-[#F8F5EF] px-1.5 py-0.5 text-[10px] leading-tight text-[#4E4A44]"
                    >
                      {item}
                    </span>
                  ))}
                </div>
              ) : null}

              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                <button
                  type="button"
                  data-testid={`setup-apply-${slot.id}`}
                  disabled={!isSaved}
                  onClick={() => onApplySlot(slot)}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-[2px] border border-[#3B1F11] bg-[#3B1F11] px-2 py-1 text-[10.5px] font-semibold text-[#FAF6EE] transition-colors hover:bg-[#232220] disabled:cursor-not-allowed disabled:border-[#DFDBD3] disabled:bg-[#F3F0EA] disabled:text-[#9A9389]"
                >
                  <Check className="h-3 w-3" aria-hidden="true" />
                  <span>Áp dụng</span>
                </button>

                <button
                  type="button"
                  data-testid={`setup-save-${slot.id}`}
                  onClick={() => onSaveToSlot(slot)}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-[2px] border border-[#D8D1C5] bg-white px-2 py-1 text-[10.5px] font-semibold text-[#232220] transition-colors hover:border-[#3B1F11] hover:bg-[#FAF6F0]"
                >
                  <Save className="h-3 w-3" aria-hidden="true" />
                  <span>{isSaved ? "Lưu đè" : "Lưu"}</span>
                </button>

                <button
                  type="button"
                  data-testid={`setup-copy-${slot.id}`}
                  disabled={!isSaved}
                  onClick={() => handleCopyHandoff(slot)}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-[2px] border border-[#C89B3C] bg-[#FAF6EE] px-2 py-1 text-[10.5px] font-semibold text-[#3B1F11] transition-colors hover:border-[#3B1F11] hover:bg-[#F3E9D7] disabled:cursor-not-allowed disabled:border-[#E5E0D7] disabled:bg-[#F7F5F1] disabled:text-[#A39D94]"
                >
                  <Copy className="h-3 w-3" aria-hidden="true" />
                  <span>{isCopied ? "Đã chép ✓" : "Sao chép chốt"}</span>
                </button>

                <button
                  type="button"
                  data-testid={`setup-delete-${slot.id}`}
                  aria-label={`Xóa hoặc làm trống ${slot.name}`}
                  title={isSaved ? "Làm trống hoặc xóa Setup" : "Xóa ô Setup"}
                  onClick={() => {
                    clearOrDeleteSetupSlot(slot.id);
                    if (handoffSlotId === slot.id) {
                      setHandoffSlotId(null);
                    }
                  }}
                  className="ml-auto inline-flex cursor-pointer items-center justify-center rounded-[2px] border border-[#E5E0D7] bg-white p-1 text-[#787268] transition-colors hover:border-[#B42318] hover:text-[#B42318]"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {handoffSlot ? (
        <div
          data-testid="setup-handoff-preview"
          className="space-y-1.5 rounded-[3px] border border-[#C89B3C] bg-[#FDFBF6] p-2"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="truncate text-[11px] font-bold text-[#3B1F11]">
              Cấu hình chốt — {handoffSlot.name}
            </span>
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={() => handleDownloadJson(handoffSlot)}
                className="inline-flex cursor-pointer items-center gap-1 rounded-[2px] border border-[#D8D1C5] bg-white px-2 py-0.5 text-[10.5px] font-semibold text-[#232220] transition-colors hover:border-[#3B1F11]"
              >
                <Download className="h-3 w-3" aria-hidden="true" />
                <span>Tải .json</span>
              </button>
              <button
                type="button"
                aria-label="Đóng khung cấu hình chốt"
                onClick={() => setHandoffSlotId(null)}
                className="inline-flex cursor-pointer items-center rounded-[2px] border border-[#E5E0D7] bg-white px-1.5 py-0.5 text-[10.5px] font-medium text-[#5A5853] transition-colors hover:border-[#232220] hover:text-[#232220]"
              >
                Đóng
              </button>
            </div>
          </div>

          <textarea
            readOnly
            aria-label={`Nội dung chốt ${handoffSlot.name}`}
            value={formatSetupForHandoff(handoffSlot)}
            onFocus={(event) => event.currentTarget.select()}
            rows={6}
            className="w-full rounded-[2px] border border-[#DDD5C7] bg-[#FAF8F4] p-2 font-mono text-[10.5px] leading-relaxed text-[#232220]"
          />
        </div>
      ) : null}

      <button
        type="button"
        data-testid="setup-add-slot"
        disabled={slots.length >= MAX_STUDIO_SETUPS}
        onClick={() => addNewSetupSlot()}
        className="flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-[3px] border border-dashed border-[#C7B9A5] bg-[#FAF8F4] px-2.5 py-2 text-[11px] font-semibold text-[#3B1F11] transition-colors hover:border-[#3B1F11] hover:bg-[#F4EFE6] disabled:cursor-not-allowed disabled:opacity-45"
      >
        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Thêm Setup mới ({slots.length}/{MAX_STUDIO_SETUPS})</span>
      </button>

      <details className="rounded-[3px] border border-[#E5E0D7] bg-[#FAF8F4] p-2">
        <summary className="flex cursor-pointer list-none items-center gap-1.5 text-[11px] font-semibold text-[#3B1F11]">
          <Upload className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Nhập cấu hình đã lưu (JSON / văn bản chốt)</span>
        </summary>
        <div className="mt-2 space-y-1.5">
          <textarea
            aria-label="Dán JSON hoặc văn bản chốt cấu hình"
            value={importText}
            onChange={(event) => {
              setImportText(event.target.value);
              if (importFeedback) {
                setImportFeedback(null);
              }
            }}
            rows={4}
            placeholder="Dán nội dung tệp .json hoặc đoạn văn bản chốt Trà Tâm Giao tại đây..."
            className="w-full rounded-[2px] border border-[#DDD5C7] bg-white p-2 font-mono text-[10.5px] text-[#232220] placeholder:text-[#9A9389] focus:border-[#3B1F11] focus:outline-none"
          />
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              disabled={importText.trim().length === 0}
              onClick={handleImportSubmit}
              className="inline-flex cursor-pointer items-center gap-1 rounded-[2px] bg-[#3B1F11] px-2.5 py-1 text-[11px] font-semibold text-[#FAF6EE] transition-colors hover:bg-[#232220] disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Upload className="h-3 w-3" aria-hidden="true" />
              <span>Áp dụng cấu hình</span>
            </button>
            {importFeedback ? (
              <span
                className={`truncate text-[10.5px] font-medium ${
                  importFeedback.ok ? "text-[#1B6B53]" : "text-[#B42318]"
                }`}
              >
                {importFeedback.message}
              </span>
            ) : null}
          </div>
        </div>
      </details>
    </div>
  );
}

export function HoverPreviewSwitcher() {
  const themeId = useSyncExternalStore(
    subscribeUiTheme,
    readUiThemeSnapshot,
    getServerUiThemeSnapshot
  );
  const setupsState = useSyncExternalStore(
    subscribeStudioSetups,
    readStudioSetupsSnapshot,
    getServerStudioSetupsSnapshot
  );
  const studioVisible = useSyncExternalStore(
    subscribeStudioVisible,
    readStudioVisibleSnapshot,
    getServerStudioVisibleSnapshot
  );

  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<StudioTab>("header");
  const [headerSubTab, setHeaderSubTab] = useState<HeaderSubTab>("layout");
  const [frameSubTab, setFrameSubTab] = useState<FrameSubTab>("category");
  const [pinCategoryMenu, setPinCategoryMenu] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [handoffSlotId, setHandoffSlotId] = useState<string | null>(null);
  const containerRef = useRef<HTMLElement | null>(null);
  const statusTimerRef = useRef<number | null>(null);

  useEffect(() => {
    restoreLastPersistedStudioConfig(writeHoverPresetAny);
    hydratePreviewDatasetsFromSession();
    document.documentElement.dataset.imgHover = readHoverPresetSnapshot();
    const studioParam = new URLSearchParams(window.location.search).get("studio");
    if (studioParam === "1") {
      writeStudioVisible(true);
    } else if (studioParam === "0") {
      writeStudioVisible(false);
    }
  }, []);

  useEffect(() => {
    return () => {
      if (statusTimerRef.current !== null) {
        window.clearTimeout(statusTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    document.documentElement.dataset.catPin =
      studioVisible && pinCategoryMenu && open ? "true" : "false";
    return () => {
      document.documentElement.dataset.catPin = "false";
    };
  }, [studioVisible, pinCategoryMenu, open]);

  useEffect(() => {
    if (!open) return;

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
      }
    }

    function handlePointerDown(event: MouseEvent) {
      if (
        containerRef.current &&
        event.target instanceof Node &&
        !containerRef.current.contains(event.target)
      ) {
        const targetEl = event.target instanceof Element ? event.target : null;
        if (targetEl?.closest('[data-testid="header-category-menu"]')) {
          return;
        }
        setOpen(false);
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("mousedown", handlePointerDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("mousedown", handlePointerDown);
    };
  }, [open]);

  const activeTheme = getUiThemePreset(themeId);
  const activeSlot =
    setupsState.slots.find((slot) => slot.id === setupsState.activeSlotId) ??
    setupsState.slots[0] ??
    null;
  const savedSetupsCount = setupsState.slots.filter((slot) => slot.config !== null).length;

  function showStatus(message: string) {
    setStatusMsg(message);
    if (statusTimerRef.current !== null) {
      window.clearTimeout(statusTimerRef.current);
    }
    statusTimerRef.current = window.setTimeout(() => {
      setStatusMsg(null);
      statusTimerRef.current = null;
    }, 2200);
  }

  function handleResetAll() {
    resetPreviewStudioDefaults();
    writeHoverPreset(DEFAULT_HOVER_PRESET);
    setPinCategoryMenu(false);
    showStatus("Đã đặt về mặc định (các Setup đã lưu vẫn giữ nguyên)");
  }

  function handleChipClick(slot: StudioSetupSlot) {
    selectSetupSlot(slot.id);
    if (slot.config) {
      applyStudioConfigSnapshot(slot.config, writeHoverPresetAny);
      showStatus(`Đã áp dụng ${slot.name}`);
    } else {
      showStatus(`Đang chọn ${slot.name} (bấm Lưu để ghi nhận)`);
    }
  }

  function handleSaveToSlot(slot: StudioSetupSlot) {
    const config = captureCurrentStudioConfig(readHoverPresetSnapshot());
    saveCurrentConfigToSlot(slot.id, config);
    showStatus(`Đã lưu ${slot.name} ✓`);
  }

  function handleQuickExport() {
    if (!activeSlot) return;
    let savedSlot = activeSlot;
    if (!savedSlot.config) {
      const config = captureCurrentStudioConfig(readHoverPresetSnapshot());
      saveCurrentConfigToSlot(savedSlot.id, config);
      const refreshed = readStudioSetupsSnapshot().slots.find(
        (slot) => slot.id === savedSlot.id
      );
      if (refreshed) {
        savedSlot = refreshed;
      }
    }
    const text = formatSetupForHandoff(savedSlot);
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text).catch(() => undefined);
    }
    setHandoffSlotId(savedSlot.id);
    setTab("setups");
    showStatus(`Đã chép ${savedSlot.name} để chốt ✓`);
  }

  function handleImportConfig(rawText: string): { ok: boolean; message: string } {
    const parsed = parseImportedSetupConfig(rawText);
    if (!parsed) {
      return {
        ok: false,
        message: "Cấu hình không hợp lệ. Vui lòng dán đúng JSON hoặc văn bản chốt."
      };
    }
    applyStudioConfigSnapshot(parsed, writeHoverPresetAny);
    if (activeSlot) {
      const mergedConfig = captureCurrentStudioConfig(readHoverPresetSnapshot());
      saveCurrentConfigToSlot(activeSlot.id, mergedConfig);
      showStatus(`Đã nhập và lưu vào ${activeSlot.name} ✓`);
      return {
        ok: true,
        message: `Đã áp dụng & lưu vào ${activeSlot.name} ✓`
      };
    }
    showStatus("Đã áp dụng cấu hình nhập vào ✓");
    return {
      ok: true,
      message: "Đã áp dụng cấu hình nhập vào ✓"
    };
  }

  if (!studioVisible) {
    return null;
  }

  return (
    <aside
      ref={containerRef}
      aria-label="Studio tùy chỉnh màu sắc, bố cục Header, khung và ảnh nền"
      className={`fixed bottom-4 z-[55] sm:bottom-6 ${
        pinCategoryMenu && open
          ? "left-3 sm:left-5 xl:left-auto xl:right-20"
          : "left-3 sm:left-5"
      }`}
    >
      {open ? (
        <div
          id="preview-studio-menu"
          className={`absolute bottom-full mb-2.5 flex max-h-[78vh] w-[372px] max-w-[calc(100vw-1.5rem)] flex-col overflow-hidden rounded-[4px] border border-[#D4CFC5] bg-white shadow-2xl ${
            pinCategoryMenu ? "left-0 xl:left-auto xl:right-0" : "left-0"
          }`}
        >
          <div className="flex items-center justify-between border-b border-[#EAE5DC] bg-[#FAF8F4] px-3.5 py-2.5">
            <div className="min-w-0">
              <p className="text-xs font-bold uppercase tracking-[0.08em] text-[#232220]">
                So sánh giao diện
              </p>
              <p className="truncate text-[11px] text-[#63605A]">
                Chỉnh tức thì · Không tải lại trang
              </p>
            </div>
            <button
              type="button"
              data-testid="preview-reset-defaults"
              onClick={handleResetAll}
              className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-[2px] border border-[#DFDCD4] bg-white px-2 py-1 text-[11px] font-medium text-[#5A5853] transition-colors hover:border-[#232220] hover:text-[#232220]"
            >
              <RotateCcw className="h-3 w-3" aria-hidden="true" />
              <span>Mặc định</span>
            </button>
          </div>

          <div className="space-y-1.5 border-b border-[#EAE5DC] bg-[#FBF9F5] px-2.5 py-2">
            <div className="no-scrollbar flex items-center gap-1 overflow-x-auto">
              {setupsState.slots.map((slot) => {
                const isActive = slot.id === setupsState.activeSlotId;
                const isSaved = slot.config !== null;
                return (
                  <button
                    key={slot.id}
                    type="button"
                    data-testid={`setup-chip-${slot.id}`}
                    aria-pressed={isActive}
                    onClick={() => handleChipClick(slot)}
                    className={`inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-[2px] border px-2 py-1 text-[11px] font-semibold transition-colors ${
                      isActive
                        ? "border-[#3B1F11] bg-[#3B1F11] text-[#FAF6EE]"
                        : "border-[#DFD8CC] bg-white text-[#4A4742] hover:border-[#3B1F11] hover:text-[#232220]"
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                        isSaved
                          ? isActive
                            ? "bg-[#F5B332]"
                            : "bg-[#1B6B53]"
                          : isActive
                            ? "border border-[#FAF6EE]/70"
                            : "border border-[#9A9389]"
                      }`}
                    />
                    <span className="whitespace-nowrap">{slot.name}</span>
                  </button>
                );
              })}

              <button
                type="button"
                data-testid="setup-quick-add"
                disabled={setupsState.slots.length >= MAX_STUDIO_SETUPS}
                aria-label="Thêm Setup mới"
                title="Thêm Setup mới"
                onClick={() => {
                  addNewSetupSlot();
                  showStatus("Đã thêm ô Setup mới");
                }}
                className="inline-flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-[2px] border border-dashed border-[#C7B9A5] bg-white text-[#5A5853] transition-colors hover:border-[#3B1F11] hover:text-[#3B1F11] disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>

            <div className="flex items-center justify-between gap-1.5">
              <button
                type="button"
                data-testid="setup-quick-save"
                disabled={!activeSlot}
                onClick={() => {
                  if (activeSlot) {
                    handleSaveToSlot(activeSlot);
                  }
                }}
                className="inline-flex min-w-0 flex-1 cursor-pointer items-center justify-center gap-1 rounded-[2px] bg-[#3B1F11] px-2.5 py-1 text-[11px] font-semibold text-[#FAF6EE] transition-colors hover:bg-[#232220] disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Save className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span className="truncate">Lưu {activeSlot?.name ?? "Setup 1"}</span>
              </button>

              <button
                type="button"
                data-testid="setup-quick-export"
                disabled={!activeSlot}
                onClick={handleQuickExport}
                className="inline-flex shrink-0 cursor-pointer items-center justify-center gap-1 rounded-[2px] border border-[#C89B3C] bg-[#FAF6EE] px-2.5 py-1 text-[11px] font-semibold text-[#3B1F11] transition-colors hover:border-[#3B1F11] hover:bg-[#F3E9D7] disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Copy className="h-3 w-3 shrink-0 text-[#9B6B19]" aria-hidden="true" />
                <span className="whitespace-nowrap">Chốt &amp; Chép</span>
              </button>
            </div>

            {statusMsg ? (
              <p
                role="status"
                aria-live="polite"
                className="truncate text-[10.5px] font-medium text-[#1B6B53]"
              >
                {statusMsg}
              </p>
            ) : null}
          </div>

          <div
            role="tablist"
            aria-label="Chọn nhóm tùy chỉnh"
            className="grid grid-cols-5 border-b border-[#EAE5DC] bg-[#F5F2EC] p-1 text-[10.5px] font-semibold"
          >
            <button
              type="button"
              role="tab"
              data-testid="preview-tab-color"
              aria-selected={tab === "color"}
              onClick={() => setTab("color")}
              className={`inline-flex cursor-pointer items-center justify-center gap-0.5 rounded-[2px] px-1 py-1.5 transition-colors ${
                tab === "color"
                  ? "bg-[#232220] text-[#FAF9F6]"
                  : "text-[#5A5853] hover:text-[#232220]"
              }`}
            >
              <Palette className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span className="whitespace-nowrap">Màu</span>
            </button>

            <button
              type="button"
              role="tab"
              data-testid="preview-tab-header"
              aria-selected={tab === "header"}
              onClick={() => setTab("header")}
              className={`inline-flex cursor-pointer items-center justify-center gap-0.5 rounded-[2px] px-1 py-1.5 transition-colors ${
                tab === "header"
                  ? "bg-[#232220] text-[#FAF9F6]"
                  : "text-[#5A5853] hover:text-[#232220]"
              }`}
            >
              <SlidersHorizontal className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span className="whitespace-nowrap">Header</span>
            </button>

            <button
              type="button"
              role="tab"
              data-testid="preview-tab-hero"
              aria-selected={tab === "hero"}
              onClick={() => setTab("hero")}
              className={`inline-flex cursor-pointer items-center justify-center gap-0.5 rounded-[2px] px-1 py-1.5 transition-colors ${
                tab === "hero"
                  ? "bg-[#232220] text-[#FAF9F6]"
                  : "text-[#5A5853] hover:text-[#232220]"
              }`}
            >
              <ImageIcon className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span className="whitespace-nowrap">Ảnh</span>
            </button>

            <button
              type="button"
              role="tab"
              data-testid="preview-tab-hover"
              aria-selected={tab === "hover"}
              onClick={() => setTab("hover")}
              className={`inline-flex cursor-pointer items-center justify-center gap-0.5 rounded-[2px] px-1 py-1.5 transition-colors ${
                tab === "hover"
                  ? "bg-[#232220] text-[#FAF9F6]"
                  : "text-[#5A5853] hover:text-[#232220]"
              }`}
            >
              <Sparkles className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span className="whitespace-nowrap">Khung</span>
            </button>

            <button
              type="button"
              role="tab"
              data-testid="preview-tab-setups"
              aria-selected={tab === "setups"}
              onClick={() => setTab("setups")}
              className={`inline-flex cursor-pointer items-center justify-center gap-0.5 rounded-[2px] px-1 py-1.5 transition-colors ${
                tab === "setups"
                  ? "bg-[#232220] text-[#FAF9F6]"
                  : "text-[#5A5853] hover:text-[#232220]"
              }`}
            >
              <BookmarkCheck className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span className="whitespace-nowrap">Setup</span>
              {savedSetupsCount > 0 ? (
                <span
                  className={`inline-flex h-3.5 min-w-3.5 items-center justify-center rounded-full px-1 text-[9px] font-bold leading-none ${
                    tab === "setups"
                      ? "bg-[#F5B332] text-[#232220]"
                      : "bg-[#3B1F11] text-[#FAF6EE]"
                  }`}
                >
                  {savedSetupsCount}
                </span>
              ) : null}
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-2.5">
            {tab === "color" ? <ColorTabPanel /> : null}
            {tab === "header" ? (
              <HeaderTabPanel
                headerSubTab={headerSubTab}
                setHeaderSubTab={setHeaderSubTab}
              />
            ) : null}
            {tab === "hero" ? <HeroTabPanel /> : null}
            {tab === "hover" ? (
              <FrameTabPanel
                frameSubTab={frameSubTab}
                setFrameSubTab={setFrameSubTab}
                pinCategoryMenu={pinCategoryMenu}
                setPinCategoryMenu={setPinCategoryMenu}
              />
            ) : null}
            {tab === "setups" ? (
              <SetupsTabPanel
                slots={setupsState.slots}
                activeSlotId={setupsState.activeSlotId}
                onApplySlot={handleChipClick}
                onSaveToSlot={handleSaveToSlot}
                onImportConfig={handleImportConfig}
                handoffSlotId={handoffSlotId}
                setHandoffSlotId={setHandoffSlotId}
              />
            ) : null}
          </div>
        </div>
      ) : null}

      <button
        type="button"
        data-testid="hover-preview-toggle"
        aria-expanded={open}
        aria-controls="preview-studio-menu"
        onClick={() => setOpen((prev) => !prev)}
        className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[#D4C5AE] bg-[#232220]/95 px-2.5 py-1.5 text-[11px] font-semibold text-[#FAF6EE] shadow-lg backdrop-blur-sm transition-colors hover:bg-[#3B1F11] sm:gap-2 sm:px-3.5 sm:py-2 sm:text-xs"
      >
        <span
          aria-hidden="true"
          style={{ backgroundColor: activeTheme.swatches[0] }}
          className="h-3.5 w-3.5 shrink-0 rounded-full border border-white/60"
        />
        <Palette className="h-3.5 w-3.5 shrink-0 text-[#F5B332]" aria-hidden="true" />
        <span className="whitespace-nowrap sm:hidden">Giao diện</span>
        <span className="hidden whitespace-nowrap sm:inline">Tùy chỉnh giao diện</span>
        {activeSlot?.config ? (
          <span className="whitespace-nowrap rounded-full border border-[#F5B332]/50 bg-[#F5B332]/15 px-1.5 py-0.5 text-[10px] font-bold leading-none text-[#F5B332]">
            {activeSlot.name}
          </span>
        ) : null}
        <ChevronUp
          className={`h-3.5 w-3.5 shrink-0 transition-transform duration-200 ${
            open ? "rotate-180" : ""
          }`}
          aria-hidden="true"
        />
      </button>
    </aside>
  );
}

export default HoverPreviewSwitcher;
