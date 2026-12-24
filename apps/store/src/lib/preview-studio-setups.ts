// Durable localStorage Studio Setup Slots engine for Trà Tâm Giao preview studio

import { DEFAULT_CAT_GAP, readCatGapXSnapshot, readCatGapYSnapshot, type CatGapId } from "./preview-runtime";
import {
  CAT_BTN_ICON_PRESETS,
  CAT_MENU_STYLE_PRESETS,
  CAT_GAP_PRESETS,
  CAT_BTN_STYLE_PRESETS,
  CAT_HOVER_PRESETS,
  DEFAULT_BRAND_STACK,
  DEFAULT_CARD_SHINE,
  DEFAULT_CARD_SWAP_IMG,
  DEFAULT_CAT_BTN_ICON,
  DEFAULT_CAT_MENU_STYLE,
  DEFAULT_CAT_BTN_STYLE,
  DEFAULT_CAT_HOVER,
  DEFAULT_FONT_PRESET,
  DEFAULT_HEADER_FRAME,
  DEFAULT_HEADER_FRAME_BOUNDS,
  DEFAULT_HEADER_HEIGHT,
  DEFAULT_HEADER_LAYOUT,
  DEFAULT_HEADER_TOP_BG,
  DEFAULT_HEADER_WIDTH,
  DEFAULT_HERO_BG,
  DEFAULT_HERO_CAPTION,
  DEFAULT_HERO_GAP,
  DEFAULT_HERO_LAYOUT,
  DEFAULT_MEANDER_POS,
  DEFAULT_NAV_ALIGN,
  DEFAULT_NAV_SPACING,
  DEFAULT_OOS_SEAL_VARIANT,
  DEFAULT_OOS_STYLE,
  DEFAULT_PAGE_BG,
  DEFAULT_PDP_AUTOPLAY,
  DEFAULT_PDP_BADGE_POS,
  DEFAULT_PDP_BUY_TONE,
  DEFAULT_PDP_GALLERY_ANIM,
  DEFAULT_PDP_IMG_FRAME,
  DEFAULT_PDP_INFO_GAP,
  DEFAULT_PDP_SPEC_DENSITY,
  DEFAULT_PDP_THUMB_TRIGGER,
  DEFAULT_PROMO_RIBBON,
  DEFAULT_PROMO_STYLE,
  DEFAULT_PROMO_TONE,
  DEFAULT_SIDEBAR_STYLE,
  DEFAULT_STOCK_BADGE_STYLE,
  DEFAULT_UI_THEME,
  DEFAULT_UI_THEME_SCOPE,
  DEFAULT_WIDGET_THEME,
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
  getCatBtnIconPreset,
  getCatMenuStylePreset,
  getFontPresetOption,
  getHeaderFramePreset,
  getHeaderHeightPreset,
  getHeaderLayoutPreset,
  getHeaderWidthPreset,
  getHeroBgPreset,
  getHeroLayoutPreset,
  getOosStylePreset,
  getPageBgPreset,
  getPdpBuyTonePreset,
  getPdpGalleryAnimPreset,
  getPdpImgFramePreset,
  getPromoStylePreset,
  getSidebarStylePreset,
  getUiThemePreset,
  getWidgetThemePreset,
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
  writeWidgetTheme,
  type BrandStackMode,
  type CardShineMode,
  type CardSwapImgMode,
  type CatBtnIconId,
  type CatMenuStyleId,
  type CatBtnStyleId,
  type CatHoverId,
  type FontPresetId,
  type HeaderFrameBoundsId,
  type HeaderFrameId,
  type HeaderHeightId,
  type HeaderLayoutId,
  type HeaderTopBgId,
  type HeaderWidthId,
  type HeroBgId,
  type HeroCaptionMode,
  type HeroGapId,
  type HeroLayoutId,
  type MeanderPosId,
  type NavAlignId,
  type NavSpacingId,
  type OosSealVariantId,
  type OosStyleId,
  type PageBgId,
  type PdpAutoplayId,
  type PdpBadgePosId,
  type PdpBuyToneId,
  type PdpGalleryAnimId,
  type PdpImgFrameId,
  type PdpInfoGapId,
  type PdpSpecDensityId,
  type PdpThumbTriggerId,
  type PromoRibbonMode,
  type PromoStyleId,
  type PromoToneId,
  type SidebarStyleId,
  type StockBadgeStyleId,
  type UiThemeId,
  type UiThemeScope,
  type WidgetThemeId
} from "./preview-theme-config";

export interface StudioConfigSnapshot {
  uiTheme: UiThemeId;
  uiThemeScope: UiThemeScope;
  heroBg: HeroBgId;
  headerHeight: HeaderHeightId;
  headerWidth: HeaderWidthId;
  pageBg: PageBgId;
  headerFrame: HeaderFrameId;
  catHover: CatHoverId;
  heroLayout: HeroLayoutId;
  heroCaption: HeroCaptionMode;
  heroGap: HeroGapId;
  headerLayout: HeaderLayoutId;
  brandStack: BrandStackMode;
  headerTopBg: HeaderTopBgId;
  meanderPos: MeanderPosId;
  headerFrameBounds: HeaderFrameBoundsId;
  navAlign: NavAlignId;
  navSpacing: NavSpacingId;
  catBtnStyle: CatBtnStyleId;
  catBtnIcon: CatBtnIconId;
  catMenuStyle: CatMenuStyleId;
  catGapX: CatGapId;
  catGapY: CatGapId;
  widgetTheme: WidgetThemeId;
  fontPreset: FontPresetId;
  oosStyle: OosStyleId;
  oosSealVariant: OosSealVariantId;
  stockBadgeStyle: StockBadgeStyleId;
  sidebarStyle: SidebarStyleId;
  promoRibbon: PromoRibbonMode;
  promoStyle: PromoStyleId;
  promoTone: PromoToneId;
  cardSwapImg: CardSwapImgMode;
  cardShine: CardShineMode;
  pdpBuyTone: PdpBuyToneId;
  pdpBadgePos: PdpBadgePosId;
  pdpGalleryAnim: PdpGalleryAnimId;
  pdpAutoplay: PdpAutoplayId;
  pdpThumbTrigger: PdpThumbTriggerId;
  pdpInfoGap: PdpInfoGapId;
  pdpSpecDensity: PdpSpecDensityId;
  pdpImgFrame: PdpImgFrameId;
  imgHover: string;
}

export interface StudioSetupSlot {
  id: string;
  number: number;
  name: string;
  note: string;
  savedAt: string | null;
  config: StudioConfigSnapshot | null;
}

export interface StudioSetupsState {
  activeSlotId: string;
  slots: StudioSetupSlot[];
}

export const MAX_STUDIO_SETUPS = 10;
export const SETUPS_STORAGE_KEY = "tra_tam_giao_studio_setups_v1";
export const LAST_ACTIVE_CONFIG_KEY = "tra_tam_giao_studio_last_config_v1";
export {
  STUDIO_VISIBLE_STORAGE_KEY,
  readStudioVisibleSnapshot,
  getServerStudioVisibleSnapshot,
  subscribeStudioVisible,
  writeStudioVisible,
  toggleStudioVisible
} from "./preview-runtime";

const DEFAULT_IMG_HOVER = "gold-phoenix-lotus";
const IMG_HOVER_SESSION_KEY = "trahien_img_hover_preset";
const SESSION_KEY_PREFIX = "trahien_";
const LEGACY_THEME_SESSION_KEY = "trahien_ui_theme";
const THEME_SESSION_KEY = "trahien_ui_theme_preset";
const MAX_NOTE_LENGTH = 280;

function createBaseSlots(): StudioSetupSlot[] {
  return [
    { id: "setup-1", number: 1, name: "Setup 1", note: "", savedAt: null, config: null },
    { id: "setup-2", number: 2, name: "Setup 2", note: "", savedAt: null, config: null },
    { id: "setup-3", number: 3, name: "Setup 3", note: "", savedAt: null, config: null }
  ];
}

const FROZEN_INITIAL_SLOTS: StudioSetupSlot[] = createBaseSlots().map((slot) =>
  Object.freeze(slot)
);
Object.freeze(FROZEN_INITIAL_SLOTS);

export const DEFAULT_SERVER_SETUPS_STATE: StudioSetupsState = Object.freeze({
  activeSlotId: "setup-1",
  slots: FROZEN_INITIAL_SLOTS
});

const VALID_UI_THEMES = new Set<string>(UI_THEME_PRESETS.map((item) => item.id));
const VALID_HERO_BGS = new Set<string>(HERO_BG_PRESETS.map((item) => item.id));
const VALID_HEADER_HEIGHTS = new Set<string>(HEADER_HEIGHT_PRESETS.map((item) => item.id));
const VALID_HEADER_WIDTHS = new Set<string>(HEADER_WIDTH_PRESETS.map((item) => item.id));
const VALID_PAGE_BGS = new Set<string>(PAGE_BG_PRESETS.map((item) => item.id));
const VALID_HEADER_FRAMES = new Set<string>(HEADER_FRAME_PRESETS.map((item) => item.id));
const VALID_CAT_HOVERS = new Set<string>(CAT_HOVER_PRESETS.map((item) => item.id));
const VALID_HERO_LAYOUTS = new Set<string>(HERO_LAYOUT_PRESETS.map((item) => item.id));
const VALID_HERO_GAPS = new Set<string>(HERO_GAP_PRESETS.map((item) => item.id));
const VALID_HEADER_LAYOUTS = new Set<string>(HEADER_LAYOUT_PRESETS.map((item) => item.id));
const VALID_HEADER_TOP_BGS = new Set<string>(HEADER_TOP_BG_PRESETS.map((item) => item.id));
const VALID_MEANDER_POS = new Set<string>(MEANDER_POS_PRESETS.map((item) => item.id));
const VALID_HEADER_FRAME_BOUNDS = new Set<string>(
  HEADER_FRAME_BOUNDS_PRESETS.map((item) => item.id)
);
const VALID_NAV_ALIGNS = new Set<string>(NAV_ALIGN_PRESETS.map((item) => item.id));
const VALID_NAV_SPACINGS = new Set<string>(NAV_SPACING_PRESETS.map((item) => item.id));
const VALID_CAT_BTN_STYLES = new Set<string>(CAT_BTN_STYLE_PRESETS.map((item) => item.id));
const VALID_CAT_MENU_STYLES = new Set<string>(CAT_MENU_STYLE_PRESETS.map((item) => item.id));
const VALID_CAT_GAPS = new Set<string>(CAT_GAP_PRESETS.map((item) => item.id));
const VALID_CAT_BTN_ICONS = new Set<string>(CAT_BTN_ICON_PRESETS.map((item) => item.id));
const VALID_WIDGET_THEMES = new Set<string>(WIDGET_THEME_PRESETS.map((item) => item.id));
const VALID_FONT_PRESETS = new Set<string>(FONT_PRESET_OPTIONS.map((item) => item.id));
const VALID_OOS_STYLES = new Set<string>(OOS_STYLE_PRESETS.map((item) => item.id));
const VALID_OOS_SEAL_VARIANTS = new Set<string>(
  OOS_SEAL_VARIANT_PRESETS.map((item) => item.id)
);
const VALID_STOCK_BADGE_STYLES = new Set<string>(
  STOCK_BADGE_STYLE_PRESETS.map((item) => item.id)
);
const VALID_SIDEBAR_STYLES = new Set<string>(SIDEBAR_STYLE_PRESETS.map((item) => item.id));
const VALID_PROMO_STYLES = new Set<string>(PROMO_STYLE_PRESETS.map((item) => item.id));
const VALID_PROMO_TONES = new Set<string>(PROMO_TONE_PRESETS.map((item) => item.id));
const VALID_PDP_BUY_TONES = new Set<string>(PDP_BUY_TONE_PRESETS.map((item) => item.id));
const VALID_PDP_BADGE_POS = new Set<string>(PDP_BADGE_POS_PRESETS.map((item) => item.id));
const VALID_PDP_GALLERY_ANIMS = new Set<string>(
  PDP_GALLERY_ANIM_PRESETS.map((item) => item.id)
);
const VALID_PDP_INFO_GAPS = new Set<string>(PDP_INFO_GAP_PRESETS.map((item) => item.id));
const VALID_PDP_SPEC_DENSITIES = new Set<string>(
  PDP_SPEC_DENSITY_PRESETS.map((item) => item.id)
);
const VALID_PDP_IMG_FRAMES = new Set<string>(PDP_IMG_FRAME_PRESETS.map((item) => item.id));

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readValidEnum<T extends string>(
  value: unknown,
  validSet: ReadonlySet<string>
): T | undefined {
  return typeof value === "string" && validSet.has(value) ? (value as T) : undefined;
}

function isUiThemeScopeValue(value: unknown): value is UiThemeScope {
  return value === "full" || value === "header-only";
}

function isHeroCaptionModeValue(value: unknown): value is HeroCaptionMode {
  return value === "show" || value === "hide";
}

function isBrandStackModeValue(value: unknown): value is BrandStackMode {
  return value === "inline" || value === "stacked";
}

function isOnOffMode(value: unknown): value is "on" | "off" {
  return value === "on" || value === "off";
}

function isPdpThumbTriggerValue(value: unknown): value is PdpThumbTriggerId {
  return value === "click" || value === "hover";
}

function readValidImgHover(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > 64) return undefined;
  return trimmed;
}

function extractValidPartialConfig(raw: Record<string, unknown>): Partial<StudioConfigSnapshot> {
  const result: Partial<StudioConfigSnapshot> = {};

  const uiTheme = readValidEnum<UiThemeId>(raw.uiTheme, VALID_UI_THEMES);
  if (uiTheme !== undefined) result.uiTheme = uiTheme;

  if (isUiThemeScopeValue(raw.uiThemeScope)) result.uiThemeScope = raw.uiThemeScope;

  const heroBg = readValidEnum<HeroBgId>(raw.heroBg, VALID_HERO_BGS);
  if (heroBg !== undefined) result.heroBg = heroBg;

  const headerHeight = readValidEnum<HeaderHeightId>(raw.headerHeight, VALID_HEADER_HEIGHTS);
  if (headerHeight !== undefined) result.headerHeight = headerHeight;

  const headerWidth = readValidEnum<HeaderWidthId>(raw.headerWidth, VALID_HEADER_WIDTHS);
  if (headerWidth !== undefined) result.headerWidth = headerWidth;

  const pageBg = readValidEnum<PageBgId>(raw.pageBg, VALID_PAGE_BGS);
  if (pageBg !== undefined) result.pageBg = pageBg;

  const headerFrame = readValidEnum<HeaderFrameId>(raw.headerFrame, VALID_HEADER_FRAMES);
  if (headerFrame !== undefined) result.headerFrame = headerFrame;

  const catHover = readValidEnum<CatHoverId>(raw.catHover, VALID_CAT_HOVERS);
  if (catHover !== undefined) result.catHover = catHover;

  const heroLayout = readValidEnum<HeroLayoutId>(raw.heroLayout, VALID_HERO_LAYOUTS);
  if (heroLayout !== undefined) result.heroLayout = heroLayout;

  if (isHeroCaptionModeValue(raw.heroCaption)) result.heroCaption = raw.heroCaption;

  const heroGap = readValidEnum<HeroGapId>(raw.heroGap, VALID_HERO_GAPS);
  if (heroGap !== undefined) result.heroGap = heroGap;

  const headerLayout = readValidEnum<HeaderLayoutId>(raw.headerLayout, VALID_HEADER_LAYOUTS);
  if (headerLayout !== undefined) result.headerLayout = headerLayout;

  if (isBrandStackModeValue(raw.brandStack)) result.brandStack = raw.brandStack;

  const headerTopBg = readValidEnum<HeaderTopBgId>(raw.headerTopBg, VALID_HEADER_TOP_BGS);
  if (headerTopBg !== undefined) result.headerTopBg = headerTopBg;

  const meanderPos = readValidEnum<MeanderPosId>(raw.meanderPos, VALID_MEANDER_POS);
  if (meanderPos !== undefined) result.meanderPos = meanderPos;

  const headerFrameBounds = readValidEnum<HeaderFrameBoundsId>(
    raw.headerFrameBounds,
    VALID_HEADER_FRAME_BOUNDS
  );
  if (headerFrameBounds !== undefined) result.headerFrameBounds = headerFrameBounds;

  const navAlign = readValidEnum<NavAlignId>(raw.navAlign, VALID_NAV_ALIGNS);
  if (navAlign !== undefined) result.navAlign = navAlign;

  const navSpacing = readValidEnum<NavSpacingId>(raw.navSpacing, VALID_NAV_SPACINGS);
  if (navSpacing !== undefined) result.navSpacing = navSpacing;

  const catBtnStyle = readValidEnum<CatBtnStyleId>(raw.catBtnStyle, VALID_CAT_BTN_STYLES);
  if (catBtnStyle !== undefined) result.catBtnStyle = catBtnStyle;

  const catBtnIcon = readValidEnum<CatBtnIconId>(raw.catBtnIcon, VALID_CAT_BTN_ICONS);
  if (catBtnIcon !== undefined) result.catBtnIcon = catBtnIcon;

  const catMenuStyle = readValidEnum<CatMenuStyleId>(raw.catMenuStyle, VALID_CAT_MENU_STYLES);
  if (catMenuStyle !== undefined) result.catMenuStyle = catMenuStyle;
  const catGapX = readValidEnum<CatGapId>(raw.catGapX, VALID_CAT_GAPS);
  if (catGapX !== undefined) result.catGapX = catGapX;
  const catGapY = readValidEnum<CatGapId>(raw.catGapY, VALID_CAT_GAPS);
  if (catGapY !== undefined) result.catGapY = catGapY;

  const widgetTheme = readValidEnum<WidgetThemeId>(raw.widgetTheme, VALID_WIDGET_THEMES);
  if (widgetTheme !== undefined) result.widgetTheme = widgetTheme;

  const fontPreset = readValidEnum<FontPresetId>(raw.fontPreset, VALID_FONT_PRESETS);
  if (fontPreset !== undefined) result.fontPreset = fontPreset;

  const oosStyle = readValidEnum<OosStyleId>(raw.oosStyle, VALID_OOS_STYLES);
  if (oosStyle !== undefined) result.oosStyle = oosStyle;

  const oosSealVariant = readValidEnum<OosSealVariantId>(
    raw.oosSealVariant,
    VALID_OOS_SEAL_VARIANTS
  );
  if (oosSealVariant !== undefined) result.oosSealVariant = oosSealVariant;

  const stockBadgeStyle = readValidEnum<StockBadgeStyleId>(
    raw.stockBadgeStyle,
    VALID_STOCK_BADGE_STYLES
  );
  if (stockBadgeStyle !== undefined) result.stockBadgeStyle = stockBadgeStyle;

  const sidebarStyle = readValidEnum<SidebarStyleId>(raw.sidebarStyle, VALID_SIDEBAR_STYLES);
  if (sidebarStyle !== undefined) result.sidebarStyle = sidebarStyle;

  if (isOnOffMode(raw.promoRibbon)) result.promoRibbon = raw.promoRibbon;

  const promoStyle = readValidEnum<PromoStyleId>(raw.promoStyle, VALID_PROMO_STYLES);
  if (promoStyle !== undefined) result.promoStyle = promoStyle;

  const promoTone = readValidEnum<PromoToneId>(raw.promoTone, VALID_PROMO_TONES);
  if (promoTone !== undefined) result.promoTone = promoTone;

  if (isOnOffMode(raw.cardSwapImg)) result.cardSwapImg = raw.cardSwapImg;
  if (isOnOffMode(raw.cardShine)) result.cardShine = raw.cardShine;

  const pdpBuyTone = readValidEnum<PdpBuyToneId>(raw.pdpBuyTone, VALID_PDP_BUY_TONES);
  if (pdpBuyTone !== undefined) result.pdpBuyTone = pdpBuyTone;

  const pdpBadgePos = readValidEnum<PdpBadgePosId>(raw.pdpBadgePos, VALID_PDP_BADGE_POS);
  if (pdpBadgePos !== undefined) result.pdpBadgePos = pdpBadgePos;

  const pdpGalleryAnim = readValidEnum<PdpGalleryAnimId>(
    raw.pdpGalleryAnim,
    VALID_PDP_GALLERY_ANIMS
  );
  if (pdpGalleryAnim !== undefined) result.pdpGalleryAnim = pdpGalleryAnim;

  if (isOnOffMode(raw.pdpAutoplay)) result.pdpAutoplay = raw.pdpAutoplay;
  if (isPdpThumbTriggerValue(raw.pdpThumbTrigger)) result.pdpThumbTrigger = raw.pdpThumbTrigger;

  const pdpInfoGap = readValidEnum<PdpInfoGapId>(raw.pdpInfoGap, VALID_PDP_INFO_GAPS);
  if (pdpInfoGap !== undefined) result.pdpInfoGap = pdpInfoGap;

  const pdpSpecDensity = readValidEnum<PdpSpecDensityId>(
    raw.pdpSpecDensity,
    VALID_PDP_SPEC_DENSITIES
  );
  if (pdpSpecDensity !== undefined) result.pdpSpecDensity = pdpSpecDensity;

  const pdpImgFrame = readValidEnum<PdpImgFrameId>(raw.pdpImgFrame, VALID_PDP_IMG_FRAMES);
  if (pdpImgFrame !== undefined) result.pdpImgFrame = pdpImgFrame;

  const imgHover = readValidImgHover(raw.imgHover);
  if (imgHover !== undefined) result.imgHover = imgHover;

  return result;
}

function hydratePartialWithDefaults(partial: Partial<StudioConfigSnapshot>): StudioConfigSnapshot {
  return {
    uiTheme: partial.uiTheme ?? DEFAULT_UI_THEME,
    uiThemeScope: partial.uiThemeScope ?? DEFAULT_UI_THEME_SCOPE,
    heroBg: partial.heroBg ?? DEFAULT_HERO_BG,
    headerHeight: partial.headerHeight ?? DEFAULT_HEADER_HEIGHT,
    headerWidth: partial.headerWidth ?? DEFAULT_HEADER_WIDTH,
    pageBg: partial.pageBg ?? DEFAULT_PAGE_BG,
    headerFrame: partial.headerFrame ?? DEFAULT_HEADER_FRAME,
    catHover: partial.catHover ?? DEFAULT_CAT_HOVER,
    heroLayout: partial.heroLayout ?? DEFAULT_HERO_LAYOUT,
    heroCaption: partial.heroCaption ?? DEFAULT_HERO_CAPTION,
    heroGap: partial.heroGap ?? DEFAULT_HERO_GAP,
    headerLayout: partial.headerLayout ?? DEFAULT_HEADER_LAYOUT,
    brandStack: partial.brandStack ?? DEFAULT_BRAND_STACK,
    headerTopBg: partial.headerTopBg ?? DEFAULT_HEADER_TOP_BG,
    meanderPos: partial.meanderPos ?? DEFAULT_MEANDER_POS,
    headerFrameBounds: partial.headerFrameBounds ?? DEFAULT_HEADER_FRAME_BOUNDS,
    navAlign: partial.navAlign ?? DEFAULT_NAV_ALIGN,
    navSpacing: partial.navSpacing ?? DEFAULT_NAV_SPACING,
    catBtnStyle: partial.catBtnStyle ?? DEFAULT_CAT_BTN_STYLE,
    catBtnIcon: partial.catBtnIcon ?? DEFAULT_CAT_BTN_ICON,
    catMenuStyle: partial.catMenuStyle ?? DEFAULT_CAT_MENU_STYLE,
    catGapX: partial.catGapX ?? DEFAULT_CAT_GAP,
    catGapY: partial.catGapY ?? DEFAULT_CAT_GAP,
    widgetTheme: partial.widgetTheme ?? DEFAULT_WIDGET_THEME,
    fontPreset: partial.fontPreset ?? DEFAULT_FONT_PRESET,
    oosStyle: partial.oosStyle ?? DEFAULT_OOS_STYLE,
    oosSealVariant: partial.oosSealVariant ?? DEFAULT_OOS_SEAL_VARIANT,
    stockBadgeStyle: partial.stockBadgeStyle ?? DEFAULT_STOCK_BADGE_STYLE,
    sidebarStyle: partial.sidebarStyle ?? DEFAULT_SIDEBAR_STYLE,
    promoRibbon: partial.promoRibbon ?? DEFAULT_PROMO_RIBBON,
    promoStyle: partial.promoStyle ?? DEFAULT_PROMO_STYLE,
    promoTone: partial.promoTone ?? DEFAULT_PROMO_TONE,
    cardSwapImg: partial.cardSwapImg ?? DEFAULT_CARD_SWAP_IMG,
    cardShine: partial.cardShine ?? DEFAULT_CARD_SHINE,
    pdpBuyTone: partial.pdpBuyTone ?? DEFAULT_PDP_BUY_TONE,
    pdpBadgePos: partial.pdpBadgePos ?? DEFAULT_PDP_BADGE_POS,
    pdpGalleryAnim: partial.pdpGalleryAnim ?? DEFAULT_PDP_GALLERY_ANIM,
    pdpAutoplay: partial.pdpAutoplay ?? DEFAULT_PDP_AUTOPLAY,
    pdpThumbTrigger: partial.pdpThumbTrigger ?? DEFAULT_PDP_THUMB_TRIGGER,
    pdpInfoGap: partial.pdpInfoGap ?? DEFAULT_PDP_INFO_GAP,
    pdpSpecDensity: partial.pdpSpecDensity ?? DEFAULT_PDP_SPEC_DENSITY,
    pdpImgFrame: partial.pdpImgFrame ?? DEFAULT_PDP_IMG_FRAME,
    imgHover: partial.imgHover ?? DEFAULT_IMG_HOVER
  };
}

function sanitizeStoredSlot(raw: unknown, fallbackIndex: number): StudioSetupSlot | null {
  if (!isPlainRecord(raw)) return null;

  const parsedNumber =
    typeof raw.number === "number" && Number.isInteger(raw.number) && raw.number > 0
      ? raw.number
      : fallbackIndex + 1;
  const id =
    typeof raw.id === "string" && raw.id.trim().length > 0
      ? raw.id.trim()
      : `setup-${parsedNumber}`;
  const name =
    typeof raw.name === "string" && raw.name.trim().length > 0
      ? raw.name.trim()
      : `Setup ${parsedNumber}`;
  const note = typeof raw.note === "string" ? raw.note.slice(0, MAX_NOTE_LENGTH) : "";
  const savedAt =
    typeof raw.savedAt === "string" && !Number.isNaN(Date.parse(raw.savedAt))
      ? raw.savedAt
      : null;

  let config: StudioConfigSnapshot | null = null;
  if (isPlainRecord(raw.config)) {
    const partial = extractValidPartialConfig(raw.config);
    if (Object.keys(partial).length > 0) {
      config = hydratePartialWithDefaults(partial);
    }
  }

  return {
    id,
    number: parsedNumber,
    name,
    note,
    savedAt: config ? savedAt : null,
    config
  };
}

function parseStoredSetupsState(raw: string): StudioSetupsState {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isPlainRecord(parsed) || !Array.isArray(parsed.slots)) {
      return DEFAULT_SERVER_SETUPS_STATE;
    }

    const seenIds = new Set<string>();
    const normalizedSlots: StudioSetupSlot[] = [];

    for (let i = 0; i < parsed.slots.length && normalizedSlots.length < MAX_STUDIO_SETUPS; i++) {
      const slot = sanitizeStoredSlot(parsed.slots[i], i);
      if (!slot || seenIds.has(slot.id)) continue;
      seenIds.add(slot.id);
      normalizedSlots.push(slot);
    }

    if (normalizedSlots.length === 0) {
      return DEFAULT_SERVER_SETUPS_STATE;
    }

    const requestedActiveId =
      typeof parsed.activeSlotId === "string" ? parsed.activeSlotId.trim() : "";
    const activeSlotId = seenIds.has(requestedActiveId)
      ? requestedActiveId
      : normalizedSlots[0].id;

    return {
      activeSlotId,
      slots: normalizedSlots
    };
  } catch {
    return DEFAULT_SERVER_SETUPS_STATE;
  }
}

// Referentially stable external store cache (React 19 useSyncExternalStore invariant)
const setupsListeners = new Set<() => void>();
let cachedRaw: string | null | undefined = undefined;
let cachedState: StudioSetupsState = DEFAULT_SERVER_SETUPS_STATE;

function safeGetLocalStorageItem(key: string): string | null | undefined {
  if (typeof window === "undefined") return undefined;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return undefined;
  }
}

function notifySetupsListeners(): void {
  for (const listener of setupsListeners) {
    listener();
  }
}

function persistSetupsState(nextState: StudioSetupsState): void {
  cachedState = nextState;
  if (typeof window !== "undefined") {
    try {
      const serialized = JSON.stringify(nextState);
      window.localStorage.setItem(SETUPS_STORAGE_KEY, serialized);
      cachedRaw = serialized;
    } catch {
      // Keep in-memory state consistent with cachedRaw so getSnapshot stays stable
      const currentRaw = safeGetLocalStorageItem(SETUPS_STORAGE_KEY);
      if (currentRaw !== undefined) {
        cachedRaw = currentRaw;
      }
    }
  }
  notifySetupsListeners();
}

function persistLastActiveConfig(config: StudioConfigSnapshot): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(LAST_ACTIVE_CONFIG_KEY, JSON.stringify(config));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

export function readStudioSetupsSnapshot(): StudioSetupsState {
  if (typeof window === "undefined") {
    return DEFAULT_SERVER_SETUPS_STATE;
  }

  let raw: string | null;
  try {
    raw = window.localStorage.getItem(SETUPS_STORAGE_KEY);
  } catch {
    return cachedState;
  }

  if (raw === cachedRaw) {
    return cachedState;
  }

  if (raw === null) {
    cachedRaw = null;
    cachedState = DEFAULT_SERVER_SETUPS_STATE;
    return cachedState;
  }

  cachedRaw = raw;
  cachedState = parseStoredSetupsState(raw);
  return cachedState;
}

export function getServerStudioSetupsSnapshot(): StudioSetupsState {
  return DEFAULT_SERVER_SETUPS_STATE;
}

export function subscribeStudioSetups(onStoreChange: () => void): () => void {
  setupsListeners.add(onStoreChange);

  if (typeof window === "undefined") {
    return () => {
      setupsListeners.delete(onStoreChange);
    };
  }

  const handleStorage = (event: StorageEvent): void => {
    if (event.key === null || event.key === SETUPS_STORAGE_KEY) {
      cachedRaw = undefined;
      onStoreChange();
    }
  };

  window.addEventListener("storage", handleStorage);
  return () => {
    setupsListeners.delete(onStoreChange);
    window.removeEventListener("storage", handleStorage);
  };
}

export function captureCurrentStudioConfig(imgHover: string): StudioConfigSnapshot {
  const safeImgHover = readValidImgHover(imgHover) ?? DEFAULT_IMG_HOVER;
  return {
    uiTheme: readUiThemeSnapshot(),
    uiThemeScope: readUiThemeScopeSnapshot(),
    heroBg: readHeroBgSnapshot(),
    headerHeight: readHeaderHeightSnapshot(),
    headerWidth: readHeaderWidthSnapshot(),
    pageBg: readPageBgSnapshot(),
    headerFrame: readHeaderFrameSnapshot(),
    catHover: readCatHoverSnapshot(),
    heroLayout: readHeroLayoutSnapshot(),
    heroCaption: readHeroCaptionSnapshot(),
    heroGap: readHeroGapSnapshot(),
    headerLayout: readHeaderLayoutSnapshot(),
    brandStack: readBrandStackSnapshot(),
    headerTopBg: readHeaderTopBgSnapshot(),
    meanderPos: readMeanderPosSnapshot(),
    headerFrameBounds: readHeaderFrameBoundsSnapshot(),
    navAlign: readNavAlignSnapshot(),
    navSpacing: readNavSpacingSnapshot(),
    catBtnStyle: readCatBtnStyleSnapshot(),
    catBtnIcon: readCatBtnIconSnapshot(),
    catMenuStyle: readCatMenuStyleSnapshot(),
    catGapX: readCatGapXSnapshot(),
    catGapY: readCatGapYSnapshot(),
    widgetTheme: readWidgetThemeSnapshot(),
    fontPreset: readFontPresetSnapshot(),
    oosStyle: readOosStyleSnapshot(),
    oosSealVariant: readOosSealVariantSnapshot(),
    stockBadgeStyle: readStockBadgeStyleSnapshot(),
    sidebarStyle: readSidebarStyleSnapshot(),
    promoRibbon: readPromoRibbonSnapshot(),
    promoStyle: readPromoStyleSnapshot(),
    promoTone: readPromoToneSnapshot(),
    cardSwapImg: readCardSwapImgSnapshot(),
    cardShine: readCardShineSnapshot(),
    pdpBuyTone: readPdpBuyToneSnapshot(),
    pdpBadgePos: readPdpBadgePosSnapshot(),
    pdpGalleryAnim: readPdpGalleryAnimSnapshot(),
    pdpAutoplay: readPdpAutoplaySnapshot(),
    pdpThumbTrigger: readPdpThumbTriggerSnapshot(),
    pdpInfoGap: readPdpInfoGapSnapshot(),
    pdpSpecDensity: readPdpSpecDensitySnapshot(),
    pdpImgFrame: readPdpImgFrameSnapshot(),
    imgHover: safeImgHover
  };
}

function readCurrentImgHoverFallback(): string {
  if (typeof window !== "undefined") {
    try {
      const fromSession = readValidImgHover(window.sessionStorage.getItem(IMG_HOVER_SESSION_KEY));
      if (fromSession !== undefined) return fromSession;
    } catch {
      // Ignore storage errors
    }
  }
  return DEFAULT_IMG_HOVER;
}

export function applyStudioConfigSnapshot(
  config: Partial<StudioConfigSnapshot>,
  writeImgHover: (next: string) => void
): void {
  const valid = extractValidPartialConfig(config as Record<string, unknown>);

  if (valid.uiTheme !== undefined) writeUiTheme(valid.uiTheme);
  if (valid.uiThemeScope !== undefined) writeUiThemeScope(valid.uiThemeScope);
  if (valid.heroBg !== undefined) writeHeroBg(valid.heroBg);
  if (valid.headerHeight !== undefined) writeHeaderHeight(valid.headerHeight);
  if (valid.headerWidth !== undefined) writeHeaderWidth(valid.headerWidth);
  if (valid.pageBg !== undefined) writePageBg(valid.pageBg);
  if (valid.headerFrame !== undefined) writeHeaderFrame(valid.headerFrame);
  if (valid.catHover !== undefined) writeCatHover(valid.catHover);
  if (valid.heroLayout !== undefined) writeHeroLayout(valid.heroLayout);
  if (valid.heroCaption !== undefined) writeHeroCaption(valid.heroCaption);
  if (valid.heroGap !== undefined) writeHeroGap(valid.heroGap);
  if (valid.headerLayout !== undefined) writeHeaderLayout(valid.headerLayout);
  if (valid.brandStack !== undefined) writeBrandStack(valid.brandStack);
  if (valid.headerTopBg !== undefined) writeHeaderTopBg(valid.headerTopBg);
  if (valid.meanderPos !== undefined) writeMeanderPos(valid.meanderPos);
  if (valid.headerFrameBounds !== undefined) writeHeaderFrameBounds(valid.headerFrameBounds);
  if (valid.navAlign !== undefined) writeNavAlign(valid.navAlign);
  if (valid.navSpacing !== undefined) writeNavSpacing(valid.navSpacing);
  if (valid.catBtnStyle !== undefined) writeCatBtnStyle(valid.catBtnStyle);
  if (valid.catBtnIcon !== undefined) writeCatBtnIcon(valid.catBtnIcon);
  if (valid.catMenuStyle !== undefined) writeCatMenuStyle(valid.catMenuStyle);
  if (valid.catGapX !== undefined) writeCatGapX(valid.catGapX);
  if (valid.catGapY !== undefined) writeCatGapY(valid.catGapY);
  if (valid.widgetTheme !== undefined) writeWidgetTheme(valid.widgetTheme);
  if (valid.fontPreset !== undefined) writeFontPreset(valid.fontPreset);
  if (valid.oosStyle !== undefined) writeOosStyle(valid.oosStyle);
  if (valid.oosSealVariant !== undefined) writeOosSealVariant(valid.oosSealVariant);
  if (valid.stockBadgeStyle !== undefined) writeStockBadgeStyle(valid.stockBadgeStyle);
  if (valid.sidebarStyle !== undefined) writeSidebarStyle(valid.sidebarStyle);
  if (valid.promoRibbon !== undefined) writePromoRibbon(valid.promoRibbon);
  if (valid.promoStyle !== undefined) writePromoStyle(valid.promoStyle);
  if (valid.promoTone !== undefined) writePromoTone(valid.promoTone);
  if (valid.cardSwapImg !== undefined) writeCardSwapImg(valid.cardSwapImg);
  if (valid.cardShine !== undefined) writeCardShine(valid.cardShine);
  if (valid.pdpBuyTone !== undefined) writePdpBuyTone(valid.pdpBuyTone);
  if (valid.pdpBadgePos !== undefined) writePdpBadgePos(valid.pdpBadgePos);
  if (valid.pdpGalleryAnim !== undefined) writePdpGalleryAnim(valid.pdpGalleryAnim);
  if (valid.pdpAutoplay !== undefined) writePdpAutoplay(valid.pdpAutoplay);
  if (valid.pdpThumbTrigger !== undefined) writePdpThumbTrigger(valid.pdpThumbTrigger);
  if (valid.pdpInfoGap !== undefined) writePdpInfoGap(valid.pdpInfoGap);
  if (valid.pdpSpecDensity !== undefined) writePdpSpecDensity(valid.pdpSpecDensity);
  if (valid.pdpImgFrame !== undefined) writePdpImgFrame(valid.pdpImgFrame);
  if (valid.imgHover !== undefined) writeImgHover(valid.imgHover);

  const effectiveImgHover = valid.imgHover ?? readCurrentImgHoverFallback();
  const mergedSnapshot = captureCurrentStudioConfig(effectiveImgHover);
  persistLastActiveConfig(mergedSnapshot);
}

function hasAnyStudioSessionKey(storage: Storage): boolean {
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (key !== null && key.startsWith(SESSION_KEY_PREFIX)) {
      return true;
    }
  }
  return false;
}

export function restoreLastPersistedStudioConfig(
  writeImgHover: (next: string) => void
): boolean {
  if (typeof window === "undefined") return false;

  try {
    const ss = window.sessionStorage;
    const hasActiveTheme =
      ss.getItem(THEME_SESSION_KEY) !== null || ss.getItem(LEGACY_THEME_SESSION_KEY) !== null;
    const isFreshSession = ss.length === 0 || (!hasActiveTheme && !hasAnyStudioSessionKey(ss));

    if (!isFreshSession) {
      return false;
    }

    const rawLastConfig = window.localStorage.getItem(LAST_ACTIVE_CONFIG_KEY);
    if (!rawLastConfig) {
      return false;
    }

    const parsed = parseImportedSetupConfig(rawLastConfig);
    if (!parsed) {
      return false;
    }

    applyStudioConfigSnapshot(parsed, writeImgHover);
    return true;
  } catch {
    return false;
  }
}

export function selectSetupSlot(slotId: string): StudioSetupSlot | null {
  const current = readStudioSetupsSnapshot();
  const found = current.slots.find((slot) => slot.id === slotId);
  if (!found) return null;

  if (current.activeSlotId !== slotId) {
    persistSetupsState({
      activeSlotId: slotId,
      slots: current.slots
    });
  }
  return found;
}

export function saveCurrentConfigToSlot(
  slotId: string,
  config: Partial<StudioConfigSnapshot>,
  note?: string
): StudioSetupSlot | null {
  const current = readStudioSetupsSnapshot();
  const index = current.slots.findIndex((slot) => slot.id === slotId);
  if (index === -1) return null;

  const existing = current.slots[index];
  const validPartial = extractValidPartialConfig(config as Record<string, unknown>);
  const baseConfig = captureCurrentStudioConfig(
    validPartial.imgHover ?? readCurrentImgHoverFallback()
  );
  const savedConfig: StudioConfigSnapshot = {
    ...baseConfig,
    ...validPartial
  };
  const updatedSlot: StudioSetupSlot = {
    ...existing,
    note: note !== undefined ? note.trim().slice(0, MAX_NOTE_LENGTH) : existing.note,
    savedAt: new Date().toISOString(),
    config: savedConfig
  };

  const nextSlots = current.slots.map((slot, idx) => (idx === index ? updatedSlot : slot));
  persistSetupsState({
    activeSlotId: slotId,
    slots: nextSlots
  });
  persistLastActiveConfig(savedConfig);
  return updatedSlot;
}

export function updateSetupSlotNote(slotId: string, note: string): void {
  const current = readStudioSetupsSnapshot();
  const index = current.slots.findIndex((slot) => slot.id === slotId);
  if (index === -1) return;

  const sanitizedNote = note.slice(0, MAX_NOTE_LENGTH);
  if (current.slots[index].note === sanitizedNote) return;

  const nextSlots = current.slots.map((slot, idx) =>
    idx === index ? { ...slot, note: sanitizedNote } : slot
  );
  persistSetupsState({
    activeSlotId: current.activeSlotId,
    slots: nextSlots
  });
}

export function addNewSetupSlot(): StudioSetupSlot {
  const current = readStudioSetupsSnapshot();
  if (current.slots.length >= MAX_STUDIO_SETUPS) {
    return current.slots[current.slots.length - 1];
  }

  let nextNumber = current.slots.reduce((max, slot) => Math.max(max, slot.number), 0) + 1;
  const existingIds = new Set(current.slots.map((slot) => slot.id));
  while (existingIds.has(`setup-${nextNumber}`)) {
    nextNumber += 1;
  }

  const created: StudioSetupSlot = {
    id: `setup-${nextNumber}`,
    number: nextNumber,
    name: `Setup ${nextNumber}`,
    note: "",
    savedAt: null,
    config: null
  };

  persistSetupsState({
    activeSlotId: created.id,
    slots: [...current.slots, created]
  });
  return created;
}

export function clearOrDeleteSetupSlot(slotId: string): void {
  const current = readStudioSetupsSnapshot();
  const index = current.slots.findIndex((slot) => slot.id === slotId);
  if (index === -1) return;

  const target = current.slots[index];
  if (current.slots.length > 3 && target.number > 3) {
    const remainingSlots = current.slots.filter((slot) => slot.id !== slotId);
    const nextActiveSlotId =
      current.activeSlotId === slotId
        ? remainingSlots[Math.max(0, index - 1)]?.id ?? remainingSlots[0].id
        : current.activeSlotId;
    persistSetupsState({
      activeSlotId: nextActiveSlotId,
      slots: remainingSlots
    });
    return;
  }

  const clearedSlot: StudioSetupSlot = {
    ...target,
    note: "",
    savedAt: null,
    config: null
  };
  const nextSlots = current.slots.map((slot, idx) => (idx === index ? clearedSlot : slot));
  persistSetupsState({
    activeSlotId: current.activeSlotId,
    slots: nextSlots
  });
}

export function getSetupSummaryHighlights(config: StudioConfigSnapshot): string[] {
  const theme = getUiThemePreset(config.uiTheme);
  const font = getFontPresetOption(config.fontPreset);
  const headerLayout = getHeaderLayoutPreset(config.headerLayout);
  const buyTone = getPdpBuyTonePreset(config.pdpBuyTone);
  const imgFrame = getPdpImgFramePreset(config.pdpImgFrame);

  return [
    `Theme: ${theme.shortLabel}`,
    `Font: ${font.pairLabel}`,
    `Header: ${headerLayout.shortLabel}`,
    `Nút mua: ${buyTone.label}`,
    `Khung ảnh SP: ${imgFrame.label}`
  ];
}

export function formatSavedTimeVi(iso: string | null): string {
  if (!iso) return "Chưa lưu";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "Chưa lưu";

  const hours = String(date.getHours()).padStart(2, "0");
  const minutes = String(date.getMinutes()).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  return `${hours}:${minutes} · ${day}/${month}`;
}

export function formatSetupForHandoff(slot: StudioSetupSlot): string {
  const header = `=== CHỐT GIAO DIỆN TRÀ TÂM GIAO — ${slot.name} ===`;
  if (!slot.config) {
    return `${header}\nTrạng thái: Chưa lưu cấu hình`;
  }

  const cfg = slot.config;
  const theme = getUiThemePreset(cfg.uiTheme);
  const pageBg = getPageBgPreset(cfg.pageBg);
  const font = getFontPresetOption(cfg.fontPreset);
  const headerLayout = getHeaderLayoutPreset(cfg.headerLayout);
  const headerHeight = getHeaderHeightPreset(cfg.headerHeight);
  const headerWidth = getHeaderWidthPreset(cfg.headerWidth);
  const headerFrame = getHeaderFramePreset(cfg.headerFrame);
  const catBtnIcon = getCatBtnIconPreset(cfg.catBtnIcon);
  const heroBg = getHeroBgPreset(cfg.heroBg);
  const heroLayout = getHeroLayoutPreset(cfg.heroLayout);
  const widgetTheme = getWidgetThemePreset(cfg.widgetTheme);
  const sidebarStyle = getSidebarStylePreset(cfg.sidebarStyle);
  const oosStyle = getOosStylePreset(cfg.oosStyle);
  const promoStyle = getPromoStylePreset(cfg.promoStyle);
  const pdpBuyTone = getPdpBuyTonePreset(cfg.pdpBuyTone);
  const pdpImgFrame = getPdpImgFramePreset(cfg.pdpImgFrame);
  const pdpGalleryAnim = getPdpGalleryAnimPreset(cfg.pdpGalleryAnim);

  const lines: string[] = [header];
  if (slot.savedAt) {
    lines.push(`Lưu lúc: ${formatSavedTimeVi(slot.savedAt)}`);
  }
  if (slot.note.trim().length > 0) {
    lines.push(`Ghi chú: ${slot.note.trim()}`);
  }

  lines.push(
    `- Theme màu: ${theme.label} (${cfg.uiThemeScope === "full" ? "Toàn trang" : "Chỉ Header"}) | Nền trang: ${pageBg.label}`,
    `- Font chữ: ${font.label} (${font.pairLabel})`,
    `- Header: ${headerLayout.label} · Cao ${headerHeight.shortPx} · Rộng ${headerWidth.shortPx} · Khung ${headerFrame.shortLabel} · Icon danh mục ${catBtnIcon.shortLabel} · Menu danh mục ${getCatMenuStylePreset(cfg.catMenuStyle).shortLabel}`,
    `- Hero: ${heroBg.shortLabel} · Bố cục ${heroLayout.label} (${heroLayout.shortPx}) · Chữ Hero ${cfg.heroCaption === "show" ? "Hiện" : "Ẩn"}`,
    `- Widget & Sidebar: ${widgetTheme.label} · ${sidebarStyle.shortLabel}`,
    `- Thẻ SP: Hover ${cfg.imgHover} · Hết hàng ${oosStyle.shortLabel} · Khuyến mãi ${cfg.promoRibbon === "on" ? promoStyle.shortLabel : "Tắt"}`,
    `- Trang chi tiết SP: Nút Mua ${pdpBuyTone.label} · Khung ảnh ${pdpImgFrame.label} · Chuyển ảnh ${pdpGalleryAnim.label}`,
    "--- JSON CẤU HÌNH ---",
    JSON.stringify(cfg)
  );

  return lines.join("\n");
}

function collectJsonObjectCandidates(text: string): string[] {
  const candidates: string[] = [];
  let depth = 0;
  let start = -1;
  let inString = false;
  let escaped = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];

    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      continue;
    }

    if (ch === "{") {
      if (depth === 0) start = i;
      depth += 1;
    } else if (ch === "}" && depth > 0) {
      depth -= 1;
      if (depth === 0 && start !== -1) {
        candidates.push(text.slice(start, i + 1));
        start = -1;
      }
    }
  }

  return candidates;
}

function parseSingleObjectToPartial(rawObj: string): Partial<StudioConfigSnapshot> | null {
  try {
    const parsed: unknown = JSON.parse(rawObj);
    if (!isPlainRecord(parsed)) return null;

    const direct = extractValidPartialConfig(parsed);
    if (Object.keys(direct).length > 0) {
      return direct;
    }

    if (isPlainRecord(parsed.config)) {
      const nested = extractValidPartialConfig(parsed.config);
      if (Object.keys(nested).length > 0) {
        return nested;
      }
    }

    return null;
  } catch {
    return null;
  }
}

export function parseImportedSetupConfig(rawText: string): Partial<StudioConfigSnapshot> | null {
  const trimmed = rawText.trim();
  if (trimmed.length === 0) return null;

  const directParsed = parseSingleObjectToPartial(trimmed);
  if (directParsed) {
    return directParsed;
  }

  const candidates = collectJsonObjectCandidates(trimmed);
  let bestMatch: Partial<StudioConfigSnapshot> | null = null;
  let bestCount = 0;

  for (const candidate of candidates) {
    const parsed = parseSingleObjectToPartial(candidate);
    if (!parsed) continue;
    const count = Object.keys(parsed).length;
    if (count > bestCount) {
      bestMatch = parsed;
      bestCount = count;
    }
  }

  return bestMatch;
}

// Studio Drawer visibility store is delegated to ./preview-runtime so lightweight
// storefront components do not pull this full Studio setup engine into first-load JS.
