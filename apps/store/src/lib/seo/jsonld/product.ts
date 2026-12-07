import type {
  PublicSettings,
  StoreProductDetail,
  StoreProductReviewsView,
  StoreVariant
} from "@/lib/server-api";
import { resolveBrandName } from "@/lib/seo/config";
import { stripHtmlToText, trimWordsToLimit } from "@/lib/seo/metadata";
import { formatAttributeValue, toNumber } from "@/lib/format";

export type SchemaAvailability =
  | "https://schema.org/InStock"
  | "https://schema.org/OutOfStock"
  | "https://schema.org/SoldOut";

export function mapSchemaAvailability(availability: string): SchemaAvailability {
  if (availability === "in_stock") return "https://schema.org/InStock";
  if (availability === "sold") return "https://schema.org/SoldOut";
  return "https://schema.org/OutOfStock";
}

function buildAdditionalProperties(
  attrs: StoreProductDetail["attributes"]
): Array<{ "@type": "PropertyValue"; name: string; value: string; unitText?: string }> {
  const result: Array<{ "@type": "PropertyValue"; name: string; value: string; unitText?: string }> = [];
  for (const attr of attrs) {
    const formatted = formatAttributeValue(attr);
    if (!formatted || formatted === "—") continue;
    result.push({
      "@type": "PropertyValue",
      name: attr.name,
      value: formatted,
      ...(attr.unit ? { unitText: attr.unit } : {})
    });
  }
  return result;
}

function buildOfferJsonLd(
  siteUrl: string,
  productSlug: string,
  variant: StoreVariant,
  isMultiVariant: boolean,
  settings?: PublicSettings | null
) {
  const cleanOrigin = siteUrl.replace(/\/+$/, "");
  const effectivePrice = toNumber(variant.price.effectivePriceVnd);
  const flatFee = settings ? toNumber(settings.shippingFlatFeeVnd) : 30000;
  const freeThreshold =
    settings?.shippingFreeThresholdVnd !== null && settings?.shippingFreeThresholdVnd !== undefined
      ? toNumber(settings.shippingFreeThresholdVnd)
      : null;
  const shippingFee = freeThreshold !== null && effectivePrice >= freeThreshold ? 0 : flatFee;

  const handlingMin = settings?.seo?.handlingDays ? toNumber(settings.seo.handlingDays.min) : 0;
  const handlingMax = settings?.seo?.handlingDays ? toNumber(settings.seo.handlingDays.max) : 1;
  const transitMin = settings?.seo?.transitDays ? toNumber(settings.seo.transitDays.min) : 1;
  const transitMax = settings?.seo?.transitDays ? toNumber(settings.seo.transitDays.max) : 5;
  const brandName = resolveBrandName(settings);

  const offerUrl = isMultiVariant
    ? `${cleanOrigin}/san-pham/${productSlug}?bien-the=${encodeURIComponent(variant.sku)}`
    : `${cleanOrigin}/san-pham/${productSlug}`;

  const priceValidUntil = variant.saleEndsAt
    ? variant.saleEndsAt.slice(0, 10)
    : undefined;

  return {
    "@type": "Offer" as const,
    url: offerUrl,
    price: String(effectivePrice),
    priceCurrency: "VND" as const,
    availability: mapSchemaAvailability(variant.availability),
    itemCondition: "https://schema.org/NewCondition" as const,
    ...(priceValidUntil ? { priceValidUntil } : {}),
    shippingDetails: {
      "@type": "OfferShippingDetails" as const,
      shippingRate: {
        "@type": "MonetaryAmount" as const,
        value: String(shippingFee),
        currency: "VND" as const
      },
      shippingDestination: {
        "@type": "DefinedRegion" as const,
        addressCountry: "VN" as const
      },
      deliveryTime: {
        "@type": "ShippingDeliveryTime" as const,
        handlingTime: {
          "@type": "QuantitativeValue" as const,
          minValue: handlingMin,
          maxValue: handlingMax,
          unitCode: "DAY" as const
        },
        transitTime: {
          "@type": "QuantitativeValue" as const,
          minValue: transitMin,
          maxValue: transitMax,
          unitCode: "DAY" as const
        }
      }
    },
    hasMerchantReturnPolicy: {
      "@type": "MerchantReturnPolicy" as const,
      applicableCountry: "VN" as const,
      returnPolicyCategory: "https://schema.org/MerchantReturnNotPermitted" as const,
      merchantReturnLink: `${cleanOrigin}/trang/chinh-sach-doi-tra`
    },
    seller: {
      "@type": "Organization" as const,
      name: brandName,
      url: cleanOrigin
    }
  };
}

const SIZE_CODES = new Set(["capacity_ml", "capacity_g", "capacity", "size", "kich_thuoc", "set_size"]);
const COLOR_CODES = new Set(["color", "mau_sac", "clay_color", "glaze_color", "mau_men", "mau_dat"]);
const MATERIAL_CODES = new Set(["material", "chat_lieu"]);
const PATTERN_CODES = new Set(["pattern", "hoa_van", "kieu_dang"]);

export type VariantSchemaProps = {
  size?: string;
  color?: string;
  material?: string;
  pattern?: string;
  axisFlags: {
    size: boolean;
    color: boolean;
    material: boolean;
    pattern: boolean;
  };
};

function extractTextAttr(attr: StoreVariant["attributes"][number]): string | undefined {
  const value = attr.optionLabel?.trim() || attr.text?.trim() || "";
  return value || undefined;
}

function extractSizeAttr(attr: StoreVariant["attributes"][number]): string | undefined {
  const rawNumber = attr.number;
  if (rawNumber !== null && rawNumber !== undefined && String(rawNumber).trim() !== "") {
    const parsed = toNumber(rawNumber);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      return undefined;
    }
    const defaultUnit =
      attr.code === "capacity_ml" || attr.code === "capacity"
        ? "ml"
        : attr.code === "capacity_g"
          ? "g"
          : "";
    const unit = attr.unit?.trim() || defaultUnit;
    return `${parsed}${unit}`;
  }
  return extractTextAttr(attr);
}

export function extractVariantSchemaProps(variant: StoreVariant): VariantSchemaProps {
  let size: string | undefined;
  let color: string | undefined;
  let material: string | undefined;
  let pattern: string | undefined;
  const axisFlags = { size: false, color: false, material: false, pattern: false };

  for (const attr of variant.attributes) {
    const code = attr.code.trim().toLowerCase();
    if (SIZE_CODES.has(code)) {
      const value = extractSizeAttr(attr);
      if (value) {
        size ??= value;
        if (attr.isVariantAxis) axisFlags.size = true;
      }
    } else if (COLOR_CODES.has(code)) {
      const value = extractTextAttr(attr);
      if (value) {
        color ??= value;
        if (attr.isVariantAxis) axisFlags.color = true;
      }
    } else if (MATERIAL_CODES.has(code)) {
      const value = extractTextAttr(attr);
      if (value) {
        material ??= value;
        if (attr.isVariantAxis) axisFlags.material = true;
      }
    } else if (PATTERN_CODES.has(code)) {
      const value = extractTextAttr(attr);
      if (value) {
        pattern ??= value;
        if (attr.isVariantAxis) axisFlags.pattern = true;
      }
    }
  }

  return {
    ...(size ? { size } : {}),
    ...(color ? { color } : {}),
    ...(material ? { material } : {}),
    ...(pattern ? { pattern } : {}),
    axisFlags
  };
}

function resolveVariesBy(
  variantPropsList: Array<VariantSchemaProps & { resolvedMaterial?: string }>
): string[] {
  const specs: Array<{
    key: "size" | "color" | "material" | "pattern";
    schemaUrl: string;
    getValue: (item: VariantSchemaProps & { resolvedMaterial?: string }) => string | undefined;
  }> = [
    { key: "size", schemaUrl: "https://schema.org/size", getValue: (item) => item.size },
    { key: "color", schemaUrl: "https://schema.org/color", getValue: (item) => item.color },
    {
      key: "material",
      schemaUrl: "https://schema.org/material",
      getValue: (item) => item.resolvedMaterial
    },
    { key: "pattern", schemaUrl: "https://schema.org/pattern", getValue: (item) => item.pattern }
  ];

  const axes: string[] = [];
  for (const spec of specs) {
    const presentValues = new Set<string>();
    let hasVariantAxis = false;
    for (const item of variantPropsList) {
      const val = spec.getValue(item);
      if (val) {
        presentValues.add(val);
      }
      if (item.axisFlags[spec.key]) {
        hasVariantAxis = true;
      }
    }
    if (presentValues.size > 0 && (hasVariantAxis || presentValues.size >= 2)) {
      axes.push(spec.schemaUrl);
    }
  }
  return axes;
}

function buildReviewsJsonLd(reviews?: StoreProductReviewsView | null): {
  aggregateRating?: Record<string, unknown>;
  review?: Array<Record<string, unknown>>;
} {
  if (!reviews) return {};
  const count = toNumber(reviews.aggregate.count);
  if (count < 1 || reviews.aggregate.average == null) return {};
  const average = toNumber(reviews.aggregate.average);
  if (!Number.isFinite(average) || average < 1 || average > 5) return {};

  const aggregateRating = {
    "@type": "AggregateRating" as const,
    ratingValue: String(Number(average.toFixed(2))),
    reviewCount: String(count),
    bestRating: "5",
    worstRating: "1"
  };

  const reviewList = reviews.items.map((item) => ({
    "@type": "Review" as const,
    author: {
      "@type": "Person" as const,
      name: item.displayName
    },
    datePublished: item.createdAt.slice(0, 10),
    reviewBody: item.content,
    reviewRating: {
      "@type": "Rating" as const,
      ratingValue: String(toNumber(item.rating)),
      bestRating: "5",
      worstRating: "1"
    }
  }));

  return {
    aggregateRating,
    ...(reviewList.length > 0 ? { review: reviewList } : {})
  };
}

/**
 * BR-SEO-71, BR-SEO-91, AC-P3-06, AC-P3-11:
 * - 0 variants: Product without Offer (never invents variant/price/SKU).
 * - 1 variant: Product with single Offer matching displayed effective price & availability.
 * - >1 variants: ProductGroup with productGroupID, variesBy (Google-supported axes only), and hasVariant[Product + Offer].
 * - Never emits fake brand, gtin, or aggregateRating. Emits aggregateRating & review[] ONLY when approved count >= 1.
 */
export function buildProductJsonLd(
  siteUrl: string,
  product: StoreProductDetail,
  settings?: PublicSettings | null,
  reviews?: StoreProductReviewsView | null
): Record<string, unknown> {
  const cleanOrigin = siteUrl.replace(/\/+$/, "");
  const productUrl = `${cleanOrigin}/san-pham/${product.slug}`;
  const description = trimWordsToLimit(
    product.seo.description || product.shortDescription || stripHtmlToText(product.descriptionHtml),
    300
  );
  const allImages = product.images.map((item) => item.image.url).filter(Boolean);
  const productProperties = buildAdditionalProperties(product.attributes);
  const productMaterial = product.material?.name?.trim() || undefined;
  const reviewFields = buildReviewsJsonLd(reviews);

  if (product.variants.length === 0) {
    return {
      "@context": "https://schema.org",
      "@type": "Product",
      name: product.name,
      url: productUrl,
      ...(description ? { description } : {}),
      ...(allImages.length > 0 ? { image: allImages } : {}),
      ...(productMaterial ? { material: productMaterial } : {}),
      ...(productProperties.length > 0 ? { additionalProperty: productProperties } : {}),
      ...reviewFields
    };
  }

  if (product.variants.length === 1) {
    const variant = product.variants[0];
    const schemaProps = extractVariantSchemaProps(variant);
    const resolvedMaterial = schemaProps.material ?? productMaterial;
    const combinedProps = buildAdditionalProperties([...product.attributes, ...variant.attributes]);
    return {
      "@context": "https://schema.org",
      "@type": "Product",
      name: product.name,
      url: productUrl,
      sku: variant.sku,
      ...(description ? { description } : {}),
      ...(allImages.length > 0 ? { image: allImages } : {}),
      ...(schemaProps.size ? { size: schemaProps.size } : {}),
      ...(schemaProps.color ? { color: schemaProps.color } : {}),
      ...(resolvedMaterial ? { material: resolvedMaterial } : {}),
      ...(schemaProps.pattern ? { pattern: schemaProps.pattern } : {}),
      ...(combinedProps.length > 0 ? { additionalProperty: combinedProps } : {}),
      offers: buildOfferJsonLd(cleanOrigin, product.slug, variant, false, settings),
      ...reviewFields
    };
  }

  const variantEntries = product.variants.map((variant) => {
    const schemaProps = extractVariantSchemaProps(variant);
    const resolvedMaterial = schemaProps.material ?? productMaterial;
    return { variant, schemaProps, resolvedMaterial };
  });

  const variesBy = resolveVariesBy(
    variantEntries.map(({ schemaProps, resolvedMaterial }) => ({
      ...schemaProps,
      resolvedMaterial
    }))
  );

  const hasVariant = variantEntries.map(({ variant, schemaProps, resolvedMaterial }) => {
    const variantImages = product.images
      .filter((img) => img.variantId === variant.id)
      .map((img) => img.image.url);
    const imagesForVariant = variantImages.length > 0 ? variantImages : allImages;
    const variantProps = buildAdditionalProperties([...product.attributes, ...variant.attributes]);
    const variantTitle = variant.name ? `${product.name} – ${variant.name}` : product.name;
    return {
      "@type": "Product",
      name: variantTitle,
      sku: variant.sku,
      url: `${productUrl}?bien-the=${encodeURIComponent(variant.sku)}`,
      ...(description ? { description } : {}),
      ...(imagesForVariant.length > 0 ? { image: imagesForVariant } : {}),
      ...(schemaProps.size ? { size: schemaProps.size } : {}),
      ...(schemaProps.color ? { color: schemaProps.color } : {}),
      ...(resolvedMaterial ? { material: resolvedMaterial } : {}),
      ...(schemaProps.pattern ? { pattern: schemaProps.pattern } : {}),
      ...(variantProps.length > 0 ? { additionalProperty: variantProps } : {}),
      offers: buildOfferJsonLd(cleanOrigin, product.slug, variant, true, settings)
    };
  });

  return {
    "@context": "https://schema.org",
    "@type": "ProductGroup",
    productGroupID: product.slug,
    name: product.name,
    url: productUrl,
    ...(description ? { description } : {}),
    ...(allImages.length > 0 ? { image: allImages } : {}),
    ...(productMaterial ? { material: productMaterial } : {}),
    ...(variesBy.length > 0 ? { variesBy: variesBy.length === 1 ? variesBy[0] : variesBy } : {}),
    hasVariant,
    ...reviewFields
  };
}
