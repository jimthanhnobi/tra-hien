// Temporary Owner preview configuration & external store — lock final choices before G4 freeze
import { STOCK_TEA_HERO_PRESETS, TEAPOT_HERO_PRESETS } from "./hero-teapot-presets";
import {
  rStudio,
  subStudio,
  wStudio,
  type BrandStackMode,
  type CatBtnIconId,
  DEFAULT_CAT_GAP,
  type CatGapId,
  type CatMenuStyleId,
  type HeaderFrameBoundsId,
  type HeaderLayoutId,
  type HeroBgId,
  type PdpAutoplayId,
  type PdpBadgePosId,
  type PdpThumbTriggerId
} from "./preview-runtime";

export const DEFAULT_HERO_BG: HeroBgId = "hero-gaiwan-ash";
export const DEFAULT_HEADER_LAYOUT: HeaderLayoutId = "two-tier-editorial";
export const DEFAULT_BRAND_STACK: BrandStackMode = "inline";
export const DEFAULT_HEADER_FRAME_BOUNDS: HeaderFrameBoundsId = "full-bar";
export const DEFAULT_CAT_BTN_ICON: CatBtnIconId = "bars-stagger";
export const DEFAULT_CAT_MENU_STYLE: CatMenuStyleId = "plain";
export const DEFAULT_PDP_BADGE_POS: PdpBadgePosId = "below-title";
export const DEFAULT_PDP_AUTOPLAY: PdpAutoplayId = "on";
export const DEFAULT_PDP_THUMB_TRIGGER: PdpThumbTriggerId = "hover";

export const readHeroBgSnapshot = (): HeroBgId => rStudio("trahien_hero_bg_preset", DEFAULT_HERO_BG);
export const getServerHeroBgSnapshot = (): HeroBgId => DEFAULT_HERO_BG;
export const subscribeHeroBg = subStudio;
export const writeHeroBg = (v: HeroBgId) => wStudio("trahien_hero_bg_preset", v);

export const readHeaderLayoutSnapshot = (): HeaderLayoutId => rStudio("trahien_hdr_layout_preset", DEFAULT_HEADER_LAYOUT);
export const getServerHeaderLayoutSnapshot = (): HeaderLayoutId => DEFAULT_HEADER_LAYOUT;
export const subscribeHeaderLayout = subStudio;
export const writeHeaderLayout = (v: HeaderLayoutId) => wStudio("trahien_hdr_layout_preset", v, "hdrLayout");

export const readBrandStackSnapshot = (): BrandStackMode => rStudio("trahien_brand_stack_mode", DEFAULT_BRAND_STACK);
export const getServerBrandStackSnapshot = (): BrandStackMode => DEFAULT_BRAND_STACK;
export const subscribeBrandStack = subStudio;
export const writeBrandStack = (v: BrandStackMode) => wStudio("trahien_brand_stack_mode", v, "brandStack");

export const readHeaderFrameBoundsSnapshot = (): HeaderFrameBoundsId => rStudio("trahien_hdr_bounds_preset", DEFAULT_HEADER_FRAME_BOUNDS);
export const getServerHeaderFrameBoundsSnapshot = (): HeaderFrameBoundsId => DEFAULT_HEADER_FRAME_BOUNDS;
export const subscribeHeaderFrameBounds = subStudio;
export const writeHeaderFrameBounds = (v: HeaderFrameBoundsId) => wStudio("trahien_hdr_bounds_preset", v, "hdrFrameBounds");

export const readCatBtnIconSnapshot = (): CatBtnIconId => rStudio("trahien_cat_btn_icon_preset", DEFAULT_CAT_BTN_ICON);
export const getServerCatBtnIconSnapshot = (): CatBtnIconId => DEFAULT_CAT_BTN_ICON;
export const subscribeCatBtnIcon = subStudio;
export const writeCatBtnIcon = (v: CatBtnIconId) => wStudio("trahien_cat_btn_icon_preset", v, "catBtnIcon");

export const readCatMenuStyleSnapshot = (): CatMenuStyleId => rStudio("trahien_cat_menu_style", DEFAULT_CAT_MENU_STYLE);
export const getServerCatMenuStyleSnapshot = (): CatMenuStyleId => DEFAULT_CAT_MENU_STYLE;
export const subscribeCatMenuStyle = subStudio;
export const writeCatMenuStyle = (v: CatMenuStyleId) => wStudio("trahien_cat_menu_style", v);
export const writeCatGapX = (v: CatGapId) => wStudio("trahien_cat_gap_x", v);
export const writeCatGapY = (v: CatGapId) => wStudio("trahien_cat_gap_y", v);

export const readPdpBadgePosSnapshot = (): PdpBadgePosId => rStudio("trahien_pdp_badge_pos", DEFAULT_PDP_BADGE_POS);
export const getServerPdpBadgePosSnapshot = (): PdpBadgePosId => DEFAULT_PDP_BADGE_POS;
export const subscribePdpBadgePos = subStudio;
export const writePdpBadgePos = (v: PdpBadgePosId) => wStudio("trahien_pdp_badge_pos", v, "pdpBadgePos");

export const readPdpAutoplaySnapshot = (): PdpAutoplayId => rStudio("trahien_pdp_autoplay", DEFAULT_PDP_AUTOPLAY);
export const getServerPdpAutoplaySnapshot = (): PdpAutoplayId => DEFAULT_PDP_AUTOPLAY;
export const subscribePdpAutoplay = subStudio;
export const writePdpAutoplay = (v: PdpAutoplayId) => wStudio("trahien_pdp_autoplay", v, "pdpAutoplay");

export const readPdpThumbTriggerSnapshot = (): PdpThumbTriggerId => rStudio("trahien_pdp_thumb_trigger", DEFAULT_PDP_THUMB_TRIGGER);
export const getServerPdpThumbTriggerSnapshot = (): PdpThumbTriggerId => DEFAULT_PDP_THUMB_TRIGGER;
export const subscribePdpThumbTrigger = subStudio;
export const writePdpThumbTrigger = (v: PdpThumbTriggerId) => wStudio("trahien_pdp_thumb_trigger", v, "pdpThumbTrigger");

export {
  type BrandStackMode,
  type CatBtnIconId,
  type CatMenuStyleId,
  type HeaderFrameBoundsId,
  type HeaderLayoutId,
  type HeroBgId,
  type PdpAutoplayId,
  type PdpBadgePosId,
  type PdpThumbTriggerId
};

export type UiThemeId =
  | "paper-warm"
  | "zisha-deep"
  | "shan-forest"
  | "ash-charcoal"
  | "clay-sand"
  | "smoked-oak";

export type UiThemeScope = "full" | "header-only";

export type HeaderHeightId = "compact" | "balanced" | "tall";
export type HeaderWidthId = "grid" | "wide" | "full";
export type PageBgId =
  | "pure-white"
  | "porcelain"
  | "paper-warm"
  | "warm-linen"
  | "theme-tint";

export type HeaderFrameId =
  | "none"
  | "gold-double"
  | "corner-dragon"
  | "meander-frieze"
  | "royal-crest"
  | "phoenix-lace"
  | "lacquer-box"
  | "bamboo-seal";

export type HeaderTopBgId =
  | "white"
  | "paper"
  | "amber-gold"
  | "clay-sand"
  | "match-nav"
  | "shan-deep"
  | "zisha-deep";

export type MeanderPosId =
  | "full-bottom"
  | "full-wrap"
  | "corners-4"
  | "top-left"
  | "bottom-right";

export type HeroGapId = "0" | "12" | "20" | "32" | "48";
export type NavAlignId = "auto" | "left" | "center" | "right" | "between";
export type NavSpacingId = "tight" | "normal" | "airy" | "wide";
export type CatBtnStyleId =
  | "minimal-text"
  | "gold-outline"
  | "solid-accent"
  | "imperial-pill"
  | "corner-seal";

export type WidgetThemeId =
  | "hotel-champagne"
  | "royal-emerald"
  | "zisha-velvet"
  | "obsidian-gold"
  | "silk-gold"
  | "auto-sync";

export type FontPresetId =
  | "default-editorial"
  | "royal-serif"
  | "heritage-classic"
  | "artisan-book"
  | "modern-gallery";

export type OosStyleId =
  | "ceramic-seal"
  | "imperial-crest-seal"
  | "boutique-glass"
  | "editorial-minimal";

export type OosSealVariantId =
  | "porcelain-lotus"
  | "cinnabar-artisan"
  | "zisha-meander"
  | "emerald-bamboo"
  | "obsidian-sunburst"
  | "burgundy-imperial";

export type PromoStyleId =
  | "wide-silk-ribbon"
  | "bookmark-pennant"
  | "hanging-tassel-tag"
  | "folded-wrap-ribbon"
  | "wax-seal-stamp"
  | "floating-pill-luxe";

export type PromoToneId =
  | "imperial-mix"
  | "crimson-velvet"
  | "zisha-mahogany"
  | "shan-emerald-gold";

export interface OosSealVariantPreset {
  id: OosSealVariantId;
  label: string;
  shortLabel: string;
  desc: string;
  swatchBg: string;
  swatchRing: string;
}

export interface PromoTonePreset {
  id: PromoToneId;
  label: string;
  swatch: string;
}

export type StockBadgeStyleId = "pill-glass" | "architectural" | "gallery-seal";

export type SidebarStyleId =
  | "hotel-gallery"
  | "imperial-frame"
  | "dark-lacquer"
  | "minimal-editorial"
  | "soft-cards";

export interface SidebarStylePreset {
  id: SidebarStyleId;
  label: string;
  shortLabel: string;
  desc: string;
  swatches: readonly [string, string];
}

export type PromoRibbonMode = "on" | "off";

export type CardSwapImgMode = "on" | "off";
export type CardShineMode = "on" | "off";

export type PdpBuyToneId =
  | "crimson-tea"
  | "zisha-brown"
  | "imperial-gold"
  | "emerald-jade"
  | "terracotta-warm"
  | "obsidian-dark";

export interface PdpBuyTonePreset {
  id: PdpBuyToneId;
  label: string;
  swatch: string;
  desc: string;
}

export interface PdpBadgePosPreset {
  id: PdpBadgePosId;
  label: string;
  desc: string;
}

export type PdpGalleryAnimId =
  | "fade-zoom"
  | "slide-smooth"
  | "silk-curtain"
  | "cinematic-kenburns";

export interface PdpGalleryAnimPreset {
  id: PdpGalleryAnimId;
  label: string;
  desc: string;
}

export type PdpInfoGapId = "compact" | "balanced" | "airy";

export interface PdpInfoGapPreset {
  id: PdpInfoGapId;
  label: string;
  desc: string;
}

export type PdpSpecDensityId = "tight" | "normal" | "relaxed";

export interface PdpSpecDensityPreset {
  id: PdpSpecDensityId;
  label: string;
  desc: string;
}

export type PdpImgFrameId =
  | "none"
  | "hairline"
  | "soft-shadow"
  | "gallery-mat"
  | "imperial-gold";

export interface PdpImgFramePreset {
  id: PdpImgFrameId;
  label: string;
  desc: string;
}

export interface WidgetThemePreset {
  id: WidgetThemeId;
  label: string;
  shortLabel: string;
  desc: string;
  headerSwatch: string;
  trustSwatch: string;
  accentColor: string;
}

export interface FontPresetOption {
  id: FontPresetId;
  label: string;
  pairLabel: string;
  desc: string;
  previewSans: string;
  previewSerif: string;
}

export interface HeaderTopBgPreset {
  id: HeaderTopBgId;
  label: string;
  swatch: string;
}

export type CatHoverId =
  | "clean"
  | "imperial-gold"
  | "lacquer-dark"
  | "phoenix-scroll"
  | "meander-seal";

export type HeroLayoutId =
  | "boxed-classic"
  | "wide-banner"
  | "wide-cinematic"
  | "full-editorial";

export type HeroCaptionMode = "show" | "hide";

export interface HeroLayoutPreset {
  id: HeroLayoutId;
  label: string;
  shortPx: string;
  desc: string;
}

export interface OrnamentPreset<T extends string> {
  id: T;
  label: string;
  shortLabel: string;
  desc: string;
}

export interface PageBgPreset {
  id: PageBgId;
  label: string;
  swatch: string;
  hexLabel: string;
}

export interface HeaderHeightPreset {
  id: HeaderHeightId;
  label: string;
  shortPx: string;
  desc: string;
}

export interface HeaderWidthPreset {
  id: HeaderWidthId;
  label: string;
  shortPx: string;
  desc: string;
}

export interface UiThemePreset {
  id: UiThemeId;
  label: string;
  shortLabel: string;
  desc: string;
  swatches: readonly [string, string, string];
  hexSummary: string;
  recommendedHeroId: HeroBgId;
  isDarkHeader: boolean;
}

export interface HeroBgPreset {
  id: HeroBgId;
  label: string;
  shortLabel: string;
  desc: string;
  src: string;
  objectPosition: string;
  overlayCss: string;
  pairedThemes: ReadonlyArray<UiThemeId>;
}

export const DEFAULT_UI_THEME: UiThemeId = "shan-forest";
export const DEFAULT_UI_THEME_SCOPE: UiThemeScope = "full";
export const DEFAULT_HEADER_HEIGHT: HeaderHeightId = "balanced";
export const DEFAULT_HEADER_WIDTH: HeaderWidthId = "grid";
export const DEFAULT_PAGE_BG: PageBgId = "pure-white";
export const DEFAULT_HEADER_FRAME: HeaderFrameId = "phoenix-lace";
export const DEFAULT_CAT_HOVER: CatHoverId = "imperial-gold";
export const DEFAULT_HERO_LAYOUT: HeroLayoutId = "boxed-classic";
export const DEFAULT_HERO_CAPTION: HeroCaptionMode = "show";
export const DEFAULT_HEADER_TOP_BG: HeaderTopBgId = "white";
export const DEFAULT_MEANDER_POS: MeanderPosId = "full-bottom";
export const DEFAULT_HERO_GAP: HeroGapId = "32";
export const DEFAULT_NAV_ALIGN: NavAlignId = "center";
export const DEFAULT_NAV_SPACING: NavSpacingId = "airy";
export const DEFAULT_CAT_BTN_STYLE: CatBtnStyleId = "corner-seal";
export const DEFAULT_WIDGET_THEME: WidgetThemeId = "royal-emerald";
export const DEFAULT_FONT_PRESET: FontPresetId = "artisan-book";
export const DEFAULT_OOS_STYLE: OosStyleId = "ceramic-seal";
export const DEFAULT_OOS_SEAL_VARIANT: OosSealVariantId = "porcelain-lotus";
export const DEFAULT_STOCK_BADGE_STYLE: StockBadgeStyleId = "architectural";
export const DEFAULT_SIDEBAR_STYLE: SidebarStyleId = "hotel-gallery";
export const DEFAULT_PROMO_RIBBON: PromoRibbonMode = "on";
export const DEFAULT_PROMO_STYLE: PromoStyleId = "bookmark-pennant";
export const DEFAULT_PROMO_TONE: PromoToneId = "imperial-mix";
export const DEFAULT_CARD_SWAP_IMG: CardSwapImgMode = "on";
export const DEFAULT_CARD_SHINE: CardShineMode = "off";
export const DEFAULT_PDP_BUY_TONE: PdpBuyToneId = "obsidian-dark";
export const DEFAULT_PDP_GALLERY_ANIM: PdpGalleryAnimId = "fade-zoom";
export const DEFAULT_PDP_INFO_GAP: PdpInfoGapId = "compact";
export const DEFAULT_PDP_SPEC_DENSITY: PdpSpecDensityId = "normal";
export const DEFAULT_PDP_IMG_FRAME: PdpImgFrameId = "hairline";

export const PDP_BUY_TONE_PRESETS: ReadonlyArray<PdpBuyTonePreset> = [
  {
    id: "crimson-tea",
    label: "Đỏ Chu Sa",
    swatch: "#9E2222",
    desc: "Đỏ chu sa nổi bật, kích thích chốt đơn"
  },
  {
    id: "zisha-brown",
    label: "Nâu Tử Sa",
    swatch: "#4A2614",
    desc: "Nâu tử sa trầm ấm đồng bộ thương hiệu"
  },
  {
    id: "imperial-gold",
    label: "Vàng Ánh Kim",
    swatch: "#B88224",
    desc: "Vàng đồng hoàng kim sang trọng"
  },
  {
    id: "emerald-jade",
    label: "Xanh Ngọc Bích",
    swatch: "#175946",
    desc: "Xanh ngọc trà đạo tinh tế"
  },
  {
    id: "terracotta-warm",
    label: "Đất Hồng Nê",
    swatch: "#B84A27",
    desc: "Sắc gốm hồng nê ấm áp hiện đại"
  },
  {
    id: "obsidian-dark",
    label: "Sơn Mài Đen",
    swatch: "#241F1B",
    desc: "Đen sơn mài tối giản cao cấp"
  }
];

export const PDP_BADGE_POS_PRESETS: ReadonlyArray<PdpBadgePosPreset> = [
  {
    id: "below-title",
    label: "Dưới tên SP",
    desc: "Hiển thị gọn ngay dưới tên sản phẩm"
  },
  {
    id: "above-title",
    label: "Trên tên SP",
    desc: "Nhãn nhỏ phía trên tiêu đề kiểu boutique"
  },
  {
    id: "inline-after-title",
    label: "Sau tên SP",
    desc: "Gắn liền ngay cuối dòng tên sản phẩm"
  },
  {
    id: "beside-price",
    label: "Cạnh giá bán",
    desc: "Đặt cùng hàng với giá sản phẩm"
  },
  {
    id: "gallery-corner",
    label: "Góc ảnh SP",
    desc: "Gắn góc trên trái khung ảnh sản phẩm"
  }
];

export const PDP_GALLERY_ANIM_PRESETS: ReadonlyArray<PdpGalleryAnimPreset> = [
  {
    id: "fade-zoom",
    label: "Mờ & Phóng nhẹ",
    desc: "Chuyển ảnh mờ mượt kết hợp thu phóng tinh tế"
  },
  {
    id: "slide-smooth",
    label: "Trượt ngang",
    desc: "Trượt theo chiều Next/Prev mượt mà"
  },
  {
    id: "silk-curtain",
    label: "Vén màn lụa",
    desc: "Hiệu ứng mở khung lụa kiểu tạp chí"
  },
  {
    id: "cinematic-kenburns",
    label: "Điện ảnh êm",
    desc: "Phóng nhẹ liên tục phong cách triển lãm"
  }
];

export const PDP_INFO_GAP_PRESETS: ReadonlyArray<PdpInfoGapPreset> = [
  {
    id: "compact",
    label: "Gọn sát",
    desc: "Khoảng cách gọn chặt giữa tên, giá và thông số"
  },
  {
    id: "balanced",
    label: "Cân đối",
    desc: "Khoảng cách hài hòa dễ theo dõi"
  },
  {
    id: "airy",
    label: "Thoáng rộng",
    desc: "Khoảng thở rộng kiểu gallery sang trọng"
  }
];

export const PDP_SPEC_DENSITY_PRESETS: ReadonlyArray<PdpSpecDensityPreset> = [
  {
    id: "tight",
    label: "Sát gọn",
    desc: "Hàng thông số mảnh gọn, xem nhanh trên 1 màn hình"
  },
  {
    id: "normal",
    label: "Vừa mắt",
    desc: "Độ thoáng tiêu chuẩn, cân đối dễ đọc"
  },
  {
    id: "relaxed",
    label: "Thoáng rộng",
    desc: "Đệm rộng rãi nổi bật từng thông số"
  }
];

export const PDP_IMG_FRAME_PRESETS: ReadonlyArray<PdpImgFramePreset> = [
  {
    id: "none",
    label: "Không viền",
    desc: "Bỏ hoàn toàn viền ảnh sản phẩm"
  },
  {
    id: "hairline",
    label: "Viền mảnh",
    desc: "Viền xám thanh mảnh 1px"
  },
  {
    id: "soft-shadow",
    label: "Nổi bóng nhẹ",
    desc: "Không viền, đổ bóng mềm sang trọng"
  },
  {
    id: "gallery-mat",
    label: "Bo triển lãm",
    desc: "Khung bo nền kem kiểu ảnh triển lãm"
  },
  {
    id: "imperial-gold",
    label: "Ánh kim kép",
    desc: "Viền kép vàng kim đồng bộ Trà Tâm Giao"
  }
];

export const OOS_STYLE_PRESETS: ReadonlyArray<OrnamentPreset<OosStyleId>> = [
  {
    id: "ceramic-seal",
    label: "1. Dấu Tròn Nghệ Nhân (6 mẫu)",
    shortLabel: "Dấu tròn",
    desc: "Con dấu tròn nghệ nhân tùy chọn 6 màu & họa tiết gốm cổ"
  },
  {
    id: "imperial-crest-seal",
    label: "2. Ấn Khung Vàng Trà Tâm Giao",
    shortLabel: "Khung vàng",
    desc: "Biểu trưng khung kép ánh kim đồng bộ khung sản phẩm"
  },
  {
    id: "boutique-glass",
    label: "3. Thanh Kính Mờ Đáy Ảnh",
    shortLabel: "Kính mờ đáy",
    desc: "Thanh kính mờ đặt mép dưới, giữ nguyên hình ấm ở giữa"
  },
  {
    id: "editorial-minimal",
    label: "4. Nhãn Tròn Tối Giản",
    shortLabel: "Tối giản",
    desc: "Nhãn pill đen thanh mảnh đặt gọn góc trên trái"
  }
];

export const OOS_SEAL_VARIANT_PRESETS: ReadonlyArray<OosSealVariantPreset> = [
  {
    id: "porcelain-lotus",
    label: "Sứ Trắng · Liên Hoa",
    shortLabel: "Sứ Trắng",
    desc: "Nền sứ trắng thanh thoát, viền đài sen ánh vàng",
    swatchBg: "#FAF7F2",
    swatchRing: "#C89D47"
  },
  {
    id: "cinnabar-artisan",
    label: "Triện Đỏ Chu Sa",
    shortLabel: "Chu Sa",
    desc: "Dấu triện đỏ chu sa cổ điển trên nền giấy dó",
    swatchBg: "#FAF4EB",
    swatchRing: "#A32219"
  },
  {
    id: "zisha-meander",
    label: "Tử Sa · Hồi Văn Vàng",
    shortLabel: "Tử Sa",
    desc: "Nâu tử sa trầm ấm khảm họa tiết hồi văn vàng kim",
    swatchBg: "#2A140A",
    swatchRing: "#F0CA70"
  },
  {
    id: "emerald-bamboo",
    label: "Ngọc Lục · Lá Trúc",
    shortLabel: "Ngọc Lục",
    desc: "Xanh trà cổ thụ viền họa tiết lá trúc ánh kim",
    swatchBg: "#162C22",
    swatchRing: "#E4C27A"
  },
  {
    id: "obsidian-sunburst",
    label: "Đen Obsidian · Hào Quang",
    shortLabel: "Obsidian",
    desc: "Đá đen obsidian sang trọng với tia hào quang vàng",
    swatchBg: "#1A1816",
    swatchRing: "#E6C078"
  },
  {
    id: "burgundy-imperial",
    label: "Đỏ Rượu · Hoa Sen",
    shortLabel: "Đỏ Rượu",
    desc: "Đỏ rượu hoàng gia viền đài sen ánh vàng quý phái",
    swatchBg: "#641117",
    swatchRing: "#FAD789"
  }
];

export const PROMO_STYLE_PRESETS: ReadonlyArray<OrnamentPreset<PromoStyleId>> = [
  {
    id: "wide-silk-ribbon",
    label: "1. Ruy-băng Chéo Bản Lớn",
    shortLabel: "Ruy-băng lớn",
    desc: "Dải lụa chéo bản rộng viền chỉ vàng kép sang trọng"
  },
  {
    id: "bookmark-pennant",
    label: "2. Cờ Đuôi Én Rủ Xuống",
    shortLabel: "Cờ đuôi én",
    desc: "Dải ruy-băng đứng cắt đuôi chữ V kiểu boutique cao cấp"
  },
  {
    id: "hanging-tassel-tag",
    label: "3. Thẻ Treo Dây Vàng",
    shortLabel: "Thẻ treo",
    desc: "Thẻ bài treo dọc bằng sợi dây & khoen tròn ánh kim độc lạ"
  },
  {
    id: "folded-wrap-ribbon",
    label: "4. Ruy-băng Cạnh Trái",
    shortLabel: "Cạnh trái",
    desc: "Dải nhãn đuôi vát chéo nổi bật đặt gọn góc trên trái"
  },
  {
    id: "wax-seal-stamp",
    label: "5. Con Dấu Sáp Tròn",
    shortLabel: "Dấu sáp",
    desc: "Huy hiệu tròn kiểu con dấu sáp hoàng gia viền vàng"
  },
  {
    id: "floating-pill-luxe",
    label: "6. Thẻ Pill Ánh Kim",
    shortLabel: "Pill ánh kim",
    desc: "Nhãn bo tròn gọn nhẹ viền vàng mảnh hiện đại"
  }
];

export const PROMO_TONE_PRESETS: ReadonlyArray<PromoTonePreset> = [
  {
    id: "imperial-mix",
    label: "Đỏ & Nâu (Theo loại)",
    swatch: "linear-gradient(135deg, #9F1B22 0%, #522914 100%)"
  },
  {
    id: "crimson-velvet",
    label: "Đỏ Rượu Hoàng Gia",
    swatch: "linear-gradient(135deg, #6B0F15 0%, #A81E25 100%)"
  },
  {
    id: "zisha-mahogany",
    label: "Nâu Tử Sa Vàng Kim",
    swatch: "linear-gradient(135deg, #2B140A 0%, #5D3118 100%)"
  },
  {
    id: "shan-emerald-gold",
    label: "Xanh Trà Cổ Thụ",
    swatch: "linear-gradient(135deg, #13291F 0%, #244C3A 100%)"
  }
];

export const STOCK_BADGE_STYLE_PRESETS: ReadonlyArray<{
  id: StockBadgeStyleId;
  label: string;
  desc: string;
}> = [
  {
    id: "pill-glass",
    label: "Pill Kính",
    desc: "Bo tròn kính mờ hiện đại (Mặc định)"
  },
  {
    id: "architectural",
    label: "Viền Cạnh",
    desc: "Thẻ góc sắc nét có vạch nhấn cạnh trái"
  },
  {
    id: "gallery-seal",
    label: "Khung Ấn",
    desc: "Khung viền mảnh chữ serif cổ điển"
  }
];

export const SIDEBAR_STYLE_PRESETS: ReadonlyArray<SidebarStylePreset> = [
  {
    id: "hotel-gallery",
    label: "1. Phòng Trà 5★ Thanh Lịch",
    shortLabel: "Phòng Trà 5★",
    desc: "Khung champagne sáng, đếm dạng viên thuốc & chỉ mảnh sang trọng",
    swatches: ["#FFFFFF", "#C9A461"]
  },
  {
    id: "imperial-frame",
    label: "2. Khung Kép Hoàng Gia",
    shortLabel: "Khung Kép",
    desc: "Nền giấy dó ấm viền chỉ vàng kép đồng bộ khung sản phẩm",
    swatches: ["#FAF7F1", "#B67A1C"]
  },
  {
    id: "dark-lacquer",
    label: "3. Sơn Mài Trầm Ánh Kim",
    shortLabel: "Sơn Mài Tối",
    desc: "Nền sơn mài nâu đen sang trọng, chữ kem ngà & nhấn vàng kim",
    swatches: ["#21140D", "#E8C476"]
  },
  {
    id: "minimal-editorial",
    label: "4. Tối Giản Gallery",
    shortLabel: "Tối Giản",
    desc: "Không đóng hộp nặng, phân tầng bằng chữ thanh & đường kẻ mảnh",
    swatches: ["#FFFFFF", "#232220"]
  },
  {
    id: "soft-cards",
    label: "5. Thẻ Bo Mềm Hiện Đại",
    shortLabel: "Thẻ Bo Mềm",
    desc: "Bo góc mềm mại, vòng chọn tròn hiện đại kiểu e-commerce cao cấp",
    swatches: ["#FAF9F6", "#3B1F11"]
  }
];

export const WIDGET_THEME_PRESETS: ReadonlyArray<WidgetThemePreset> = [
  {
    id: "hotel-champagne",
    label: "Champagne 5★",
    shortLabel: "Champagne",
    desc: "The Peninsula / Aman · Nâu trầm ánh kim",
    headerSwatch: "linear-gradient(135deg, #2A1B12 0%, #4A2F1E 48%, #6B4A2B 78%, #362216 100%)",
    trustSwatch: "linear-gradient(155deg, #FCF9F2 0%, #F5ECDA 55%, #EFE2C8 100%)",
    accentColor: "#C8A45D"
  },
  {
    id: "royal-emerald",
    label: "Ngọc Lục Bảo",
    shortLabel: "Lục Bảo",
    desc: "Raffles · Xanh cổ thụ & vàng kim",
    headerSwatch: "linear-gradient(135deg, #13261E 0%, #214033 52%, #2C5443 78%, #162C22 100%)",
    trustSwatch: "linear-gradient(155deg, #F5F9F6 0%, #EAF2EC 58%, #E1ECE4 100%)",
    accentColor: "#C79F4B"
  },
  {
    id: "zisha-velvet",
    label: "Nhung Tử Sa",
    shortLabel: "Tử Sa",
    desc: "Đất nung trầm & hổ phách ấm",
    headerSwatch: "linear-gradient(135deg, #291309 0%, #4B2513 50%, #6A371E 78%, #36190C 100%)",
    trustSwatch: "linear-gradient(155deg, #FBF6F0 0%, #F4E9DC 56%, #ECDBC8 100%)",
    accentColor: "#D4A152"
  },
  {
    id: "obsidian-gold",
    label: "Obsidian Vàng",
    shortLabel: "Obsidian",
    desc: "Bulgari · Đá đen & vàng ánh kim",
    headerSwatch: "linear-gradient(135deg, #181715 0%, #2F2B26 50%, #423C33 78%, #1C1A18 100%)",
    trustSwatch: "linear-gradient(155deg, #F9F8F5 0%, #F0EEE8 58%, #E7E4DC 100%)",
    accentColor: "#C6A15B"
  },
  {
    id: "silk-gold",
    label: "Lụa Vàng Nhạt",
    shortLabel: "Lụa Vàng",
    desc: "Four Seasons · Kem lụa tinh tế",
    headerSwatch: "linear-gradient(135deg, #F4E7CE 0%, #E4C998 52%, #EEDAB4 80%, #F3E5C8 100%)",
    trustSwatch: "linear-gradient(155deg, #FDFBF6 0%, #F8F1E3 56%, #F2E7D2 100%)",
    accentColor: "#C6A05B"
  },
  {
    id: "auto-sync",
    label: "Đồng bộ Theme",
    shortLabel: "Auto Theme",
    desc: "Tự động theo màu Theme đang chọn",
    headerSwatch: "linear-gradient(135deg, #3B1F11 0%, #1D3329 52%, #2C2A27 100%)",
    trustSwatch: "linear-gradient(155deg, #FFFFFF 0%, #ECE9E2 100%)",
    accentColor: "#F5B332"
  }
];

export const FONT_PRESET_OPTIONS: ReadonlyArray<FontPresetOption> = [
  {
    id: "default-editorial",
    label: "1. Mặc định Tinh Tế",
    pairLabel: "Lora · Be Vietnam Pro",
    desc: "Chuẩn Việt sắc nét, cân bằng giữa trà đạo & hiện đại",
    previewSans: "var(--font-sans), ui-sans-serif, sans-serif",
    previewSerif: "var(--font-serif), Georgia, serif"
  },
  {
    id: "royal-serif",
    label: "2. Hoàng Gia Cổ Điển",
    pairLabel: "Cormorant Garamond · Be Vietnam Pro",
    desc: "Tiêu đề thanh thoát cao sang như ấn phẩm 5★",
    previewSans: "var(--font-sans), ui-sans-serif, sans-serif",
    previewSerif: '"TH Cormorant Garamond", Georgia, serif'
  },
  {
    id: "heritage-classic",
    label: "3. Di Sản Nghệ Nhân",
    pairLabel: "Playfair Display · Plus Jakarta Sans",
    desc: "Tiêu đề tương phản đậm thanh, thân chữ gọn thoáng",
    previewSans: '"TH Plus Jakarta Sans", var(--font-sans), sans-serif',
    previewSerif: '"TH Playfair Display", Georgia, serif'
  },
  {
    id: "artisan-book",
    label: "4. Thư Họa Tạp Chí",
    pairLabel: "Noto Serif · Merriweather",
    desc: "Toàn bộ chữ có chân trầm ấm như sách biên khảo trà",
    previewSans: '"TH Merriweather", Georgia, serif',
    previewSerif: '"TH Noto Serif", Georgia, serif'
  },
  {
    id: "modern-gallery",
    label: "5. Gallery Tối Giản",
    pairLabel: "Plus Jakarta Sans (Toàn trang)",
    desc: "Không chân đương đại, sạch thoáng kiểu bảo tàng gốm",
    previewSans: '"TH Plus Jakarta Sans", var(--font-sans), sans-serif',
    previewSerif: '"TH Plus Jakarta Sans", var(--font-sans), sans-serif'
  }
];

export const HERO_GAP_PRESETS: ReadonlyArray<{ id: HeroGapId; label: string }> = [
  { id: "0", label: "Sát 0px" },
  { id: "12", label: "12px" },
  { id: "20", label: "20px" },
  { id: "32", label: "32px" },
  { id: "48", label: "48px" }
];

export const NAV_ALIGN_PRESETS: ReadonlyArray<{ id: NavAlignId; label: string }> = [
  { id: "auto", label: "Theo mẫu" },
  { id: "left", label: "Trái" },
  { id: "center", label: "Giữa" },
  { id: "right", label: "Phải" },
  { id: "between", label: "Trải đều" }
];

export const NAV_SPACING_PRESETS: ReadonlyArray<{ id: NavSpacingId; label: string }> = [
  { id: "tight", label: "Gọn 14px" },
  { id: "normal", label: "Vừa 24px" },
  { id: "airy", label: "Thoáng 36px" },
  { id: "wide", label: "Rộng 48px" }
];

export const CAT_BTN_STYLE_PRESETS: ReadonlyArray<OrnamentPreset<CatBtnStyleId>> = [
  {
    id: "minimal-text",
    label: "1. Chữ thanh mảnh",
    shortLabel: "Chữ mảnh",
    desc: "Không khung, chữ đậm cùng icon lưới tối giản"
  },
  {
    id: "gold-outline",
    label: "2. Khung Viền Vàng Kim",
    shortLabel: "Viền vàng",
    desc: "Viền ánh kim mảnh sắc nét, nền pha vàng nhẹ"
  },
  {
    id: "solid-accent",
    label: "3. Nút Khối Nổi Bật",
    shortLabel: "Khối nổi",
    desc: "Nền khối màu đồng trà nổi bật dễ nhìn ngay"
  },
  {
    id: "imperial-pill",
    label: "4. Thẻ Bo Viền Hoàng Gia",
    shortLabel: "Bo tròn vàng",
    desc: "Thẻ bo tròn mềm mại với dải ánh vàng nhẹ"
  },
  {
    id: "corner-seal",
    label: "5. Ngoặc Góc Nghệ Nhân",
    shortLabel: "Ngoặc góc",
    desc: "Ngoặc góc vàng mảnh 2 đầu đồng bộ khung sản phẩm"
  }
];

export const CAT_MENU_STYLE_PRESETS: ReadonlyArray<OrnamentPreset<CatMenuStyleId>> = [
  { id: "plain", label: "1. Gọn (Mặc định)", shortLabel: "1. Gọn", desc: "Hai cột, chỉ có chữ" },
  { id: "icons", label: "2. Có hình vẽ", shortLabel: "2. Có hình vẽ", desc: "Hình vẽ nhỏ cạnh tên danh mục" },
  { id: "tiles", label: "3. Ô thẻ", shortLabel: "3. Ô thẻ", desc: "Mỗi danh mục một ô bo góc, có hình vẽ" },
  { id: "lacquer", label: "4. Nâu sơn mài", shortLabel: "4. Nâu sơn mài", desc: "Nền nâu, chữ vàng, có hình vẽ" },
  { id: "photo", label: "5. Kèm ảnh", shortLabel: "5. Kèm ảnh", desc: "Hai cột chữ, bên phải kèm một ảnh" },
  { id: "children", label: "6. Ô đều", shortLabel: "6. Ô đều", desc: "Ba mục cha một hàng, mục con chia hai cột thẳng hàng" },
  { id: "children-columns", label: "7. Cột dọc", shortLabel: "7. Cột dọc", desc: "Năm mục cha một hàng, mục con xếp dọc từng dòng" },
  { id: "children-rows", label: "8. Hàng ngang", shortLabel: "8. Hàng ngang", desc: "Mục cha bên trái, mục con dàn đều bốn cột bên phải" },
  { id: "flyout", label: "9. Rê hiện mục con", shortLabel: "9. Rê hiện mục con", desc: "Hai cột mục cha, rê chuột vào mục nào thì mục con mở ra bên cạnh" }
];

export const CAT_GAP_PRESETS: ReadonlyArray<{ id: CatGapId; label: string }> = [
  { id: "tight", label: "Sát" },
  { id: "snug", label: "Gọn" },
  { id: "normal", label: "Vừa" },
  { id: "wide", label: "Rộng" }
];

export const CAT_BTN_ICON_PRESETS: ReadonlyArray<OrnamentPreset<CatBtnIconId>> = [
  {
    id: "grid-4",
    label: "1. Lưới 4 ô (Mặc định)",
    shortLabel: "Lưới 4 ô",
    desc: "Icon 4 ô vuông gọn gàng quen thuộc"
  },
  {
    id: "none",
    label: "2. Không icon (Ẩn)",
    shortLabel: "Không icon",
    desc: "Bỏ hẳn icon bên trái, chỉ giữ chữ Danh mục sản phẩm"
  },
  {
    id: "bars-3",
    label: "3. 3 gạch ngang đều",
    shortLabel: "3 gạch đều",
    desc: "Biểu tượng menu 3 đường kẻ thanh mảnh cổ điển"
  },
  {
    id: "bars-stagger",
    label: "4. 3 gạch so le",
    shortLabel: "3 gạch so le",
    desc: "3 đường kẻ độ dài lệch nhau phong cách gallery"
  },
  {
    id: "diamond-compass",
    label: "5. Hoa thị 4 cánh",
    shortLabel: "Hoa thị",
    desc: "Họa tiết sao thoi Á Đông tinh tế, nhẹ mắt"
  },
  {
    id: "seal-square",
    label: "6. Ấn triện vuông",
    shortLabel: "Ấn triện",
    desc: "Khung triện nhỏ đồng điệu dấu triện ấm tử sa Nghi Hưng"
  },
  {
    id: "tea-leaf",
    label: "7. Lá trà mảnh",
    shortLabel: "Lá trà",
    desc: "Biểu tượng lá trà thanh thoát mang dấu ấn Trà Tâm Giao"
  }
];

export const HEADER_LAYOUT_PRESETS: ReadonlyArray<OrnamentPreset<HeaderLayoutId>> = [
  {
    id: "single-row",
    label: "1 tầng gọn (Hiện tại)",
    shortLabel: "1 tầng",
    desc: "Logo, Menu, Tìm kiếm và Giỏ hàng trên cùng 1 thanh"
  },
  {
    id: "two-tier-left",
    label: "2 tầng · Logo trái trên",
    shortLabel: "2 tầng trái",
    desc: "Tầng trên: Logo trái + Tìm kiếm, Tài khoản, Giỏ; Tầng dưới: Menu"
  },
  {
    id: "two-tier-center",
    label: "2 tầng · Logo giữa Hoàng Gia",
    shortLabel: "2 tầng giữa",
    desc: "Tầng trên: Tìm kiếm trái · Logo ở giữa · Tài khoản & Giỏ phải; Menu căn giữa"
  },
  {
    id: "two-tier-editorial",
    label: "2 tầng · Tìm kiếm trung tâm",
    shortLabel: "2 tầng Trà Quán",
    desc: "Tầng trên: Logo trái + Search rộng giữa + Giỏ phải; Tầng dưới: Nút Danh mục nổi"
  }
];

export const HEADER_TOP_BG_PRESETS: ReadonlyArray<HeaderTopBgPreset> = [
  { id: "white", label: "Trắng", swatch: "#FFFFFF" },
  { id: "paper", label: "Giấy dó", swatch: "#F6F5F1" },
  {
    id: "amber-gold",
    label: "Vàng trà",
    swatch: "linear-gradient(90deg, #F0C674 0%, #F9E7C4 50%, #F0C674 100%)"
  },
  { id: "clay-sand", label: "Cát gốm", swatch: "#E6DFD1" },
  {
    id: "match-nav",
    label: "Cùng menu",
    swatch: "linear-gradient(135deg, #3B1F11 0%, #1D3329 100%)"
  },
  { id: "shan-deep", label: "Xanh đậm", swatch: "#152820" },
  { id: "zisha-deep", label: "Nâu đậm", swatch: "#2C160C" }
];

export const MEANDER_POS_PRESETS: ReadonlyArray<{ id: MeanderPosId; label: string }> = [
  { id: "full-bottom", label: "Suốt đáy" },
  { id: "full-wrap", label: "Bo kín 4 cạnh" },
  { id: "corners-4", label: "4 góc" },
  { id: "top-left", label: "1 góc Trái" },
  { id: "bottom-right", label: "1 góc Phải" }
];

export const HEADER_FRAME_BOUNDS_PRESETS: ReadonlyArray<{
  id: HeaderFrameBoundsId;
  label: string;
  desc: string;
}> = [
  { id: "full-bar", label: "Bo full Header", desc: "Chạy suốt 100% màn hình" },
  { id: "content-fit", label: "Khung nội dung", desc: "Ôm gọn khung 1170/1280px" },
  { id: "nav-tight", label: "Sát chữ Menu", desc: "Bo sát cụm chữ điều hướng" }
];

export const HERO_LAYOUT_PRESETS: ReadonlyArray<HeroLayoutPreset> = [
  {
    id: "boxed-classic",
    label: "Khung UI cũ",
    shortPx: "1170×540",
    desc: "Ngang dài, căn khớp lưới sản phẩm như :3202"
  },
  {
    id: "wide-banner",
    label: "Tràn ngang dẹt",
    shortPx: "100%×500",
    desc: "Tràn mép màn hình, dải ngang điện ảnh"
  },
  {
    id: "wide-cinematic",
    label: "Tràn ngang vừa",
    shortPx: "100%×600",
    desc: "Tràn mép, chiều cao cân đối thoáng mắt"
  },
  {
    id: "full-editorial",
    label: "Tràn lớn (cũ)",
    shortPx: "100%×760",
    desc: "Cỡ full-height lớn như ban đầu"
  }
];

export const HEADER_FRAME_PRESETS: ReadonlyArray<OrnamentPreset<HeaderFrameId>> = [
  {
    id: "none",
    label: "1. Tối giản (Không khung)",
    shortLabel: "Tối giản",
    desc: "Đường viền mảnh đơn thuần, tập trung khoảng thoáng"
  },
  {
    id: "gold-double",
    label: "2. Chỉ Vàng Kép Hoàng Gia",
    shortLabel: "Chỉ vàng kép",
    desc: "2 chỉ vàng ánh kim chạy viền Header + gạch chân quét tâm"
  },
  {
    id: "corner-dragon",
    label: "3. Long Vân Khảm Góc",
    shortLabel: "Long Vân góc",
    desc: "Hoa văn rồng mây 4 góc thanh Header + ngoặc vàng khi hover"
  },
  {
    id: "meander-frieze",
    label: "4. Viền Triện Hồi Văn Tử Sa",
    shortLabel: "Hồi văn",
    desc: "Dải hoa văn hồi văn chạy mép dưới + viền kép mục menu"
  },
  {
    id: "royal-crest",
    label: "5. Vân Khánh Như Ý (Tâm Đỉnh)",
    shortLabel: "Vân Khánh",
    desc: "Huy hiệu Vân Khánh ở tâm mép dưới + chấm kim cương vàng"
  },
  {
    id: "phoenix-lace",
    label: "6. Phượng Vũ Liên Hoa",
    shortLabel: "Phượng Vũ",
    desc: "Hoa văn cánh phượng & đài sen ở góc + chấm kim cương vàng khi rê chuột"
  },
  {
    id: "lacquer-box",
    label: "7. Khung Kép Sơn Mài",
    shortLabel: "Sơn Mài",
    desc: "Khung kép 4 cạnh gấp bậc sơn mài + viền chữ nhật khi hover menu"
  },
  {
    id: "bamboo-seal",
    label: "8. Triện Trúc Ấn Đỏ",
    shortLabel: "Triện Ấn Đỏ",
    desc: "Chỉ vàng mảnh kèm dấu ấn triện đỏ chu sa 2 đầu & dưới mục menu"
  }
];

export const CAT_HOVER_PRESETS: ReadonlyArray<OrnamentPreset<CatHoverId>> = [
  {
    id: "clean",
    label: "1. Tối giản (Hiện tại)",
    shortLabel: "Tối giản",
    desc: "Hộp trắng viền mảnh, hover đổi nền nhẹ"
  },
  {
    id: "imperial-gold",
    label: "2. Khung Kép Long Vân",
    shortLabel: "Long Vân",
    desc: "Khung kép vàng kim 4 góc Long Vân + vạch đứng ánh kim khi hover"
  },
  {
    id: "lacquer-dark",
    label: "3. Sơn Mài Trầm Khảm Vàng",
    shortLabel: "Sơn mài tối",
    desc: "Hộp sơn mài tối đồng màu Header, chữ kem sáng & viền vàng"
  },
  {
    id: "phoenix-scroll",
    label: "4. Cuộn Thư Phượng Vũ",
    shortLabel: "Phượng Vũ",
    desc: "Hoa văn Phượng Vũ + Vân Khánh đỉnh đáy, ngoặc vàng 2 bên dòng"
  },
  {
    id: "meander-seal",
    label: "5. Triện Hồi Văn & Dấu Ấn",
    shortLabel: "Triện ấn đỏ",
    desc: "Khung Hồi Văn Nghi Hưng + dấu ấn triện đỏ chu sa khi hover dòng"
  }
];

export const PAGE_BG_PRESETS: ReadonlyArray<PageBgPreset> = [
  {
    id: "pure-white",
    label: "Trắng tinh",
    swatch: "#FFFFFF",
    hexLabel: "#FFFFFF"
  },
  {
    id: "porcelain",
    label: "Trắng sứ",
    swatch: "#FAF9F6",
    hexLabel: "#FAF9F6"
  },
  {
    id: "paper-warm",
    label: "Giấy dó",
    swatch: "#F6F5F1",
    hexLabel: "#F6F5F1"
  },
  {
    id: "warm-linen",
    label: "Kem ấm",
    swatch: "#F3EFE7",
    hexLabel: "#F3EFE7"
  },
  {
    id: "theme-tint",
    label: "Theo màu",
    swatch: "linear-gradient(135deg, #FAF6F0 0%, #E8EFE9 100%)",
    hexLabel: "Auto"
  }
];

export const HEADER_HEIGHT_PRESETS: ReadonlyArray<HeaderHeightPreset> = [
  {
    id: "compact",
    label: "Mảnh",
    shortPx: "56px",
    desc: "Thanh mảnh hiện đại, ưu tiên không gian ảnh Hero"
  },
  {
    id: "balanced",
    label: "Vừa",
    shortPx: "64px",
    desc: "Cân đối, gọn gàng giữa logo và menu (Mặc định)"
  },
  {
    id: "tall",
    label: "Cao (cũ)",
    shortPx: "78px",
    desc: "Cỡ lớn ban đầu theo bản mẫu pen.dev"
  }
];

export const HEADER_WIDTH_PRESETS: ReadonlyArray<HeaderWidthPreset> = [
  {
    id: "grid",
    label: "Khớp lưới SP",
    shortPx: "1170px",
    desc: "Căn thẳng mép trái/phải với lưới sản phẩm bên dưới"
  },
  {
    id: "wide",
    label: "Thoáng vừa",
    shortPx: "1280px",
    desc: "Rộng nhẹ hơn lưới sản phẩm, cân đối màn 1440px"
  },
  {
    id: "full",
    label: "Tràn rộng (cũ)",
    shortPx: "1440px",
    desc: "Trải sát hai mép màn hình như ban đầu"
  }
];

export const UI_THEME_PRESETS: ReadonlyArray<UiThemePreset> = [
  {
    id: "paper-warm",
    label: "1. Giấy Dó Ấm",
    shortLabel: "Giấy Dó",
    desc: "Tối giản sáng, liền mạch nền giấy dó",
    swatches: ["#F6F5F1", "#232220", "#3B1F11"],
    hexSummary: "#F6F5F1 · #232220",
    recommendedHeroId: "hero-minimal-ceramic",
    isDarkHeader: false
  },
  {
    id: "zisha-deep",
    label: "2. Nâu Tử Sa Trầm",
    shortLabel: "Tử Sa",
    desc: "Ấm áp, đồng nhất sắc ấm Tử Sa & vàng kim",
    swatches: ["#3B1F11", "#FAF3E6", "#F5B332"],
    hexSummary: "#3B1F11 · #F5B332",
    recommendedHeroId: "hero-dark-pavilion",
    isDarkHeader: true
  },
  {
    id: "shan-forest",
    label: "3. Xanh Trà Cổ Thụ",
    shortLabel: "Xanh Trà",
    desc: "Shan Tuyết cổ thụ hoàng gia, nổi logo vàng",
    swatches: ["#1D3329", "#F4EAD5", "#D9A441"],
    hexSummary: "#1D3329 · #D9A441",
    recommendedHeroId: "hero-shan-mist",
    isDarkHeader: true
  },
  {
    id: "ash-charcoal",
    label: "4. Men Tro Gốm Đậm",
    shortLabel: "Men Tro",
    desc: "Gallery hiện đại trung tính, tôn màu đất nung",
    swatches: ["#2C2A27", "#FAF6EE", "#C8943E"],
    hexSummary: "#2C2A27 · #C8943E",
    recommendedHeroId: "hero-celadon-walnut",
    isDarkHeader: true
  },
  {
    id: "clay-sand",
    label: "5. Cát Gốm Ấm",
    shortLabel: "Cát Gốm",
    desc: "Sáng có chiều sâu, tách nhẹ thanh menu",
    swatches: ["#E6DFD1", "#2C221A", "#4A2B18"],
    hexSummary: "#E6DFD1 · #4A2B18",
    recommendedHeroId: "hero-zisha-sunlight",
    isDarkHeader: false
  },
  {
    id: "smoked-oak",
    label: "6. Gỗ Trầm Nâu Xám",
    shortLabel: "Gỗ Trầm",
    desc: "Êm mắt, gợi sắc bàn trà gỗ cổ điển",
    swatches: ["#4A3B31", "#FAF3E6", "#E2A94B"],
    hexSummary: "#4A3B31 · #E2A94B",
    recommendedHeroId: "hero-artisan-garden",
    isDarkHeader: true
  }
];

export const HERO_BG_PRESETS: ReadonlyArray<HeroBgPreset> = [
  {
    id: "hero-minimal-ceramic",
    label: "1. Gốm Tối Giản",
    shortLabel: "Gốm tối giản",
    desc: "Cặp chén men tro tĩnh lặng trên nền đá sáng",
    src: "/images/minimal-hero-ceramic.png",
    objectPosition: "50% 50%",
    overlayCss:
      "linear-gradient(180deg, rgba(30,29,27,0.08) 0%, rgba(30,29,27,0) 24%, rgba(30,29,27,0.08) 58%, rgba(30,29,27,0.52) 100%)",
    pairedThemes: ["paper-warm", "ash-charcoal"]
  },
  {
    id: "hero-artisan-garden",
    label: "2. Nghệ Nhân Rót Trà",
    shortLabel: "Rót trà vườn",
    desc: "Ấm đất nung rót trà bốc khói bên cửa vườn xanh",
    src: "/images/hero-artisan-garden.png",
    objectPosition: "52% 45%",
    overlayCss:
      "linear-gradient(180deg, rgba(24,20,16,0.12) 0%, rgba(24,20,16,0) 26%, rgba(24,20,16,0.16) 58%, rgba(20,16,12,0.62) 100%)",
    pairedThemes: ["smoked-oak", "shan-forest", "zisha-deep"]
  },
  {
    id: "hero-zisha-sunlight",
    label: "3. Ấm Chu Nê Nắng Mai",
    shortLabel: "Chu Nê nắng",
    desc: "Ấm Tử Sa đất đỏ trên khay đá kem & gỗ nắng",
    src: "/images/article-side-chune.png",
    objectPosition: "50% 48%",
    overlayCss:
      "linear-gradient(180deg, rgba(36,24,16,0.10) 0%, rgba(36,24,16,0) 24%, rgba(36,24,16,0.18) 58%, rgba(28,18,11,0.64) 100%)",
    pairedThemes: ["clay-sand", "zisha-deep"]
  },
  {
    id: "hero-celadon-walnut",
    label: "4. Ấm Men Ngọc Óc Chó",
    shortLabel: "Men ngọc",
    desc: "Men ngọc rạn cổ trên khay gỗ óc chó & đá mộc",
    src: "/images/hero-celadon-walnut.png",
    objectPosition: "54% 48%",
    overlayCss:
      "linear-gradient(180deg, rgba(24,26,24,0.08) 0%, rgba(24,26,24,0) 24%, rgba(24,26,24,0.16) 56%, rgba(18,22,20,0.62) 100%)",
    pairedThemes: ["ash-charcoal", "shan-forest", "paper-warm"]
  },
  {
    id: "hero-gaiwan-ash",
    label: "5. Chén Khải Men Tro",
    shortLabel: "Chén khải",
    desc: "Chén khải men tro hỏa biến trên bàn gỗ ấm",
    src: "/images/hero-gaiwan-ash.png",
    objectPosition: "50% 46%",
    overlayCss:
      "linear-gradient(180deg, rgba(32,24,18,0.08) 0%, rgba(32,24,18,0) 24%, rgba(32,24,18,0.16) 56%, rgba(24,17,12,0.62) 100%)",
    pairedThemes: ["smoked-oak", "clay-sand"]
  },
  {
    id: "hero-gongfu-classic",
    label: "6. Bàn Trà Công Phu",
    shortLabel: "Bàn trà cổ",
    desc: "Rót ấm Tử Sa trên khay trà nan gỗ cổ điển",
    src: "/images/article-featured-gongfu.jpg",
    objectPosition: "50% 45%",
    overlayCss:
      "linear-gradient(180deg, rgba(28,16,10,0.14) 0%, rgba(28,16,10,0.04) 26%, rgba(28,16,10,0.22) 56%, rgba(20,11,6,0.70) 100%)",
    pairedThemes: ["zisha-deep", "smoked-oak"]
  },
  {
    id: "hero-dark-pavilion",
    label: "7. Trà Thất Đèn Trầm",
    shortLabel: "Trà thất tối",
    desc: "Ấm Tử Sa bốc khói dưới ánh đèn lồng trầm ấm",
    src: "/images/hero-dark-pavilion.jpg",
    objectPosition: "55% 48%",
    overlayCss:
      "linear-gradient(180deg, rgba(16,12,10,0.16) 0%, rgba(16,12,10,0) 24%, rgba(16,12,10,0.12) 58%, rgba(12,9,7,0.56) 100%)",
    pairedThemes: ["zisha-deep", "ash-charcoal", "smoked-oak"]
  },
  {
    id: "hero-shan-mist",
    label: "8. Hiên Trà Rừng Trúc",
    shortLabel: "Rừng trúc",
    desc: "Hiên gỗ nhìn ra đồi chè & rừng trúc sương mai",
    src: "/images/hero-shan-mist.jpg",
    objectPosition: "54% 48%",
    overlayCss:
      "linear-gradient(180deg, rgba(16,28,22,0.14) 0%, rgba(16,28,22,0) 24%, rgba(16,28,22,0.14) 58%, rgba(12,22,17,0.60) 100%)",
    pairedThemes: ["shan-forest", "paper-warm"]
  },
  ...TEAPOT_HERO_PRESETS,
  ...STOCK_TEA_HERO_PRESETS
];

const THEME_STORAGE_KEY = "trahien_ui_theme_preset";
const SCOPE_STORAGE_KEY = "trahien_ui_theme_scope";
const HDR_HEIGHT_STORAGE_KEY = "trahien_hdr_height_preset";
const HDR_WIDTH_STORAGE_KEY = "trahien_hdr_width_preset";
const PAGE_BG_STORAGE_KEY = "trahien_page_bg_preset";
const HDR_FRAME_STORAGE_KEY = "trahien_hdr_frame_preset";
const CAT_HOVER_STORAGE_KEY = "trahien_cat_hover_preset";
const HERO_LAYOUT_STORAGE_KEY = "trahien_hero_layout_preset";
const HERO_CAPTION_STORAGE_KEY = "trahien_hero_caption_mode";
const HDR_TOP_BG_STORAGE_KEY = "trahien_hdr_top_bg_preset";
const MEANDER_POS_STORAGE_KEY = "trahien_meander_pos_preset";
const HERO_GAP_STORAGE_KEY = "trahien_hero_gap_preset";
const NAV_ALIGN_STORAGE_KEY = "trahien_nav_align_preset";
const NAV_SPACING_STORAGE_KEY = "trahien_nav_spacing_preset";
const CAT_BTN_STYLE_STORAGE_KEY = "trahien_cat_btn_style_preset";
const WIDGET_THEME_STORAGE_KEY = "trahien_widget_theme_preset";
const FONT_PRESET_STORAGE_KEY = "trahien_font_preset";
const OOS_STYLE_STORAGE_KEY = "trahien_oos_style_preset";
const OOS_SEAL_VARIANT_STORAGE_KEY = "trahien_oos_seal_variant_preset";
const STOCK_BADGE_STYLE_STORAGE_KEY = "trahien_stock_badge_style_preset";
const SIDEBAR_STYLE_STORAGE_KEY = "trahien_sidebar_style_preset";
const PROMO_RIBBON_STORAGE_KEY = "trahien_promo_ribbon_mode";
const PROMO_STYLE_STORAGE_KEY = "trahien_promo_style_preset";
const PROMO_TONE_STORAGE_KEY = "trahien_promo_tone_preset";
const CARD_SWAP_IMG_STORAGE_KEY = "trahien_card_swap_img_mode";
const CARD_SHINE_STORAGE_KEY = "trahien_card_shine_mode";
const PDP_BUY_TONE_STORAGE_KEY = "trahien_pdp_buy_tone";
const PDP_GALLERY_ANIM_STORAGE_KEY = "trahien_pdp_gallery_anim";
const PDP_INFO_GAP_STORAGE_KEY = "trahien_pdp_info_gap";
const PDP_SPEC_DENSITY_STORAGE_KEY = "trahien_pdp_spec_density";
const PDP_IMG_FRAME_STORAGE_KEY = "trahien_pdp_img_frame";

const VALID_THEME_IDS = new Set<string>(UI_THEME_PRESETS.map((item) => item.id));
const VALID_HDR_HEIGHT_IDS = new Set<string>(HEADER_HEIGHT_PRESETS.map((item) => item.id));
const VALID_HDR_WIDTH_IDS = new Set<string>(HEADER_WIDTH_PRESETS.map((item) => item.id));
const VALID_PAGE_BG_IDS = new Set<string>(PAGE_BG_PRESETS.map((item) => item.id));
const VALID_HDR_FRAME_IDS = new Set<string>(HEADER_FRAME_PRESETS.map((item) => item.id));
const VALID_CAT_HOVER_IDS = new Set<string>(CAT_HOVER_PRESETS.map((item) => item.id));
const VALID_HERO_LAYOUT_IDS = new Set<string>(HERO_LAYOUT_PRESETS.map((item) => item.id));
const VALID_HDR_TOP_BG_IDS = new Set<string>(HEADER_TOP_BG_PRESETS.map((item) => item.id));
const VALID_MEANDER_POS_IDS = new Set<string>(MEANDER_POS_PRESETS.map((item) => item.id));
const VALID_HERO_GAP_IDS = new Set<string>(HERO_GAP_PRESETS.map((item) => item.id));
const VALID_NAV_ALIGN_IDS = new Set<string>(NAV_ALIGN_PRESETS.map((item) => item.id));
const VALID_NAV_SPACING_IDS = new Set<string>(NAV_SPACING_PRESETS.map((item) => item.id));
const VALID_CAT_BTN_STYLE_IDS = new Set<string>(CAT_BTN_STYLE_PRESETS.map((item) => item.id));
const VALID_WIDGET_THEME_IDS = new Set<string>(WIDGET_THEME_PRESETS.map((item) => item.id));
const VALID_FONT_PRESET_IDS = new Set<string>(FONT_PRESET_OPTIONS.map((item) => item.id));
const VALID_OOS_STYLE_IDS = new Set<string>(OOS_STYLE_PRESETS.map((item) => item.id));
const VALID_OOS_SEAL_VARIANT_IDS = new Set<string>(
  OOS_SEAL_VARIANT_PRESETS.map((item) => item.id)
);
const VALID_PROMO_STYLE_IDS = new Set<string>(PROMO_STYLE_PRESETS.map((item) => item.id));
const VALID_PROMO_TONE_IDS = new Set<string>(PROMO_TONE_PRESETS.map((item) => item.id));
const VALID_STOCK_BADGE_STYLE_IDS = new Set<string>(
  STOCK_BADGE_STYLE_PRESETS.map((item) => item.id)
);
const VALID_SIDEBAR_STYLE_IDS = new Set<string>(SIDEBAR_STYLE_PRESETS.map((item) => item.id));
const VALID_PDP_BUY_TONE_IDS = new Set<string>(PDP_BUY_TONE_PRESETS.map((item) => item.id));
const VALID_PDP_GALLERY_ANIM_IDS = new Set<string>(
  PDP_GALLERY_ANIM_PRESETS.map((item) => item.id)
);
const VALID_PDP_INFO_GAP_IDS = new Set<string>(PDP_INFO_GAP_PRESETS.map((item) => item.id));
const VALID_PDP_SPEC_DENSITY_IDS = new Set<string>(
  PDP_SPEC_DENSITY_PRESETS.map((item) => item.id)
);
const VALID_PDP_IMG_FRAME_IDS = new Set<string>(PDP_IMG_FRAME_PRESETS.map((item) => item.id));

let memoryTheme: UiThemeId = DEFAULT_UI_THEME;
let memoryScope: UiThemeScope = DEFAULT_UI_THEME_SCOPE;
let memoryHdrHeight: HeaderHeightId = DEFAULT_HEADER_HEIGHT;
let memoryHdrWidth: HeaderWidthId = DEFAULT_HEADER_WIDTH;
let memoryPageBg: PageBgId = DEFAULT_PAGE_BG;
let memoryHdrFrame: HeaderFrameId = DEFAULT_HEADER_FRAME;
let memoryCatHover: CatHoverId = DEFAULT_CAT_HOVER;
let memoryHeroLayout: HeroLayoutId = DEFAULT_HERO_LAYOUT;
let memoryHeroCaption: HeroCaptionMode = DEFAULT_HERO_CAPTION;
let memoryHdrTopBg: HeaderTopBgId = DEFAULT_HEADER_TOP_BG;
let memoryMeanderPos: MeanderPosId = DEFAULT_MEANDER_POS;
let memoryHeroGap: HeroGapId = DEFAULT_HERO_GAP;
let memoryNavAlign: NavAlignId = DEFAULT_NAV_ALIGN;
let memoryNavSpacing: NavSpacingId = DEFAULT_NAV_SPACING;
let memoryCatBtnStyle: CatBtnStyleId = DEFAULT_CAT_BTN_STYLE;
let memoryWidgetTheme: WidgetThemeId = DEFAULT_WIDGET_THEME;
let memoryFontPreset: FontPresetId = DEFAULT_FONT_PRESET;
let memoryOosStyle: OosStyleId = DEFAULT_OOS_STYLE;
let memoryOosSealVariant: OosSealVariantId = DEFAULT_OOS_SEAL_VARIANT;
let memoryStockBadgeStyle: StockBadgeStyleId = DEFAULT_STOCK_BADGE_STYLE;
let memorySidebarStyle: SidebarStyleId = DEFAULT_SIDEBAR_STYLE;
let memoryPromoRibbon: PromoRibbonMode = DEFAULT_PROMO_RIBBON;
let memoryPromoStyle: PromoStyleId = DEFAULT_PROMO_STYLE;
let memoryPromoTone: PromoToneId = DEFAULT_PROMO_TONE;
let memoryCardSwapImg: CardSwapImgMode = DEFAULT_CARD_SWAP_IMG;
let memoryCardShine: CardShineMode = DEFAULT_CARD_SHINE;
let memoryPdpBuyTone: PdpBuyToneId = DEFAULT_PDP_BUY_TONE;
let memoryPdpGalleryAnim: PdpGalleryAnimId = DEFAULT_PDP_GALLERY_ANIM;
let memoryPdpInfoGap: PdpInfoGapId = DEFAULT_PDP_INFO_GAP;
let memoryPdpSpecDensity: PdpSpecDensityId = DEFAULT_PDP_SPEC_DENSITY;
let memoryPdpImgFrame: PdpImgFrameId = DEFAULT_PDP_IMG_FRAME;

const themeListeners = new Set<() => void>();
const scopeListeners = new Set<() => void>();
const hdrHeightListeners = new Set<() => void>();
const hdrWidthListeners = new Set<() => void>();
const pageBgListeners = new Set<() => void>();
const hdrFrameListeners = new Set<() => void>();
const catHoverListeners = new Set<() => void>();
const heroLayoutListeners = new Set<() => void>();
const heroCaptionListeners = new Set<() => void>();
const hdrTopBgListeners = new Set<() => void>();
const meanderPosListeners = new Set<() => void>();
const heroGapListeners = new Set<() => void>();
const navAlignListeners = new Set<() => void>();
const navSpacingListeners = new Set<() => void>();
const catBtnStyleListeners = new Set<() => void>();
const widgetThemeListeners = new Set<() => void>();
const fontPresetListeners = new Set<() => void>();
const oosStyleListeners = new Set<() => void>();
const oosSealVariantListeners = new Set<() => void>();
const stockBadgeStyleListeners = new Set<() => void>();
const sidebarStyleListeners = new Set<() => void>();
const promoRibbonListeners = new Set<() => void>();
const promoStyleListeners = new Set<() => void>();
const promoToneListeners = new Set<() => void>();
const cardSwapImgListeners = new Set<() => void>();
const cardShineListeners = new Set<() => void>();
const pdpBuyToneListeners = new Set<() => void>();
const pdpGalleryAnimListeners = new Set<() => void>();
const pdpInfoGapListeners = new Set<() => void>();
const pdpSpecDensityListeners = new Set<() => void>();
const pdpImgFrameListeners = new Set<() => void>();

function isUiThemeId(value: string | null): value is UiThemeId {
  return value !== null && VALID_THEME_IDS.has(value);
}

function isUiThemeScope(value: string | null): value is UiThemeScope {
  return value === "full" || value === "header-only";
}

function isHeaderHeightId(value: string | null): value is HeaderHeightId {
  return value !== null && VALID_HDR_HEIGHT_IDS.has(value);
}

function isHeaderWidthId(value: string | null): value is HeaderWidthId {
  return value !== null && VALID_HDR_WIDTH_IDS.has(value);
}

function isPageBgId(value: string | null): value is PageBgId {
  return value !== null && VALID_PAGE_BG_IDS.has(value);
}

function isHeaderFrameId(value: string | null): value is HeaderFrameId {
  return value !== null && VALID_HDR_FRAME_IDS.has(value);
}

function isCatHoverId(value: string | null): value is CatHoverId {
  return value !== null && VALID_CAT_HOVER_IDS.has(value);
}

function isHeroLayoutId(value: string | null): value is HeroLayoutId {
  return value !== null && VALID_HERO_LAYOUT_IDS.has(value);
}

function isHeroCaptionMode(value: string | null): value is HeroCaptionMode {
  return value === "show" || value === "hide";
}

function isHeaderTopBgId(value: string | null): value is HeaderTopBgId {
  return value !== null && VALID_HDR_TOP_BG_IDS.has(value);
}

function isMeanderPosId(value: string | null): value is MeanderPosId {
  return value !== null && VALID_MEANDER_POS_IDS.has(value);
}

function isHeroGapId(value: string | null): value is HeroGapId {
  return value !== null && VALID_HERO_GAP_IDS.has(value);
}

function isNavAlignId(value: string | null): value is NavAlignId {
  return value !== null && VALID_NAV_ALIGN_IDS.has(value);
}

function isNavSpacingId(value: string | null): value is NavSpacingId {
  return value !== null && VALID_NAV_SPACING_IDS.has(value);
}

function isCatBtnStyleId(value: string | null): value is CatBtnStyleId {
  return value !== null && VALID_CAT_BTN_STYLE_IDS.has(value);
}

function isWidgetThemeId(value: string | null): value is WidgetThemeId {
  return value !== null && VALID_WIDGET_THEME_IDS.has(value);
}

function isFontPresetId(value: string | null): value is FontPresetId {
  return value !== null && VALID_FONT_PRESET_IDS.has(value);
}

function isOosStyleId(value: string | null): value is OosStyleId {
  return value !== null && VALID_OOS_STYLE_IDS.has(value);
}

function isOosSealVariantId(value: string | null): value is OosSealVariantId {
  return value !== null && VALID_OOS_SEAL_VARIANT_IDS.has(value);
}

function isPromoStyleId(value: string | null): value is PromoStyleId {
  return value !== null && VALID_PROMO_STYLE_IDS.has(value);
}

function isPromoToneId(value: string | null): value is PromoToneId {
  return value !== null && VALID_PROMO_TONE_IDS.has(value);
}

function isStockBadgeStyleId(value: string | null): value is StockBadgeStyleId {
  return value !== null && VALID_STOCK_BADGE_STYLE_IDS.has(value);
}

function isSidebarStyleId(value: string | null): value is SidebarStyleId {
  return value !== null && VALID_SIDEBAR_STYLE_IDS.has(value);
}

function isPromoRibbonMode(value: string | null): value is PromoRibbonMode {
  return value === "on" || value === "off";
}

function isCardSwapImgMode(value: string | null): value is CardSwapImgMode {
  return value === "on" || value === "off";
}

function isCardShineMode(value: string | null): value is CardShineMode {
  return value === "on" || value === "off";
}

function isPdpBuyToneId(value: string | null): value is PdpBuyToneId {
  return value !== null && VALID_PDP_BUY_TONE_IDS.has(value);
}

function isPdpGalleryAnimId(value: string | null): value is PdpGalleryAnimId {
  return value !== null && VALID_PDP_GALLERY_ANIM_IDS.has(value);
}

function isPdpInfoGapId(value: string | null): value is PdpInfoGapId {
  return value !== null && VALID_PDP_INFO_GAP_IDS.has(value);
}

function isPdpSpecDensityId(value: string | null): value is PdpSpecDensityId {
  return value !== null && VALID_PDP_SPEC_DENSITY_IDS.has(value);
}

function isPdpImgFrameId(value: string | null): value is PdpImgFrameId {
  return value !== null && VALID_PDP_IMG_FRAME_IDS.has(value);
}

export function getPdpInfoGapPreset(id: PdpInfoGapId): PdpInfoGapPreset {
  return PDP_INFO_GAP_PRESETS.find((item) => item.id === id) ?? PDP_INFO_GAP_PRESETS[1];
}

export function getPdpSpecDensityPreset(id: PdpSpecDensityId): PdpSpecDensityPreset {
  return PDP_SPEC_DENSITY_PRESETS.find((item) => item.id === id) ?? PDP_SPEC_DENSITY_PRESETS[1];
}

export function getPdpImgFramePreset(id: PdpImgFrameId): PdpImgFramePreset {
  return PDP_IMG_FRAME_PRESETS.find((item) => item.id === id) ?? PDP_IMG_FRAME_PRESETS[0];
}

export function getPdpBuyTonePreset(id: PdpBuyToneId): PdpBuyTonePreset {
  return PDP_BUY_TONE_PRESETS.find((item) => item.id === id) ?? PDP_BUY_TONE_PRESETS[0];
}

export function getPdpBadgePosPreset(id: PdpBadgePosId): PdpBadgePosPreset {
  return PDP_BADGE_POS_PRESETS.find((item) => item.id === id) ?? PDP_BADGE_POS_PRESETS[0];
}

export function getPdpGalleryAnimPreset(id: PdpGalleryAnimId): PdpGalleryAnimPreset {
  return PDP_GALLERY_ANIM_PRESETS.find((item) => item.id === id) ?? PDP_GALLERY_ANIM_PRESETS[0];
}

export function getOosStylePreset(id: OosStyleId): OrnamentPreset<OosStyleId> {
  return OOS_STYLE_PRESETS.find((item) => item.id === id) ?? OOS_STYLE_PRESETS[0];
}

export function getOosSealVariantPreset(id: OosSealVariantId): OosSealVariantPreset {
  return OOS_SEAL_VARIANT_PRESETS.find((item) => item.id === id) ?? OOS_SEAL_VARIANT_PRESETS[0];
}

export function getPromoStylePreset(id: PromoStyleId): OrnamentPreset<PromoStyleId> {
  return PROMO_STYLE_PRESETS.find((item) => item.id === id) ?? PROMO_STYLE_PRESETS[0];
}

export function getPromoTonePreset(id: PromoToneId): PromoTonePreset {
  return PROMO_TONE_PRESETS.find((item) => item.id === id) ?? PROMO_TONE_PRESETS[0];
}

export function getStockBadgeStylePreset(id: StockBadgeStyleId): {
  id: StockBadgeStyleId;
  label: string;
  desc: string;
} {
  return (
    STOCK_BADGE_STYLE_PRESETS.find((item) => item.id === id) ??
    STOCK_BADGE_STYLE_PRESETS[0]
  );
}

export function getSidebarStylePreset(id: SidebarStyleId): SidebarStylePreset {
  return SIDEBAR_STYLE_PRESETS.find((item) => item.id === id) ?? SIDEBAR_STYLE_PRESETS[0];
}

export function getWidgetThemePreset(id: WidgetThemeId): WidgetThemePreset {
  return WIDGET_THEME_PRESETS.find((item) => item.id === id) ?? WIDGET_THEME_PRESETS[0];
}

export function getFontPresetOption(id: FontPresetId): FontPresetOption {
  return FONT_PRESET_OPTIONS.find((item) => item.id === id) ?? FONT_PRESET_OPTIONS[0];
}

export function getHeaderLayoutPreset(id: HeaderLayoutId): OrnamentPreset<HeaderLayoutId> {
  return HEADER_LAYOUT_PRESETS.find((item) => item.id === id) ?? HEADER_LAYOUT_PRESETS[0];
}

export function getHeroLayoutPreset(id: HeroLayoutId): HeroLayoutPreset {
  return HERO_LAYOUT_PRESETS.find((item) => item.id === id) ?? HERO_LAYOUT_PRESETS[0];
}

export function getPageBgPreset(id: PageBgId): PageBgPreset {
  return PAGE_BG_PRESETS.find((item) => item.id === id) ?? PAGE_BG_PRESETS[0];
}

export function getHeaderFramePreset(id: HeaderFrameId): OrnamentPreset<HeaderFrameId> {
  return HEADER_FRAME_PRESETS.find((item) => item.id === id) ?? HEADER_FRAME_PRESETS[1];
}

export function getCatHoverPreset(id: CatHoverId): OrnamentPreset<CatHoverId> {
  return CAT_HOVER_PRESETS.find((item) => item.id === id) ?? CAT_HOVER_PRESETS[1];
}

export function getCatMenuStylePreset(id: CatMenuStyleId): OrnamentPreset<CatMenuStyleId> {
  return CAT_MENU_STYLE_PRESETS.find((item) => item.id === id) ?? CAT_MENU_STYLE_PRESETS[0];
}

export function getCatBtnIconPreset(id: CatBtnIconId): OrnamentPreset<CatBtnIconId> {
  return CAT_BTN_ICON_PRESETS.find((item) => item.id === id) ?? CAT_BTN_ICON_PRESETS[0];
}

export function getUiThemePreset(id: UiThemeId): UiThemePreset {
  return UI_THEME_PRESETS.find((item) => item.id === id) ?? UI_THEME_PRESETS[0];
}

export function getHeroBgPreset(id: HeroBgId): HeroBgPreset {
  return HERO_BG_PRESETS.find((item) => item.id === id) ?? HERO_BG_PRESETS[0];
}

export function getHeaderHeightPreset(id: HeaderHeightId): HeaderHeightPreset {
  return HEADER_HEIGHT_PRESETS.find((item) => item.id === id) ?? HEADER_HEIGHT_PRESETS[1];
}

export function getHeaderWidthPreset(id: HeaderWidthId): HeaderWidthPreset {
  return HEADER_WIDTH_PRESETS.find((item) => item.id === id) ?? HEADER_WIDTH_PRESETS[1];
}

export function readUiThemeSnapshot(): UiThemeId {
  if (typeof window === "undefined") return DEFAULT_UI_THEME;
  try {
    const saved = window.sessionStorage.getItem(THEME_STORAGE_KEY);
    if (isUiThemeId(saved)) {
      memoryTheme = saved;
      return saved;
    }
  } catch {
    // Ignore storage errors
  }
  return memoryTheme;
}

export function getServerUiThemeSnapshot(): UiThemeId {
  return DEFAULT_UI_THEME;
}

export function subscribeUiTheme(onStoreChange: () => void): () => void {
  themeListeners.add(onStoreChange);
  return () => {
    themeListeners.delete(onStoreChange);
  };
}

export function writeUiTheme(next: UiThemeId): void {
  memoryTheme = next;
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // Ignore storage errors
    }
    document.documentElement.dataset.uiTheme = next;
  }
  for (const listener of themeListeners) {
    listener();
  }
}

export function readUiThemeScopeSnapshot(): UiThemeScope {
  if (typeof window === "undefined") return DEFAULT_UI_THEME_SCOPE;
  try {
    const saved = window.sessionStorage.getItem(SCOPE_STORAGE_KEY);
    if (isUiThemeScope(saved)) {
      memoryScope = saved;
      return saved;
    }
  } catch {
    // Ignore storage errors
  }
  return memoryScope;
}

export function getServerUiThemeScopeSnapshot(): UiThemeScope {
  return DEFAULT_UI_THEME_SCOPE;
}

export function subscribeUiThemeScope(onStoreChange: () => void): () => void {
  scopeListeners.add(onStoreChange);
  return () => {
    scopeListeners.delete(onStoreChange);
  };
}

export function writeUiThemeScope(next: UiThemeScope): void {
  memoryScope = next;
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.setItem(SCOPE_STORAGE_KEY, next);
    } catch {
      // Ignore storage errors
    }
    document.documentElement.dataset.uiThemeScope = next;
  }
  for (const listener of scopeListeners) {
    listener();
  }
}

export function readHeaderHeightSnapshot(): HeaderHeightId {
  if (typeof window === "undefined") return DEFAULT_HEADER_HEIGHT;
  try {
    const saved = window.sessionStorage.getItem(HDR_HEIGHT_STORAGE_KEY);
    if (isHeaderHeightId(saved)) {
      memoryHdrHeight = saved;
      return saved;
    }
  } catch {
    // Ignore storage errors
  }
  return memoryHdrHeight;
}

export function getServerHeaderHeightSnapshot(): HeaderHeightId {
  return DEFAULT_HEADER_HEIGHT;
}

export function subscribeHeaderHeight(onStoreChange: () => void): () => void {
  hdrHeightListeners.add(onStoreChange);
  return () => {
    hdrHeightListeners.delete(onStoreChange);
  };
}

export function writeHeaderHeight(next: HeaderHeightId): void {
  memoryHdrHeight = next;
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.setItem(HDR_HEIGHT_STORAGE_KEY, next);
    } catch {
      // Ignore storage errors
    }
    document.documentElement.dataset.hdrHeight = next;
  }
  for (const listener of hdrHeightListeners) {
    listener();
  }
}

export function readHeaderWidthSnapshot(): HeaderWidthId {
  if (typeof window === "undefined") return DEFAULT_HEADER_WIDTH;
  try {
    const saved = window.sessionStorage.getItem(HDR_WIDTH_STORAGE_KEY);
    if (isHeaderWidthId(saved)) {
      memoryHdrWidth = saved;
      return saved;
    }
  } catch {
    // Ignore storage errors
  }
  return memoryHdrWidth;
}

export function getServerHeaderWidthSnapshot(): HeaderWidthId {
  return DEFAULT_HEADER_WIDTH;
}

export function subscribeHeaderWidth(onStoreChange: () => void): () => void {
  hdrWidthListeners.add(onStoreChange);
  return () => {
    hdrWidthListeners.delete(onStoreChange);
  };
}

export function writeHeaderWidth(next: HeaderWidthId): void {
  memoryHdrWidth = next;
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.setItem(HDR_WIDTH_STORAGE_KEY, next);
    } catch {
      // Ignore storage errors
    }
    document.documentElement.dataset.hdrWidth = next;
  }
  for (const listener of hdrWidthListeners) {
    listener();
  }
}

export function readPageBgSnapshot(): PageBgId {
  if (typeof window === "undefined") return DEFAULT_PAGE_BG;
  try {
    const saved = window.sessionStorage.getItem(PAGE_BG_STORAGE_KEY);
    if (isPageBgId(saved)) {
      memoryPageBg = saved;
      return saved;
    }
  } catch {
    // Ignore storage errors
  }
  return memoryPageBg;
}

export function getServerPageBgSnapshot(): PageBgId {
  return DEFAULT_PAGE_BG;
}

export function subscribePageBg(onStoreChange: () => void): () => void {
  pageBgListeners.add(onStoreChange);
  return () => {
    pageBgListeners.delete(onStoreChange);
  };
}

export function writePageBg(next: PageBgId): void {
  memoryPageBg = next;
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.setItem(PAGE_BG_STORAGE_KEY, next);
    } catch {
      // Ignore storage errors
    }
    document.documentElement.dataset.pageBg = next;
  }
  for (const listener of pageBgListeners) {
    listener();
  }
}

export function readHeaderFrameSnapshot(): HeaderFrameId {
  if (typeof window === "undefined") return DEFAULT_HEADER_FRAME;
  try {
    const saved = window.sessionStorage.getItem(HDR_FRAME_STORAGE_KEY);
    if (isHeaderFrameId(saved)) {
      memoryHdrFrame = saved;
      return saved;
    }
  } catch {
    // Ignore storage errors
  }
  return memoryHdrFrame;
}

export function getServerHeaderFrameSnapshot(): HeaderFrameId {
  return DEFAULT_HEADER_FRAME;
}

export function subscribeHeaderFrame(onStoreChange: () => void): () => void {
  hdrFrameListeners.add(onStoreChange);
  return () => {
    hdrFrameListeners.delete(onStoreChange);
  };
}

export function writeHeaderFrame(next: HeaderFrameId): void {
  memoryHdrFrame = next;
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.setItem(HDR_FRAME_STORAGE_KEY, next);
    } catch {
      // Ignore storage errors
    }
    document.documentElement.dataset.hdrFrame = next;
  }
  for (const listener of hdrFrameListeners) {
    listener();
  }
}

export function readCatHoverSnapshot(): CatHoverId {
  if (typeof window === "undefined") return DEFAULT_CAT_HOVER;
  try {
    const saved = window.sessionStorage.getItem(CAT_HOVER_STORAGE_KEY);
    if (isCatHoverId(saved)) {
      memoryCatHover = saved;
      return saved;
    }
  } catch {
    // Ignore storage errors
  }
  return memoryCatHover;
}

export function getServerCatHoverSnapshot(): CatHoverId {
  return DEFAULT_CAT_HOVER;
}

export function subscribeCatHover(onStoreChange: () => void): () => void {
  catHoverListeners.add(onStoreChange);
  return () => {
    catHoverListeners.delete(onStoreChange);
  };
}

export function writeCatHover(next: CatHoverId): void {
  memoryCatHover = next;
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.setItem(CAT_HOVER_STORAGE_KEY, next);
    } catch {
      // Ignore storage errors
    }
    document.documentElement.dataset.catHover = next;
  }
  for (const listener of catHoverListeners) {
    listener();
  }
}

export function readHeroLayoutSnapshot(): HeroLayoutId {
  if (typeof window === "undefined") return DEFAULT_HERO_LAYOUT;
  try {
    const saved = window.sessionStorage.getItem(HERO_LAYOUT_STORAGE_KEY);
    if (isHeroLayoutId(saved)) {
      memoryHeroLayout = saved;
      return saved;
    }
  } catch {
    // Ignore storage errors
  }
  return memoryHeroLayout;
}

export function getServerHeroLayoutSnapshot(): HeroLayoutId {
  return DEFAULT_HERO_LAYOUT;
}

export function subscribeHeroLayout(onStoreChange: () => void): () => void {
  heroLayoutListeners.add(onStoreChange);
  return () => {
    heroLayoutListeners.delete(onStoreChange);
  };
}

export function writeHeroLayout(next: HeroLayoutId): void {
  memoryHeroLayout = next;
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.setItem(HERO_LAYOUT_STORAGE_KEY, next);
    } catch {
      // Ignore storage errors
    }
    document.documentElement.dataset.heroLayout = next;
  }
  for (const listener of heroLayoutListeners) {
    listener();
  }
}

export function readHeroCaptionSnapshot(): HeroCaptionMode {
  if (typeof window === "undefined") return DEFAULT_HERO_CAPTION;
  try {
    const saved = window.sessionStorage.getItem(HERO_CAPTION_STORAGE_KEY);
    if (isHeroCaptionMode(saved)) {
      memoryHeroCaption = saved;
      return saved;
    }
  } catch {
    // Ignore storage errors
  }
  return memoryHeroCaption;
}

export function getServerHeroCaptionSnapshot(): HeroCaptionMode {
  return DEFAULT_HERO_CAPTION;
}

export function subscribeHeroCaption(onStoreChange: () => void): () => void {
  heroCaptionListeners.add(onStoreChange);
  return () => {
    heroCaptionListeners.delete(onStoreChange);
  };
}

export function writeHeroCaption(next: HeroCaptionMode): void {
  memoryHeroCaption = next;
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.setItem(HERO_CAPTION_STORAGE_KEY, next);
    } catch {
      // Ignore storage errors
    }
    document.documentElement.dataset.heroCaption = next;
  }
  for (const listener of heroCaptionListeners) {
    listener();
  }
}

export function readHeaderTopBgSnapshot(): HeaderTopBgId {
  if (typeof window === "undefined") return DEFAULT_HEADER_TOP_BG;
  try {
    const saved = window.sessionStorage.getItem(HDR_TOP_BG_STORAGE_KEY);
    if (isHeaderTopBgId(saved)) {
      memoryHdrTopBg = saved;
      return saved;
    }
  } catch {
    // Ignore storage errors
  }
  return memoryHdrTopBg;
}

export function getServerHeaderTopBgSnapshot(): HeaderTopBgId {
  return DEFAULT_HEADER_TOP_BG;
}

export function subscribeHeaderTopBg(onStoreChange: () => void): () => void {
  hdrTopBgListeners.add(onStoreChange);
  return () => {
    hdrTopBgListeners.delete(onStoreChange);
  };
}

export function writeHeaderTopBg(next: HeaderTopBgId): void {
  memoryHdrTopBg = next;
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.setItem(HDR_TOP_BG_STORAGE_KEY, next);
    } catch {
      // Ignore storage errors
    }
    document.documentElement.dataset.hdrTopBg = next;
  }
  for (const listener of hdrTopBgListeners) {
    listener();
  }
}

export function readMeanderPosSnapshot(): MeanderPosId {
  if (typeof window === "undefined") return DEFAULT_MEANDER_POS;
  try {
    const saved = window.sessionStorage.getItem(MEANDER_POS_STORAGE_KEY);
    if (isMeanderPosId(saved)) {
      memoryMeanderPos = saved;
      return saved;
    }
  } catch {
    // Ignore storage errors
  }
  return memoryMeanderPos;
}

export function getServerMeanderPosSnapshot(): MeanderPosId {
  return DEFAULT_MEANDER_POS;
}

export function subscribeMeanderPos(onStoreChange: () => void): () => void {
  meanderPosListeners.add(onStoreChange);
  return () => {
    meanderPosListeners.delete(onStoreChange);
  };
}

export function writeMeanderPos(next: MeanderPosId): void {
  memoryMeanderPos = next;
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.setItem(MEANDER_POS_STORAGE_KEY, next);
    } catch {
      // Ignore storage errors
    }
    document.documentElement.dataset.meanderPos = next;
  }
  for (const listener of meanderPosListeners) {
    listener();
  }
}

export function readHeroGapSnapshot(): HeroGapId {
  if (typeof window === "undefined") return DEFAULT_HERO_GAP;
  try {
    const saved = window.sessionStorage.getItem(HERO_GAP_STORAGE_KEY);
    if (isHeroGapId(saved)) {
      memoryHeroGap = saved;
      return saved;
    }
  } catch {
    // Ignore storage errors
  }
  return memoryHeroGap;
}

export function getServerHeroGapSnapshot(): HeroGapId {
  return DEFAULT_HERO_GAP;
}

export function subscribeHeroGap(onStoreChange: () => void): () => void {
  heroGapListeners.add(onStoreChange);
  return () => {
    heroGapListeners.delete(onStoreChange);
  };
}

export function writeHeroGap(next: HeroGapId): void {
  memoryHeroGap = next;
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.setItem(HERO_GAP_STORAGE_KEY, next);
    } catch {
      // Ignore storage errors
    }
    document.documentElement.dataset.heroGap = next;
  }
  for (const listener of heroGapListeners) {
    listener();
  }
}

export function readNavAlignSnapshot(): NavAlignId {
  if (typeof window === "undefined") return DEFAULT_NAV_ALIGN;
  try {
    const saved = window.sessionStorage.getItem(NAV_ALIGN_STORAGE_KEY);
    if (isNavAlignId(saved)) {
      memoryNavAlign = saved;
      return saved;
    }
  } catch {
    // Ignore storage errors
  }
  return memoryNavAlign;
}

export function getServerNavAlignSnapshot(): NavAlignId {
  return DEFAULT_NAV_ALIGN;
}

export function subscribeNavAlign(onStoreChange: () => void): () => void {
  navAlignListeners.add(onStoreChange);
  return () => {
    navAlignListeners.delete(onStoreChange);
  };
}

export function writeNavAlign(next: NavAlignId): void {
  memoryNavAlign = next;
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.setItem(NAV_ALIGN_STORAGE_KEY, next);
    } catch {
      // Ignore storage errors
    }
    document.documentElement.dataset.navAlign = next;
  }
  for (const listener of navAlignListeners) {
    listener();
  }
}

export function readNavSpacingSnapshot(): NavSpacingId {
  if (typeof window === "undefined") return DEFAULT_NAV_SPACING;
  try {
    const saved = window.sessionStorage.getItem(NAV_SPACING_STORAGE_KEY);
    if (isNavSpacingId(saved)) {
      memoryNavSpacing = saved;
      return saved;
    }
  } catch {
    // Ignore storage errors
  }
  return memoryNavSpacing;
}

export function getServerNavSpacingSnapshot(): NavSpacingId {
  return DEFAULT_NAV_SPACING;
}

export function subscribeNavSpacing(onStoreChange: () => void): () => void {
  navSpacingListeners.add(onStoreChange);
  return () => {
    navSpacingListeners.delete(onStoreChange);
  };
}

export function writeNavSpacing(next: NavSpacingId): void {
  memoryNavSpacing = next;
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.setItem(NAV_SPACING_STORAGE_KEY, next);
    } catch {
      // Ignore storage errors
    }
    document.documentElement.dataset.navSpacing = next;
  }
  for (const listener of navSpacingListeners) {
    listener();
  }
}

export function readCatBtnStyleSnapshot(): CatBtnStyleId {
  if (typeof window === "undefined") return DEFAULT_CAT_BTN_STYLE;
  try {
    const saved = window.sessionStorage.getItem(CAT_BTN_STYLE_STORAGE_KEY);
    if (isCatBtnStyleId(saved)) {
      memoryCatBtnStyle = saved;
      return saved;
    }
  } catch {
    // Ignore storage errors
  }
  return memoryCatBtnStyle;
}

export function getServerCatBtnStyleSnapshot(): CatBtnStyleId {
  return DEFAULT_CAT_BTN_STYLE;
}

export function subscribeCatBtnStyle(onStoreChange: () => void): () => void {
  catBtnStyleListeners.add(onStoreChange);
  return () => {
    catBtnStyleListeners.delete(onStoreChange);
  };
}

export function writeCatBtnStyle(next: CatBtnStyleId): void {
  memoryCatBtnStyle = next;
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.setItem(CAT_BTN_STYLE_STORAGE_KEY, next);
    } catch {
      // Ignore storage errors
    }
    document.documentElement.dataset.catBtnStyle = next;
  }
  for (const listener of catBtnStyleListeners) {
    listener();
  }
}

export function readWidgetThemeSnapshot(): WidgetThemeId {
  if (typeof window === "undefined") return DEFAULT_WIDGET_THEME;
  try {
    const saved = window.sessionStorage.getItem(WIDGET_THEME_STORAGE_KEY);
    if (isWidgetThemeId(saved)) {
      memoryWidgetTheme = saved;
      return saved;
    }
  } catch {
    // Ignore storage errors
  }
  return memoryWidgetTheme;
}

export function getServerWidgetThemeSnapshot(): WidgetThemeId {
  return DEFAULT_WIDGET_THEME;
}

export function subscribeWidgetTheme(onStoreChange: () => void): () => void {
  widgetThemeListeners.add(onStoreChange);
  return () => {
    widgetThemeListeners.delete(onStoreChange);
  };
}

export function writeWidgetTheme(next: WidgetThemeId): void {
  memoryWidgetTheme = next;
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.setItem(WIDGET_THEME_STORAGE_KEY, next);
    } catch {
      // Ignore storage errors
    }
    document.documentElement.dataset.widgetTheme = next;
  }
  for (const listener of widgetThemeListeners) {
    listener();
  }
}

export function readFontPresetSnapshot(): FontPresetId {
  if (typeof window === "undefined") return DEFAULT_FONT_PRESET;
  try {
    const saved = window.sessionStorage.getItem(FONT_PRESET_STORAGE_KEY);
    if (isFontPresetId(saved)) {
      memoryFontPreset = saved;
      return saved;
    }
  } catch {
    // Ignore storage errors
  }
  return memoryFontPreset;
}

export function getServerFontPresetSnapshot(): FontPresetId {
  return DEFAULT_FONT_PRESET;
}

export function subscribeFontPreset(onStoreChange: () => void): () => void {
  fontPresetListeners.add(onStoreChange);
  return () => {
    fontPresetListeners.delete(onStoreChange);
  };
}

export function writeFontPreset(next: FontPresetId): void {
  memoryFontPreset = next;
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.setItem(FONT_PRESET_STORAGE_KEY, next);
    } catch {
      // Ignore storage errors
    }
    document.documentElement.dataset.fontPreset = next;
  }
  for (const listener of fontPresetListeners) {
    listener();
  }
}

export function readOosStyleSnapshot(): OosStyleId {
  if (typeof window === "undefined") return DEFAULT_OOS_STYLE;
  try {
    const saved = window.sessionStorage.getItem(OOS_STYLE_STORAGE_KEY);
    if (isOosStyleId(saved)) {
      memoryOosStyle = saved;
      return saved;
    }
  } catch {
    // Ignore storage errors
  }
  return memoryOosStyle;
}

export function getServerOosStyleSnapshot(): OosStyleId {
  return DEFAULT_OOS_STYLE;
}

export function subscribeOosStyle(onStoreChange: () => void): () => void {
  oosStyleListeners.add(onStoreChange);
  return () => {
    oosStyleListeners.delete(onStoreChange);
  };
}

export function writeOosStyle(next: OosStyleId): void {
  memoryOosStyle = next;
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.setItem(OOS_STYLE_STORAGE_KEY, next);
    } catch {
      // Ignore storage errors
    }
    document.documentElement.dataset.oosStyle = next;
  }
  for (const listener of oosStyleListeners) {
    listener();
  }
}

export function readStockBadgeStyleSnapshot(): StockBadgeStyleId {
  if (typeof window === "undefined") return DEFAULT_STOCK_BADGE_STYLE;
  try {
    const saved = window.sessionStorage.getItem(STOCK_BADGE_STYLE_STORAGE_KEY);
    if (isStockBadgeStyleId(saved)) {
      memoryStockBadgeStyle = saved;
      return saved;
    }
  } catch {
    // Ignore storage errors
  }
  return memoryStockBadgeStyle;
}

export function getServerStockBadgeStyleSnapshot(): StockBadgeStyleId {
  return DEFAULT_STOCK_BADGE_STYLE;
}

export function subscribeStockBadgeStyle(onStoreChange: () => void): () => void {
  stockBadgeStyleListeners.add(onStoreChange);
  return () => {
    stockBadgeStyleListeners.delete(onStoreChange);
  };
}

export function writeStockBadgeStyle(next: StockBadgeStyleId): void {
  memoryStockBadgeStyle = next;
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.setItem(STOCK_BADGE_STYLE_STORAGE_KEY, next);
    } catch {
      // Ignore storage errors
    }
    document.documentElement.dataset.stockBadgeStyle = next;
  }
  for (const listener of stockBadgeStyleListeners) {
    listener();
  }
}

export function readSidebarStyleSnapshot(): SidebarStyleId {
  if (typeof window === "undefined") return DEFAULT_SIDEBAR_STYLE;
  try {
    const saved = window.sessionStorage.getItem(SIDEBAR_STYLE_STORAGE_KEY);
    if (isSidebarStyleId(saved)) {
      memorySidebarStyle = saved;
      return saved;
    }
  } catch {
    // Ignore storage errors
  }
  return memorySidebarStyle;
}

export function getServerSidebarStyleSnapshot(): SidebarStyleId {
  return DEFAULT_SIDEBAR_STYLE;
}

export function subscribeSidebarStyle(onStoreChange: () => void): () => void {
  sidebarStyleListeners.add(onStoreChange);
  return () => {
    sidebarStyleListeners.delete(onStoreChange);
  };
}

export function writeSidebarStyle(next: SidebarStyleId): void {
  memorySidebarStyle = next;
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.setItem(SIDEBAR_STYLE_STORAGE_KEY, next);
    } catch {
      // Ignore storage errors
    }
    document.documentElement.dataset.sidebarStyle = next;
  }
  for (const listener of sidebarStyleListeners) {
    listener();
  }
}

export function readPromoRibbonSnapshot(): PromoRibbonMode {
  if (typeof window === "undefined") return DEFAULT_PROMO_RIBBON;
  try {
    const saved = window.sessionStorage.getItem(PROMO_RIBBON_STORAGE_KEY);
    if (isPromoRibbonMode(saved)) {
      memoryPromoRibbon = saved;
      return saved;
    }
  } catch {
    // Ignore storage errors
  }
  return memoryPromoRibbon;
}

export function getServerPromoRibbonSnapshot(): PromoRibbonMode {
  return DEFAULT_PROMO_RIBBON;
}

export function subscribePromoRibbon(onStoreChange: () => void): () => void {
  promoRibbonListeners.add(onStoreChange);
  return () => {
    promoRibbonListeners.delete(onStoreChange);
  };
}

export function writePromoRibbon(next: PromoRibbonMode): void {
  memoryPromoRibbon = next;
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.setItem(PROMO_RIBBON_STORAGE_KEY, next);
    } catch {
      // Ignore storage errors
    }
    document.documentElement.dataset.promoRibbon = next;
  }
  for (const listener of promoRibbonListeners) {
    listener();
  }
}

export function readCardSwapImgSnapshot(): CardSwapImgMode {
  if (typeof window === "undefined") return DEFAULT_CARD_SWAP_IMG;
  try {
    const saved = window.sessionStorage.getItem(CARD_SWAP_IMG_STORAGE_KEY);
    if (isCardSwapImgMode(saved)) {
      memoryCardSwapImg = saved;
      return saved;
    }
  } catch {
    // Ignore storage errors
  }
  return memoryCardSwapImg;
}

export function getServerCardSwapImgSnapshot(): CardSwapImgMode {
  return DEFAULT_CARD_SWAP_IMG;
}

export function subscribeCardSwapImg(onStoreChange: () => void): () => void {
  cardSwapImgListeners.add(onStoreChange);
  return () => {
    cardSwapImgListeners.delete(onStoreChange);
  };
}

export function writeCardSwapImg(next: CardSwapImgMode): void {
  memoryCardSwapImg = next;
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.setItem(CARD_SWAP_IMG_STORAGE_KEY, next);
    } catch {
      // Ignore storage errors
    }
    document.documentElement.dataset.cardSwapImg = next;
  }
  for (const listener of cardSwapImgListeners) {
    listener();
  }
}

export function readCardShineSnapshot(): CardShineMode {
  if (typeof window === "undefined") return DEFAULT_CARD_SHINE;
  try {
    const saved = window.sessionStorage.getItem(CARD_SHINE_STORAGE_KEY);
    if (isCardShineMode(saved)) {
      memoryCardShine = saved;
      return saved;
    }
  } catch {
    // Ignore storage errors
  }
  return memoryCardShine;
}

export function getServerCardShineSnapshot(): CardShineMode {
  return DEFAULT_CARD_SHINE;
}

export function subscribeCardShine(onStoreChange: () => void): () => void {
  cardShineListeners.add(onStoreChange);
  return () => {
    cardShineListeners.delete(onStoreChange);
  };
}

export function writeCardShine(next: CardShineMode): void {
  memoryCardShine = next;
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.setItem(CARD_SHINE_STORAGE_KEY, next);
    } catch {
      // Ignore storage errors
    }
    document.documentElement.dataset.cardShine = next;
  }
  for (const listener of cardShineListeners) {
    listener();
  }
}

export function readOosSealVariantSnapshot(): OosSealVariantId {
  if (typeof window === "undefined") return DEFAULT_OOS_SEAL_VARIANT;
  try {
    const saved = window.sessionStorage.getItem(OOS_SEAL_VARIANT_STORAGE_KEY);
    if (isOosSealVariantId(saved)) {
      memoryOosSealVariant = saved;
      return saved;
    }
  } catch {
    // Ignore storage errors
  }
  return memoryOosSealVariant;
}

export function getServerOosSealVariantSnapshot(): OosSealVariantId {
  return DEFAULT_OOS_SEAL_VARIANT;
}

export function subscribeOosSealVariant(onStoreChange: () => void): () => void {
  oosSealVariantListeners.add(onStoreChange);
  return () => {
    oosSealVariantListeners.delete(onStoreChange);
  };
}

export function writeOosSealVariant(next: OosSealVariantId): void {
  memoryOosSealVariant = next;
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.setItem(OOS_SEAL_VARIANT_STORAGE_KEY, next);
    } catch {
      // Ignore storage errors
    }
    document.documentElement.dataset.oosSealVariant = next;
  }
  for (const listener of oosSealVariantListeners) {
    listener();
  }
}

export function readPromoStyleSnapshot(): PromoStyleId {
  if (typeof window === "undefined") return DEFAULT_PROMO_STYLE;
  try {
    const saved = window.sessionStorage.getItem(PROMO_STYLE_STORAGE_KEY);
    if (isPromoStyleId(saved)) {
      memoryPromoStyle = saved;
      return saved;
    }
  } catch {
    // Ignore storage errors
  }
  return memoryPromoStyle;
}

export function getServerPromoStyleSnapshot(): PromoStyleId {
  return DEFAULT_PROMO_STYLE;
}

export function subscribePromoStyle(onStoreChange: () => void): () => void {
  promoStyleListeners.add(onStoreChange);
  return () => {
    promoStyleListeners.delete(onStoreChange);
  };
}

export function writePromoStyle(next: PromoStyleId): void {
  memoryPromoStyle = next;
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.setItem(PROMO_STYLE_STORAGE_KEY, next);
    } catch {
      // Ignore storage errors
    }
    document.documentElement.dataset.promoStyle = next;
  }
  for (const listener of promoStyleListeners) {
    listener();
  }
}

export function readPromoToneSnapshot(): PromoToneId {
  if (typeof window === "undefined") return DEFAULT_PROMO_TONE;
  try {
    const saved = window.sessionStorage.getItem(PROMO_TONE_STORAGE_KEY);
    if (isPromoToneId(saved)) {
      memoryPromoTone = saved;
      return saved;
    }
  } catch {
    // Ignore storage errors
  }
  return memoryPromoTone;
}

export function getServerPromoToneSnapshot(): PromoToneId {
  return DEFAULT_PROMO_TONE;
}

export function subscribePromoTone(onStoreChange: () => void): () => void {
  promoToneListeners.add(onStoreChange);
  return () => {
    promoToneListeners.delete(onStoreChange);
  };
}

export function writePromoTone(next: PromoToneId): void {
  memoryPromoTone = next;
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.setItem(PROMO_TONE_STORAGE_KEY, next);
    } catch {
      // Ignore storage errors
    }
    document.documentElement.dataset.promoTone = next;
  }
  for (const listener of promoToneListeners) {
    listener();
  }
}

export function readPdpBuyToneSnapshot(): PdpBuyToneId {
  if (typeof window === "undefined") return DEFAULT_PDP_BUY_TONE;
  try {
    const saved = window.sessionStorage.getItem(PDP_BUY_TONE_STORAGE_KEY);
    if (isPdpBuyToneId(saved)) {
      memoryPdpBuyTone = saved;
      return saved;
    }
  } catch {
    // Ignore storage errors
  }
  return memoryPdpBuyTone;
}

export function getServerPdpBuyToneSnapshot(): PdpBuyToneId {
  return DEFAULT_PDP_BUY_TONE;
}

export function subscribePdpBuyTone(onStoreChange: () => void): () => void {
  pdpBuyToneListeners.add(onStoreChange);
  return () => {
    pdpBuyToneListeners.delete(onStoreChange);
  };
}

export function writePdpBuyTone(next: PdpBuyToneId): void {
  memoryPdpBuyTone = next;
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.setItem(PDP_BUY_TONE_STORAGE_KEY, next);
    } catch {
      // Ignore storage errors
    }
    document.documentElement.dataset.pdpBuyTone = next;
  }
  for (const listener of pdpBuyToneListeners) {
    listener();
  }
}

export function readPdpGalleryAnimSnapshot(): PdpGalleryAnimId {
  if (typeof window === "undefined") return DEFAULT_PDP_GALLERY_ANIM;
  try {
    const saved = window.sessionStorage.getItem(PDP_GALLERY_ANIM_STORAGE_KEY);
    if (isPdpGalleryAnimId(saved)) {
      memoryPdpGalleryAnim = saved;
      return saved;
    }
  } catch {
    // Ignore storage errors
  }
  return memoryPdpGalleryAnim;
}

export function getServerPdpGalleryAnimSnapshot(): PdpGalleryAnimId {
  return DEFAULT_PDP_GALLERY_ANIM;
}

export function subscribePdpGalleryAnim(onStoreChange: () => void): () => void {
  pdpGalleryAnimListeners.add(onStoreChange);
  return () => {
    pdpGalleryAnimListeners.delete(onStoreChange);
  };
}

export function writePdpGalleryAnim(next: PdpGalleryAnimId): void {
  memoryPdpGalleryAnim = next;
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.setItem(PDP_GALLERY_ANIM_STORAGE_KEY, next);
    } catch {
      // Ignore storage errors
    }
    document.documentElement.dataset.pdpGalleryAnim = next;
  }
  for (const listener of pdpGalleryAnimListeners) {
    listener();
  }
}

export function readPdpInfoGapSnapshot(): PdpInfoGapId {
  if (typeof window === "undefined") return DEFAULT_PDP_INFO_GAP;
  try {
    const saved = window.sessionStorage.getItem(PDP_INFO_GAP_STORAGE_KEY);
    if (isPdpInfoGapId(saved)) {
      memoryPdpInfoGap = saved;
      return saved;
    }
  } catch {
    // Ignore storage errors
  }
  return memoryPdpInfoGap;
}

export function getServerPdpInfoGapSnapshot(): PdpInfoGapId {
  return DEFAULT_PDP_INFO_GAP;
}

export function subscribePdpInfoGap(onStoreChange: () => void): () => void {
  pdpInfoGapListeners.add(onStoreChange);
  return () => {
    pdpInfoGapListeners.delete(onStoreChange);
  };
}

export function writePdpInfoGap(next: PdpInfoGapId): void {
  memoryPdpInfoGap = next;
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.setItem(PDP_INFO_GAP_STORAGE_KEY, next);
    } catch {
      // Ignore storage errors
    }
    document.documentElement.dataset.pdpInfoGap = next;
  }
  for (const listener of pdpInfoGapListeners) {
    listener();
  }
}

export function readPdpSpecDensitySnapshot(): PdpSpecDensityId {
  if (typeof window === "undefined") return DEFAULT_PDP_SPEC_DENSITY;
  try {
    const saved = window.sessionStorage.getItem(PDP_SPEC_DENSITY_STORAGE_KEY);
    if (isPdpSpecDensityId(saved)) {
      memoryPdpSpecDensity = saved;
      return saved;
    }
  } catch {
    // Ignore storage errors
  }
  return memoryPdpSpecDensity;
}

export function getServerPdpSpecDensitySnapshot(): PdpSpecDensityId {
  return DEFAULT_PDP_SPEC_DENSITY;
}

export function subscribePdpSpecDensity(onStoreChange: () => void): () => void {
  pdpSpecDensityListeners.add(onStoreChange);
  return () => {
    pdpSpecDensityListeners.delete(onStoreChange);
  };
}

export function writePdpSpecDensity(next: PdpSpecDensityId): void {
  memoryPdpSpecDensity = next;
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.setItem(PDP_SPEC_DENSITY_STORAGE_KEY, next);
    } catch {
      // Ignore storage errors
    }
    document.documentElement.dataset.pdpSpecDensity = next;
  }
  for (const listener of pdpSpecDensityListeners) {
    listener();
  }
}

export function readPdpImgFrameSnapshot(): PdpImgFrameId {
  if (typeof window === "undefined") return DEFAULT_PDP_IMG_FRAME;
  try {
    const saved = window.sessionStorage.getItem(PDP_IMG_FRAME_STORAGE_KEY);
    if (isPdpImgFrameId(saved)) {
      memoryPdpImgFrame = saved;
      return saved;
    }
  } catch {
    // Ignore storage errors
  }
  return memoryPdpImgFrame;
}

export function getServerPdpImgFrameSnapshot(): PdpImgFrameId {
  return DEFAULT_PDP_IMG_FRAME;
}

export function subscribePdpImgFrame(onStoreChange: () => void): () => void {
  pdpImgFrameListeners.add(onStoreChange);
  return () => {
    pdpImgFrameListeners.delete(onStoreChange);
  };
}

export function writePdpImgFrame(next: PdpImgFrameId): void {
  memoryPdpImgFrame = next;
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.setItem(PDP_IMG_FRAME_STORAGE_KEY, next);
    } catch {
      // Ignore storage errors
    }
    document.documentElement.dataset.pdpImgFrame = next;
  }
  for (const listener of pdpImgFrameListeners) {
    listener();
  }
}

/**
 * Hydrate all saved preview datasets once on client mount without mounting
 * dozens of React effects or hidden preview DOM.
 */
export function hydratePreviewDatasetsFromSession(): void {
  if (typeof window === "undefined") return;
  const ds = document.documentElement.dataset;
  ds.uiTheme = readUiThemeSnapshot();
  ds.uiThemeScope = readUiThemeScopeSnapshot();
  ds.pageBg = readPageBgSnapshot();
  ds.hdrHeight = readHeaderHeightSnapshot();
  ds.hdrWidth = readHeaderWidthSnapshot();
  ds.hdrFrame = readHeaderFrameSnapshot();
  ds.catHover = readCatHoverSnapshot();
  ds.heroLayout = readHeroLayoutSnapshot();
  ds.heroCaption = readHeroCaptionSnapshot();
  ds.heroGap = readHeroGapSnapshot();
  ds.hdrLayout = readHeaderLayoutSnapshot();
  ds.brandStack = readBrandStackSnapshot();
  ds.hdrTopBg = readHeaderTopBgSnapshot();
  ds.meanderPos = readMeanderPosSnapshot();
  ds.hdrFrameBounds = readHeaderFrameBoundsSnapshot();
  ds.navAlign = readNavAlignSnapshot();
  ds.navSpacing = readNavSpacingSnapshot();
  ds.catBtnStyle = readCatBtnStyleSnapshot();
  ds.catBtnIcon = readCatBtnIconSnapshot();
  ds.widgetTheme = readWidgetThemeSnapshot();
  ds.fontPreset = readFontPresetSnapshot();
  ds.oosStyle = readOosStyleSnapshot();
  ds.oosSealVariant = readOosSealVariantSnapshot();
  ds.stockBadgeStyle = readStockBadgeStyleSnapshot();
  ds.sidebarStyle = readSidebarStyleSnapshot();
  ds.promoRibbon = readPromoRibbonSnapshot();
  ds.promoStyle = readPromoStyleSnapshot();
  ds.promoTone = readPromoToneSnapshot();
  ds.cardSwapImg = readCardSwapImgSnapshot();
  ds.cardShine = readCardShineSnapshot();
  ds.pdpBuyTone = readPdpBuyToneSnapshot();
  ds.pdpBadgePos = readPdpBadgePosSnapshot();
  ds.pdpGalleryAnim = readPdpGalleryAnimSnapshot();
  ds.pdpAutoplay = readPdpAutoplaySnapshot();
  ds.pdpThumbTrigger = readPdpThumbTriggerSnapshot();
  ds.pdpInfoGap = readPdpInfoGapSnapshot();
  ds.pdpSpecDensity = readPdpSpecDensitySnapshot();
  ds.pdpImgFrame = readPdpImgFrameSnapshot();
}

export function resetPreviewStudioDefaults(): void {
  writeUiTheme(DEFAULT_UI_THEME);
  writeUiThemeScope(DEFAULT_UI_THEME_SCOPE);
  writeHeroBg(DEFAULT_HERO_BG);
  writeHeaderHeight(DEFAULT_HEADER_HEIGHT);
  writeHeaderWidth(DEFAULT_HEADER_WIDTH);
  writePageBg(DEFAULT_PAGE_BG);
  writeHeaderFrame(DEFAULT_HEADER_FRAME);
  writeCatHover(DEFAULT_CAT_HOVER);
  writeHeroLayout(DEFAULT_HERO_LAYOUT);
  writeHeroCaption(DEFAULT_HERO_CAPTION);
  writeHeroGap(DEFAULT_HERO_GAP);
  writeHeaderLayout(DEFAULT_HEADER_LAYOUT);
  writeBrandStack(DEFAULT_BRAND_STACK);
  writeHeaderTopBg(DEFAULT_HEADER_TOP_BG);
  writeMeanderPos(DEFAULT_MEANDER_POS);
  writeHeaderFrameBounds(DEFAULT_HEADER_FRAME_BOUNDS);
  writeNavAlign(DEFAULT_NAV_ALIGN);
  writeNavSpacing(DEFAULT_NAV_SPACING);
  writeCatBtnStyle(DEFAULT_CAT_BTN_STYLE);
  writeCatBtnIcon(DEFAULT_CAT_BTN_ICON);
  writeCatMenuStyle(DEFAULT_CAT_MENU_STYLE);
  writeCatGapX(DEFAULT_CAT_GAP);
  writeCatGapY(DEFAULT_CAT_GAP);
  writeWidgetTheme(DEFAULT_WIDGET_THEME);
  writeFontPreset(DEFAULT_FONT_PRESET);
  writeOosStyle(DEFAULT_OOS_STYLE);
  writeOosSealVariant(DEFAULT_OOS_SEAL_VARIANT);
  writeStockBadgeStyle(DEFAULT_STOCK_BADGE_STYLE);
  writeSidebarStyle(DEFAULT_SIDEBAR_STYLE);
  writePromoRibbon(DEFAULT_PROMO_RIBBON);
  writePromoStyle(DEFAULT_PROMO_STYLE);
  writePromoTone(DEFAULT_PROMO_TONE);
  writeCardSwapImg(DEFAULT_CARD_SWAP_IMG);
  writeCardShine(DEFAULT_CARD_SHINE);
  writePdpBuyTone(DEFAULT_PDP_BUY_TONE);
  writePdpBadgePos(DEFAULT_PDP_BADGE_POS);
  writePdpGalleryAnim(DEFAULT_PDP_GALLERY_ANIM);
  writePdpAutoplay(DEFAULT_PDP_AUTOPLAY);
  writePdpThumbTrigger(DEFAULT_PDP_THUMB_TRIGGER);
  writePdpInfoGap(DEFAULT_PDP_INFO_GAP);
  writePdpSpecDensity(DEFAULT_PDP_SPEC_DENSITY);
  writePdpImgFrame(DEFAULT_PDP_IMG_FRAME);
}
