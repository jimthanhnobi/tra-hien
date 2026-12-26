import assert from "node:assert/strict";
import test from "node:test";
import {
  isCanonicalPublicLookupPath,
  isSafeInternalRedirectPath,
  isSiteIndexable,
  isValidSlug,
  normalizeCanonicalPath,
  resolveSiteHost,
  shouldSkipProxyNormalization
} from "../src/lib/seo/config";
import {
  buildProductTitle,
  buildStoreMetadata
} from "../src/lib/seo/metadata";
import {
  hasActiveCatalogFilters,
  parseCatalogSearchParams
} from "../src/lib/catalog-query";
import {
  clearRedirectCache,
  getCachedRedirect,
  getRedirectCacheSize,
  setCachedRedirect
} from "../src/lib/seo/redirect-cache";
import {
  buildBlogPostingJsonLd,
  buildBreadcrumbJsonLd,
  buildOrganizationJsonLd,
  buildProductJsonLd,
  buildProfilePageJsonLd,
  buildWebSiteJsonLd
} from "../src/lib/seo/jsonld";
import {
  renderChildSitemapXml,
  renderSitemapIndexXml
} from "../src/lib/seo/sitemap-xml";
import { renderGoogleMerchantFeedXml } from "../src/lib/seo/merchant-feed-xml";
import type { PublicSettings, StoreArticle, StoreMerchantFeed, StoreProductDetail } from "../src/lib/server-api";

const SITE_URL = "https://tratamgiao.vn";

const SAMPLE_SETTINGS: PublicSettings = {
  site: {
    name: "Trà Tâm Giao",
    hotline: "0909 123 456",
    zaloUrl: "https://zalo.me/0909123456",
    facebookUrl: "https://facebook.com/trahien",
    address: "18 Yên Phụ, Hà Nội",
    openingHours: "09:00-21:00",
    logoAssetId: null,
    faviconAssetId: null,
    defaultOgAssetId: null,
    logoUrl: "https://assets.trahien.vn/logo.png",
    defaultOgUrl: null
  },
  paymentMethodsEnabled: ["cod", "bank_transfer"],
  shippingFlatFeeVnd: 35000,
  shippingFreeThresholdVnd: 2000000,
  seo: {
    brandName: "Trà Tâm Giao",
    ga4MeasurementId: null,
    handlingDays: { min: 0, max: 1 },
    transitDays: { min: 1, max: 5 },
    soldUniqueKeepDays: 180,
    siteIndexable: true
  },
  returnsWindowDays: 7,
  marketing: {
    attributionRequiresCookieConsent: false
  },
  googleLoginEnabled: false
};

const MULTI_VARIANT_PRODUCT: StoreProductDetail = {
  slug: "am-van-lo-chu-ne",
  name: "Ấm Văn Lộ Chu Nê",
  subtitle: "Chế tác thủ công",
  shortDescription: "Ấm tử sa chu nê nguyên khoáng.",
  descriptionHtml: "<p>Mô tả chi tiết ấm tử sa chu nê.</p>",
  careHtml: null,
  originNote: "Nghi Hưng",
  type: { slug: "teapot", name: "Ấm tử sa" },
  material: { slug: "chu-ne", name: "Chu Nê" },
  artisan: { slug: "chu-ban", name: "Chu Bân" },
  categories: [{ slug: "am-tu-sa", name: "Ấm tử sa" }],
  categoryBreadcrumb: [
    { slug: "tra-cu", name: "Trà cụ" },
    { slug: "am-tu-sa", name: "Ấm tử sa" }
  ],
  collections: [{ slug: "qua-tang", name: "Quà tặng" }],
  attributes: [
    {
      code: "filter_type",
      name: "Kiểu lọc",
      unit: null,
      text: null,
      number: null,
      optionCode: "hoa_mai",
      optionLabel: "Hoa mai 9 lỗ",
      boolean: null,
      dimensions: null,
      isVariantAxis: false
    }
  ],
  images: [
    {
      isCover: true,
      variantId: "11111111-1111-4111-8111-111111111101",
      image: { url: "https://assets.trahien.vn/am-1.webp", alt: "Góc chính", width: 1200, height: 900 }
    },
    {
      isCover: false,
      variantId: "11111111-1111-4111-8111-111111111102",
      image: { url: "https://assets.trahien.vn/am-2.webp", alt: "Góc nghiêng", width: 1200, height: 900 }
    }
  ],
  variants: [
    {
      id: "11111111-1111-4111-8111-111111111101",
      sku: "AM-CN-0001-180",
      name: "180ml",
      price: { effectivePriceVnd: 3500000, originalPriceVnd: 3800000 },
      saleEndsAt: "2026-12-31T16:59:59Z",
      availability: "in_stock",
      lowStock: true,
      attributes: [
        {
          code: "capacity_ml",
          name: "Dung tích",
          unit: "ml",
          text: null,
          number: 180,
          optionCode: null,
          optionLabel: null,
          boolean: null,
          dimensions: null,
          isVariantAxis: true
        }
      ]
    },
    {
      id: "11111111-1111-4111-8111-111111111102",
      sku: "AM-CN-0001-245",
      name: "245ml",
      price: { effectivePriceVnd: 4200000, originalPriceVnd: null },
      saleEndsAt: null,
      availability: "out_of_stock",
      lowStock: false,
      attributes: [
        {
          code: "capacity_ml",
          name: "Dung tích",
          unit: "ml",
          text: null,
          number: 245,
          optionCode: null,
          optionLabel: null,
          boolean: null,
          dimensions: null,
          isVariantAxis: true
        }
      ]
    }
  ],
  relatedProducts: [],
  relatedArticles: [],
  seo: {
    title: null,
    description: null,
    indexable: true,
    manualNoindex: false,
    thinDescription: false,
    descriptionWordCount: 180,
    ogImage: null,
    canonicalUrl: null
  }
};

test("BR-SEO-01 & BR-SEO-03 URL normalization and safe redirect path helpers", () => {
  assert.equal(normalizeCanonicalPath("/San-Pham/X/"), "/san-pham/x");
  assert.equal(normalizeCanonicalPath("/Danh-Muc/Am-Tu-Sa///"), "/danh-muc/am-tu-sa");
  assert.equal(normalizeCanonicalPath("/"), "/");
  assert.equal(shouldSkipProxyNormalization("/og"), true);
  assert.equal(shouldSkipProxyNormalization("/api/revalidate"), true);
  assert.equal(shouldSkipProxyNormalization("/favicon.ico"), true);
  assert.equal(shouldSkipProxyNormalization("/icon-96.png"), true);
  assert.equal(shouldSkipProxyNormalization("/icon-192.png"), true);
  assert.equal(shouldSkipProxyNormalization("/apple-touch-icon.png"), true);
  assert.equal(shouldSkipProxyNormalization("/sitemap-products.xml"), true);
  assert.equal(shouldSkipProxyNormalization("/feeds/google-merchant.xml"), true);
  assert.equal(isCanonicalPublicLookupPath("/feeds/google-merchant.xml"), false);
  assert.equal(shouldSkipProxyNormalization("/San-Pham/X/"), false);
  assert.equal(isCanonicalPublicLookupPath("/san-pham/am-cu"), true);
  assert.equal(isCanonicalPublicLookupPath("/gio-hang"), false);
  assert.equal(isCanonicalPublicLookupPath("/san-pham/Bad--Slug"), false);
  assert.equal(isValidSlug("kinh-nghiem-dung-am"), true);
  assert.equal(isValidSlug("Bad--Slug"), false);
  assert.equal(isValidSlug("a".repeat(81)), false);
  assert.equal(resolveSiteHost(), "tratamgiao.vn");
  assert.equal(isSafeInternalRedirectPath("/san-pham/am-moi"), true);
  assert.equal(isSafeInternalRedirectPath("//evil.example/x"), false);
  assert.equal(isSafeInternalRedirectPath("https://evil.example/x"), false);
});

test("AC-P3-09 isSiteIndexable is fail-closed under SITE_INDEXABLE=false and unset env", () => {
  const prev = process.env.SITE_INDEXABLE;
  try {
    process.env.SITE_INDEXABLE = "false";
    assert.equal(isSiteIndexable(SAMPLE_SETTINGS), false);

    process.env.SITE_INDEXABLE = "true";
    assert.equal(isSiteIndexable(SAMPLE_SETTINGS), true);
    assert.equal(
      isSiteIndexable({ ...SAMPLE_SETTINGS, seo: { ...SAMPLE_SETTINGS.seo, siteIndexable: false } }),
      false
    );

    delete process.env.SITE_INDEXABLE;
    assert.equal(isSiteIndexable(null), false);
    assert.equal(isSiteIndexable(SAMPLE_SETTINGS), true);
  } finally {
    if (prev === undefined) delete process.env.SITE_INDEXABLE;
    else process.env.SITE_INDEXABLE = prev;
  }
});

test("AC-P3-10, AC-P3-14, BR-SEO-31 metadata index matrix, pagination canonical, filters noindex, and OG tags", () => {
  assert.equal(buildProductTitle(MULTI_VARIANT_PRODUCT, "Trà Tâm Giao"), "Ấm Văn Lộ Chu Nê – Chu Nê 180ml | Trà Tâm Giao");

  // Capacity guard: 0 or empty string must NOT emit "0ml"; whitespace unit defaults to "ml"
  const zeroCapProduct: StoreProductDetail = {
    ...MULTI_VARIANT_PRODUCT,
    variants: [
      {
        ...MULTI_VARIANT_PRODUCT.variants[0],
        attributes: [{ ...MULTI_VARIANT_PRODUCT.variants[0].attributes[0], number: 0, unit: "ml" }]
      }
    ]
  };
  assert.equal(buildProductTitle(zeroCapProduct, "Trà Tâm Giao"), "Ấm Văn Lộ Chu Nê – Chu Nê | Trà Tâm Giao");
  const blankUnitProduct: StoreProductDetail = {
    ...MULTI_VARIANT_PRODUCT,
    variants: [
      {
        ...MULTI_VARIANT_PRODUCT.variants[0],
        attributes: [{ ...MULTI_VARIANT_PRODUCT.variants[0].attributes[0], number: 150, unit: "   " }]
      }
    ]
  };
  assert.equal(buildProductTitle(blankUnitProduct, "Trà Tâm Giao"), "Ấm Văn Lộ Chu Nê – Chu Nê 150ml | Trà Tâm Giao");

  // Paginated category -> self canonical with ?trang=2, index,follow, title with – Trang 2
  const catPage2 = buildStoreMetadata({
    title: "Ấm tử sa | Trà Tâm Giao",
    canonicalPath: "/danh-muc/am-tu-sa",
    page: 2,
    settings: SAMPLE_SETTINGS
  });
  assert.deepEqual(catPage2.robots, { index: true, follow: true });
  assert.equal(catPage2.alternates?.canonical, `${SITE_URL}/danh-muc/am-tu-sa?trang=2`);
  assert.deepEqual(catPage2.title, { absolute: "Ấm tử sa | Trà Tâm Giao – Trang 2" });

  // Filtered category -> noindex,follow and NO canonical
  const catFiltered = buildStoreMetadata({
    title: "Ấm tử sa | Trà Tâm Giao",
    canonicalPath: "/danh-muc/am-tu-sa",
    hasActiveFilters: true,
    settings: SAMPLE_SETTINGS
  });
  assert.deepEqual(catFiltered.robots, { index: false, follow: true });
  assert.equal(catFiltered.alternates, undefined);

  // Landing < 4 products -> noindex,follow and NO canonical
  const landingThin = buildStoreMetadata({
    title: "Chủ đề mỏng",
    canonicalPath: "/chu-de/it-sp",
    entityIndexable: false,
    keepSelfCanonicalWhenNoindex: false,
    settings: SAMPLE_SETTINGS
  });
  assert.deepEqual(landingThin.robots, { index: false, follow: true });
  assert.equal(landingThin.alternates, undefined);

  // SITE_INDEXABLE=false -> noindex,nofollow and NO canonical
  const notIndexableSettings: PublicSettings = {
    ...SAMPLE_SETTINGS,
    seo: { ...SAMPLE_SETTINGS.seo, siteIndexable: false }
  };
  const blocked = buildStoreMetadata({
    title: "Ấm tử sa",
    canonicalPath: "/danh-muc/am-tu-sa",
    settings: notIndexableSettings
  });
  assert.deepEqual(blocked.robots, { index: false, follow: false });
  assert.equal(blocked.alternates, undefined);

  // Finding 3 (BR-SEO-11): ?q= on a category/catalog page is an active filter -> noindex,follow & no canonical
  const qFilterState = parseCatalogSearchParams({ q: "chu-ne" });
  assert.equal(hasActiveCatalogFilters(qFilterState), true);
  const catWithQ = buildStoreMetadata({
    title: "Ấm tử sa | Trà Tâm Giao",
    canonicalPath: "/danh-muc/am-tu-sa",
    hasActiveFilters: hasActiveCatalogFilters(qFilterState),
    settings: SAMPLE_SETTINGS
  });
  assert.deepEqual(catWithQ.robots, { index: false, follow: true });
  assert.equal(catWithQ.alternates, undefined);
});

test("Finding 2 & Finding 4 (BR-SEO-33): og:type product avoids conflicting meta tags, OG fallback order & dimensions", () => {
  const settingsWithDefaultOg: PublicSettings = {
    ...SAMPLE_SETTINGS,
    site: {
      ...SAMPLE_SETTINGS.site,
      defaultOgUrl: "https://assets.trahien.vn/site-default-og.jpg"
    }
  };

  // 1. ogType="product": openGraph omits `type` (no conflicting website) and metadata.other is NOT set (no name="og:type")
  const pdpMeta = buildStoreMetadata({
    title: "Ấm Văn Lộ Chu Nê | Trà Tâm Giao",
    canonicalPath: "/san-pham/am-van-lo-chu-ne",
    ogType: "product",
    ogBadge: "Chu Nê",
    ogPriceVnd: 3500000,
    settings: settingsWithDefaultOg
  });
  assert.equal(pdpMeta.other, undefined);
  assert.equal("type" in (pdpMeta.openGraph ?? {}), false);

  // 2. Fallback priority when ogImageUrl is absent on PDP/entity: dynamic /og?... wins BEFORE defaultOgUrl, with 1200x630
  const pdpImages = Array.isArray(pdpMeta.openGraph?.images) ? pdpMeta.openGraph.images : [];
  assert.equal(pdpImages.length, 1);
  const pdpImg = pdpImages[0] as { url: string; width?: number; height?: number };
  assert.match(pdpImg.url, /\/og\?/);
  assert.equal(pdpImg.width, 1200);
  assert.equal(pdpImg.height, 630);

  // 3. Explicit entity ogImageUrl wins over /og and defaultOgUrl; unknown dimensions do NOT fabricate 1200x630
  const avatarNoDims = buildStoreMetadata({
    title: "Tác giả Minh Trà",
    canonicalPath: "/tac-gia/minh-tra",
    ogType: "website",
    ogImageUrl: "https://assets.trahien.vn/avatar-square.jpg",
    ogBadge: "Tác giả",
    settings: settingsWithDefaultOg
  });
  const avatarImg = (avatarNoDims.openGraph?.images as Array<{ url: string; width?: number; height?: number }>)[0];
  assert.equal(avatarImg.url, "https://assets.trahien.vn/avatar-square.jpg");
  assert.equal(avatarImg.width, undefined);
  assert.equal(avatarImg.height, undefined);

  // 4. Explicit entity ogImageUrl WITH real dimensions preserves exact dimensions
  const avatarWithDims = buildStoreMetadata({
    title: "Tác giả Minh Trà",
    canonicalPath: "/tac-gia/minh-tra",
    ogType: "website",
    ogImageUrl: "https://assets.trahien.vn/avatar-256.jpg",
    ogImageWidth: 256,
    ogImageHeight: 256,
    ogBadge: "Tác giả",
    settings: settingsWithDefaultOg
  });
  const avatarDimImg = (avatarWithDims.openGraph?.images as Array<{ url: string; width?: number; height?: number }>)[0];
  assert.equal(avatarDimImg.url, "https://assets.trahien.vn/avatar-256.jpg");
  assert.equal(avatarDimImg.width, 256);
  assert.equal(avatarDimImg.height, 256);

  // 5. Site-level page (ogCard=false, no entity image): prefers settings.site.defaultOgUrl WITHOUT fabricated 1200x630
  const homeWithDefault = buildStoreMetadata({
    title: "Trà Tâm Giao",
    canonicalPath: "/",
    ogType: "website",
    ogCard: false,
    settings: settingsWithDefaultOg
  });
  const homeImg = (homeWithDefault.openGraph?.images as Array<{ url: string; width?: number; height?: number }>)[0];
  assert.equal(homeImg.url, "https://assets.trahien.vn/site-default-og.jpg");
  assert.equal(homeImg.width, undefined);
  assert.equal(homeImg.height, undefined);
  assert.equal((homeWithDefault.openGraph as { type?: string }).type, "website");

  // 6. Site-level page (ogCard=false) with null defaultOgUrl falls back to dynamic /og?... with 1200x630
  const homeFallback = buildStoreMetadata({
    title: "Trà Tâm Giao",
    canonicalPath: "/",
    ogType: "website",
    ogCard: false,
    settings: SAMPLE_SETTINGS
  });
  const homeFallbackImg = (homeFallback.openGraph?.images as Array<{ url: string; width?: number; height?: number }>)[0];
  assert.match(homeFallbackImg.url, /\/og\?/);
  assert.equal(homeFallbackImg.width, 1200);
  assert.equal(homeFallbackImg.height, 630);
});

test("Finding 5 (BR-SEO-03): redirect cache enforces bounded LRU, TTL expiry, and clearRedirectCache", () => {
  clearRedirectCache();
  try {
    assert.equal(getCachedRedirect("/san-pham/a", 1000).hit, false);

    // Positive & negative caching
    setCachedRedirect("/san-pham/a", "/san-pham/b", { now: 1000, ttlMs: 5000, maxEntries: 2 });
    setCachedRedirect("/san-pham/none", null, { now: 1000, ttlMs: 5000, maxEntries: 2 });
    assert.deepEqual(getCachedRedirect("/san-pham/a", 2000), { hit: true, targetPath: "/san-pham/b" });
    assert.deepEqual(getCachedRedirect("/san-pham/none", 2000), { hit: true, targetPath: null });
    assert.equal(getRedirectCacheSize(), 2);

    // Touch /san-pham/a so /san-pham/none becomes LRU, then insert /san-pham/c -> evicts /san-pham/none
    assert.equal(getCachedRedirect("/san-pham/a", 2500).hit, true);
    setCachedRedirect("/san-pham/c", "/san-pham/d", { now: 2500, ttlMs: 5000, maxEntries: 2 });
    assert.equal(getRedirectCacheSize(), 2);
    assert.equal(getCachedRedirect("/san-pham/none", 2600).hit, false);
    assert.equal(getCachedRedirect("/san-pham/a", 2600).hit, true);
    assert.equal(getCachedRedirect("/san-pham/c", 2600).hit, true);

    // TTL expiration
    assert.equal(getCachedRedirect("/san-pham/a", 6001).hit, false);

    // Clear (invoked by POST /api/revalidate on tag "redirects")
    clearRedirectCache();
    assert.equal(getRedirectCacheSize(), 0);
    assert.equal(getCachedRedirect("/san-pham/c", 2700).hit, false);
  } finally {
    clearRedirectCache();
  }
});

test("BR-SEO-70..76 JSON-LD builders emit valid ProductGroup, Product SoldOut, Organization, Breadcrumb, BlogPosting, ProfilePage", () => {
  // Multi-variant -> ProductGroup with 2 hasVariant + top-level size & Decision 1 MerchantReturnPolicy (AC-P3-11)
  const group = buildProductJsonLd(SITE_URL, MULTI_VARIANT_PRODUCT, SAMPLE_SETTINGS);
  assert.equal(group["@type"], "ProductGroup");
  assert.equal(group.productGroupID, "am-van-lo-chu-ne");
  assert.equal(group.variesBy, "https://schema.org/size");
  const variants = group.hasVariant as Array<Record<string, unknown>>;
  assert.equal(variants.length, 2);
  assert.equal(variants[0].size, "180ml");
  assert.equal(variants[1].size, "245ml");
  const firstOffer = variants[0].offers as Record<string, unknown>;
  assert.equal(firstOffer.price, "3500000");
  assert.equal(firstOffer.priceCurrency, "VND");
  assert.equal(firstOffer.availability, "https://schema.org/InStock");
  assert.equal(firstOffer.priceValidUntil, "2026-12-31");
  const returnPolicy = firstOffer.hasMerchantReturnPolicy as Record<string, unknown>;
  assert.equal(returnPolicy["@type"], "MerchantReturnPolicy");
  assert.equal(returnPolicy.applicableCountry, "VN");
  assert.equal(returnPolicy.returnPolicyCategory, "https://schema.org/MerchantReturnNotPermitted");
  assert.equal(returnPolicy.merchantReturnLink, `${SITE_URL}/trang/chinh-sach-doi-tra`);
  assert.equal("merchantReturnDays" in returnPolicy, false);
  assert.equal("returnMethod" in returnPolicy, false);
  assert.equal("returnFees" in returnPolicy, false);
  assert.equal((variants[1].offers as Record<string, unknown>).availability, "https://schema.org/OutOfStock");
  assert.equal("brand" in group, false);
  assert.equal("gtin" in group, false);

  // Multi-variant with custom non-Google Vietnamese axis -> omits variesBy (never emits raw Vietnamese or fake size)
  const customAxisProduct: StoreProductDetail = {
    ...MULTI_VARIANT_PRODUCT,
    variants: [
      {
        ...MULTI_VARIANT_PRODUCT.variants[0],
        attributes: [
          {
            code: "kieu_loc",
            name: "Kiểu lọc",
            unit: null,
            text: "Hoa mai",
            number: null,
            optionCode: null,
            optionLabel: null,
            boolean: null,
            dimensions: null,
            isVariantAxis: true
          }
        ]
      },
      {
        ...MULTI_VARIANT_PRODUCT.variants[1],
        attributes: [
          {
            code: "kieu_loc",
            name: "Kiểu lọc",
            unit: null,
            text: "Tổ ong",
            number: null,
            optionCode: null,
            optionLabel: null,
            boolean: null,
            dimensions: null,
            isVariantAxis: true
          }
        ]
      }
    ]
  };
  const customGroup = buildProductJsonLd(SITE_URL, customAxisProduct, SAMPLE_SETTINGS);
  assert.equal(customGroup["@type"], "ProductGroup");
  assert.equal("variesBy" in customGroup, false);

  // Multi-variant with color + variant-level material override + pattern -> variesBy includes all 3 Google axes
  const richAxisProduct: StoreProductDetail = {
    ...MULTI_VARIANT_PRODUCT,
    variants: [
      {
        ...MULTI_VARIANT_PRODUCT.variants[0],
        attributes: [
          { code: "mau_men", name: "Màu men", unit: null, text: null, number: null, optionCode: "do", optionLabel: "Đỏ son", boolean: null, dimensions: null, isVariantAxis: false },
          { code: "chat_lieu", name: "Chất liệu", unit: null, text: null, number: null, optionCode: "cn", optionLabel: "Chu Nê", boolean: null, dimensions: null, isVariantAxis: false },
          { code: "hoa_van", name: "Hoa văn", unit: null, text: "Khắc chữ", number: null, optionCode: null, optionLabel: null, boolean: null, dimensions: null, isVariantAxis: true }
        ]
      },
      {
        ...MULTI_VARIANT_PRODUCT.variants[1],
        attributes: [
          { code: "mau_men", name: "Màu men", unit: null, text: null, number: null, optionCode: "nau", optionLabel: "Nâu trầm", boolean: null, dimensions: null, isVariantAxis: false },
          { code: "chat_lieu", name: "Chất liệu", unit: null, text: null, number: null, optionCode: "tn", optionLabel: "Tử Nê", boolean: null, dimensions: null, isVariantAxis: false },
          { code: "hoa_van", name: "Hoa văn", unit: null, text: "Trơn", number: null, optionCode: null, optionLabel: null, boolean: null, dimensions: null, isVariantAxis: true }
        ]
      }
    ]
  };
  const richGroup = buildProductJsonLd(SITE_URL, richAxisProduct, SAMPLE_SETTINGS);
  assert.deepEqual(richGroup.variesBy, [
    "https://schema.org/color",
    "https://schema.org/material",
    "https://schema.org/pattern"
  ]);
  const richVars = richGroup.hasVariant as Array<Record<string, unknown>>;
  assert.equal(richVars[0].color, "Đỏ son");
  assert.equal(richVars[0].material, "Chu Nê");
  assert.equal(richVars[0].pattern, "Khắc chữ");
  assert.equal(richVars[1].material, "Tử Nê");

  // Single sold unique variant -> Product with SoldOut and top-level size (AC-P3-06)
  const soldProduct: StoreProductDetail = {
    ...MULTI_VARIANT_PRODUCT,
    slug: "am-doc-ban",
    variants: [{ ...MULTI_VARIANT_PRODUCT.variants[0], availability: "sold", saleEndsAt: null }]
  };
  const single = buildProductJsonLd(SITE_URL, soldProduct, SAMPLE_SETTINGS);
  assert.equal(single["@type"], "Product");
  assert.equal(single.size, "180ml");
  assert.equal((single.offers as Record<string, unknown>).availability, "https://schema.org/SoldOut");

  // 0 eligible variants -> Product WITHOUT offers (09-seo.md:166)
  const emptyVar = buildProductJsonLd(SITE_URL, { ...MULTI_VARIANT_PRODUCT, variants: [] }, SAMPLE_SETTINGS);
  assert.equal(emptyVar["@type"], "Product");
  assert.equal("offers" in emptyVar, false);
  assert.equal("aggregateRating" in emptyVar, false);
  assert.equal("review" in emptyVar, false);

  // BR-SEO-90/91: aggregateRating & review emitted ONLY when approved count >= 1
  const noReviewsGroup = buildProductJsonLd(SITE_URL, MULTI_VARIANT_PRODUCT, SAMPLE_SETTINGS, {
    aggregate: { count: 0, average: null },
    items: [],
    page: 1,
    pageSize: 10,
    totalItems: 0
  });
  assert.equal("aggregateRating" in noReviewsGroup, false);
  assert.equal("review" in noReviewsGroup, false);

  const withReviewsGroup = buildProductJsonLd(SITE_URL, MULTI_VARIANT_PRODUCT, SAMPLE_SETTINGS, {
    aggregate: { count: 2, average: 4.5 },
    items: [
      {
        id: "rev-1",
        rating: 5,
        content: "Ấm tử sa đất chu nê rót rất êm, nắp khít và giữ hương trà ô long cực kỳ tốt.",
        displayName: "Anh T.",
        verifiedPurchase: true,
        createdAt: "2026-12-08T08:00:00Z",
        media: []
      }
    ],
    page: 1,
    pageSize: 10,
    totalItems: 2
  });
  assert.deepEqual(withReviewsGroup.aggregateRating, {
    "@type": "AggregateRating",
    ratingValue: "4.5",
    reviewCount: "2",
    bestRating: "5",
    worstRating: "1"
  });
  const jsonLdReviews = withReviewsGroup.review as Array<Record<string, unknown>>;
  assert.equal(jsonLdReviews.length, 1);
  assert.equal((jsonLdReviews[0].author as Record<string, unknown>).name, "Anh T.");
  assert.equal(jsonLdReviews[0].datePublished, "2026-12-08");
  assert.equal((jsonLdReviews[0].reviewRating as Record<string, unknown>).ratingValue, "5");

  // Organization & WebSite (no SearchAction per BR-SEO-75)
  const org = buildOrganizationJsonLd(SITE_URL, SAMPLE_SETTINGS);
  assert.equal(org["@type"], "Organization");
  assert.equal(org.logo, "https://assets.trahien.vn/logo.png");
  const webSite = buildWebSiteJsonLd(SITE_URL, SAMPLE_SETTINGS);
  assert.equal(webSite["@type"], "WebSite");
  assert.equal("potentialAction" in webSite, false);

  // BreadcrumbList
  const bc = buildBreadcrumbJsonLd(SITE_URL, [
    { name: "Trang chủ", path: "/" },
    { name: "Ấm tử sa", path: "/danh-muc/am-tu-sa" }
  ]);
  assert.equal(bc["@type"], "BreadcrumbList");
  assert.equal(bc.itemListElement[1].position, 2);
  assert.equal(bc.itemListElement[1].item, `${SITE_URL}/danh-muc/am-tu-sa`);

  // BlogPosting
  const sampleArticle: StoreArticle = {
    article: {
      slug: "khai-am",
      title: "Cách khai ấm",
      excerpt: "Hướng dẫn",
      publishedAt: "2026-12-01T08:00:00Z",
      author: { name: "Minh Trà", slug: "minh-tra" },
      category: null
    },
    parts: [],
    coverUrl: "https://assets.trahien.vn/cover.webp",
    coverAlt: "Khai ấm",
    seoTitle: null,
    seoDescription: null,
    canonicalUrl: null,
    robotsNoindex: false,
    ogUrl: null,
    updatedAt: "2026-12-02T08:00:00Z",
    indexable: true,
    embeddedProducts: []
  };
  const post = buildBlogPostingJsonLd(SITE_URL, sampleArticle, SAMPLE_SETTINGS);
  assert.equal(post["@type"], "BlogPosting");
  assert.equal((post.author as Record<string, unknown>).url, `${SITE_URL}/tac-gia/minh-tra`);

  // ProfilePage
  const profile = buildProfilePageJsonLd(SITE_URL, {
    name: "Chu Bân",
    path: "/nghe-nhan/chu-ban",
    jobTitle: "Nghệ nhân"
  });
  assert.equal(profile["@type"], "ProfilePage");
  assert.equal((profile.mainEntity as Record<string, unknown>)["@type"], "Person");
});

test("BR-SEO-77 & AC-P3-09 XML sitemap index and child product image sitemap rendering", () => {
  const indexXml = renderSitemapIndexXml(SITE_URL, true);
  assert.match(indexXml, /sitemap-products\.xml/);
  assert.match(indexXml, /sitemap-landing\.xml/);
  assert.match(indexXml, /sitemap-pages\.xml/);

  const emptyIndexXml = renderSitemapIndexXml(SITE_URL, false);
  assert.doesNotMatch(emptyIndexXml, /sitemap-products\.xml/);

  const productsXml = renderChildSitemapXml(
    SITE_URL,
    "products",
    [
      {
        path: "/san-pham/am-van-lo-chu-ne",
        lastModified: "2026-12-05T08:00:00Z",
        images: [{ url: "https://assets.trahien.vn/a.webp", title: "Ấm & <Nắp>" }]
      }
    ],
    true
  );
  assert.match(productsXml, /xmlns:image="http:\/\/www\.google\.com\/schemas\/sitemap-image\/1\.1"/);
  assert.match(productsXml, /<image:loc>https:\/\/assets\.trahien\.vn\/a\.webp<\/image:loc>/);
  assert.match(productsXml, /<image:title>Ấm &amp; &lt;Nắp&gt;<\/image:title>/);

  const blockedProductsXml = renderChildSitemapXml(
    SITE_URL,
    "products",
    [{ path: "/san-pham/am-van-lo-chu-ne", lastModified: "2026-12-05T08:00:00Z", images: [] }],
    false
  );
  assert.doesNotMatch(blockedProductsXml, /am-van-lo-chu-ne/);

  // sitemap-pages.xml merges 4 static hub URLs (no fabricated lastmod) when indexable, even with empty DB pages
  const pagesEmptyDbXml = renderChildSitemapXml(SITE_URL, "pages", [], true);
  for (const hub of ["/", "/chat-lieu", "/nghe-nhan", "/kien-thuc"]) {
    assert.match(pagesEmptyDbXml, new RegExp(`<url><loc>${SITE_URL.replace(/\./g, "\\.")}${hub}</loc></url>`));
  }
  assert.doesNotMatch(pagesEmptyDbXml, /<lastmod>/);

  // Deduplicates DB entries and preserves DB lastmod on /trang/*
  const pagesWithDbXml = renderChildSitemapXml(
    SITE_URL,
    "pages",
    [
      { path: "/", lastModified: "2026-12-05T08:00:00Z", images: [] },
      { path: "/trang/chinh-sach-doi-tra", lastModified: "2026-12-05T08:00:00Z", images: [] }
    ],
    true
  );
  assert.equal((pagesWithDbXml.match(/<url>/g) ?? []).length, 5);
  assert.match(pagesWithDbXml, /\/trang\/chinh-sach-doi-tra<\/loc><lastmod>2026-12-05T08:00:00Z<\/lastmod>/);

  // SITE_INDEXABLE=false -> sitemap-pages.xml stays empty (0 <url>)
  const blockedPagesXml = renderChildSitemapXml(SITE_URL, "pages", [], false);
  assert.doesNotMatch(blockedPagesXml, /<url>/);
});

test("BR-SEO-80, BR-SEO-81, AC-P3-11, GAP-P315-01..02 Google Merchant XML feed rendering, escaping, optional tags, SITE_INDEXABLE=false, and JSON-LD parity", () => {
  const sampleFeed: StoreMerchantFeed = {
    siteIndexable: true,
    brandName: "Trà Tâm Giao & Art",
    shippingFlatFeeVnd: 35000,
    shippingFreeThresholdVnd: 2000000,
    generatedAt: "2026-12-06T10:00:00Z",
    items: [
      {
        id: "AM-CN-0001-180",
        itemGroupId: "22222222-2222-4222-8222-222222222201",
        productSlug: "am-van-lo-chu-ne",
        title: "Ấm Văn Lộ Chu Nê – 180ml",
        description: "Ấm <chu nê> & thủ công 'Nghi Hưng'.",
        path: "/san-pham/am-van-lo-chu-ne?bien-the=AM-CN-0001-180",
        imageLink: "https://assets.trahien.vn/am-1.webp",
        additionalImageLinks: ["https://assets.trahien.vn/am-2.webp"],
        availability: "in_stock",
        priceVnd: 3800000,
        salePriceVnd: 3500000,
        salePriceStartsAt: "2026-12-01T00:00:00Z",
        salePriceEndsAt: "2026-12-31T16:59:59Z",
        condition: "new",
        brand: "Trà Tâm Giao & Art",
        identifierExists: false,
        googleProductCategory: "Home & Garden > Kitchen & Dining > Teapots",
        productType: "Trà cụ > Ấm tử sa",
        shippingFeeVnd: 0,
        weightG: 320,
        material: "Chu Nê",
        size: "180ml"
      },
      {
        id: "AM-CN-0001-245",
        itemGroupId: "22222222-2222-4222-8222-222222222201",
        productSlug: "am-van-lo-chu-ne",
        title: "Ấm Văn Lộ Chu Nê – 245ml",
        description: "Ấm dung tích 245ml.",
        path: "/san-pham/am-van-lo-chu-ne?bien-the=AM-CN-0001-245",
        imageLink: "https://assets.trahien.vn/am-2.webp",
        additionalImageLinks: [],
        availability: "out_of_stock",
        priceVnd: 4200000,
        salePriceVnd: null,
        salePriceStartsAt: null,
        salePriceEndsAt: null,
        condition: "new",
        brand: "Trà Tâm Giao & Art",
        identifierExists: false,
        googleProductCategory: null,
        productType: "Trà cụ > Ấm tử sa",
        shippingFeeVnd: 0,
        weightG: null,
        material: "Chu Nê",
        size: "245ml"
      }
    ]
  };

  const xml = renderGoogleMerchantFeedXml(SITE_URL, sampleFeed, true, SAMPLE_SETTINGS);
  assert.match(xml, /^<\?xml version="1\.0" encoding="UTF-8"\?>/);
  assert.match(xml, /<rss version="2\.0" xmlns:g="http:\/\/base\.google\.com\/ns\/1\.0">/);
  assert.match(xml, /<g:id>AM-CN-0001-180<\/g:id>/);
  assert.match(xml, /<g:item_group_id>22222222-2222-4222-8222-222222222201<\/g:item_group_id>/);
  assert.match(xml, /<description>Ấm &lt;chu nê&gt; &amp; thủ công &apos;Nghi Hưng&apos;\.<\/description>/);
  assert.match(xml, /<g:price>3800000 VND<\/g:price>/);
  assert.match(xml, /<g:sale_price>3500000 VND<\/g:sale_price>/);
  assert.match(xml, /<g:sale_price_effective_date>2026-12-01T00:00:00Z\/2026-12-31T16:59:59Z<\/g:sale_price_effective_date>/);
  assert.match(xml, /<g:brand>Trà Tâm Giao &amp; Art<\/g:brand>/);
  assert.match(xml, /<g:identifier_exists>no<\/g:identifier_exists>/);
  assert.match(xml, /<g:condition>new<\/g:condition>/);
  assert.match(xml, /<g:google_product_category>Home &amp; Garden &gt; Kitchen &amp; Dining &gt; Teapots<\/g:google_product_category>/);
  assert.match(xml, /<g:shipping_weight>320 g<\/g:shipping_weight>/);

  // GAP-P315-01: item 2 has null googleProductCategory & null weightG -> kept in feed, optional tags omitted
  const itemMatches = xml.match(/<item>[\s\S]*?<\/item>/g) ?? [];
  assert.equal(itemMatches.length, 2);
  assert.match(itemMatches[1], /<g:id>AM-CN-0001-245<\/g:id>/);
  assert.doesNotMatch(itemMatches[1], /<g:google_product_category>/);
  assert.doesNotMatch(itemMatches[1], /<g:shipping_weight>/);
  assert.doesNotMatch(itemMatches[1], /<g:sale_price>/);

  // Parity with JSON-LD ProductGroup (BR-SEO-81, AC-P3-11, GAP-P315-02: 0 fake brand in JSON-LD)
  const jsonLd = buildProductJsonLd(SITE_URL, MULTI_VARIANT_PRODUCT, SAMPLE_SETTINGS);
  assert.equal(jsonLd["@type"], "ProductGroup");
  assert.equal("brand" in jsonLd, false);
  const variants = jsonLd.hasVariant as Array<Record<string, unknown>>;
  assert.equal(variants.length, sampleFeed.items.length);
  for (let i = 0; i < sampleFeed.items.length; i += 1) {
    const feedItem = sampleFeed.items[i];
    const variantLd = variants[i];
    assert.equal("brand" in variantLd, false);
    const offer = variantLd.offers as Record<string, unknown>;
    const effectiveFeedPrice = feedItem.salePriceVnd ?? feedItem.priceVnd;
    assert.equal(String(effectiveFeedPrice), offer.price);
    const expectedSchemaAvail =
      feedItem.availability === "in_stock"
        ? "https://schema.org/InStock"
        : "https://schema.org/OutOfStock";
    assert.equal(offer.availability, expectedSchemaAvail);
    const shippingDetails = offer.shippingDetails as { shippingRate: { value: string } };
    assert.equal(String(feedItem.shippingFeeVnd), shippingDetails.shippingRate.value);
  }

  // AC-P3-09: SITE_INDEXABLE=false returns valid empty RSS 2.0 with 0 <item>
  const blockedXml = renderGoogleMerchantFeedXml(SITE_URL, sampleFeed, false, SAMPLE_SETTINGS);
  assert.match(blockedXml, /<rss version="2\.0" xmlns:g="http:\/\/base\.google\.com\/ns\/1\.0">/);
  assert.match(blockedXml, /<channel>/);
  assert.doesNotMatch(blockedXml, /<item>/);
});
