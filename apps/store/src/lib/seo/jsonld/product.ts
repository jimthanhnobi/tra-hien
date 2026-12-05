import type { PublicSettings, StoreProductDetail, StoreVariant } from "@/lib/server-api";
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
  const returnDays = settings?.returnsWindowDays ? toNumber(settings.returnsWindowDays) : 7;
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
      returnPolicyCategory: "https://schema.org/MerchantReturnFiniteReturnWindow" as const,
      merchantReturnDays: returnDays,
      returnMethod: "https://schema.org/ReturnByMail" as const,
      returnFees: "https://schema.org/FreeReturn" as const
    },
    seller: {
      "@type": "Organization" as const,
      name: brandName,
      url: cleanOrigin
    }
  };
}

function resolveVariesBy(variants: StoreVariant[]): string[] {
  const axes = new Set<string>();
  for (const variant of variants) {
    for (const attr of variant.attributes) {
      if (attr.isVariantAxis || attr.code === "capacity_ml" || attr.code === "capacity") {
        if (attr.code === "capacity_ml" || attr.code === "capacity" || attr.code === "size") {
          axes.add("https://schema.org/size");
        } else if (attr.code === "color" || attr.code === "mau_sac") {
          axes.add("https://schema.org/color");
        } else if (attr.code === "material") {
          axes.add("https://schema.org/material");
        } else {
          axes.add(attr.name);
        }
      }
    }
  }
  if (axes.size === 0) {
    axes.add("https://schema.org/size");
  }
  return Array.from(axes);
}

/**
 * BR-SEO-71, AC-P3-06, AC-P3-11:
 * - 0 variants: Product without Offer (never invents variant/price/SKU).
 * - 1 variant: Product with single Offer matching displayed effective price & availability.
 * - >1 variants: ProductGroup with productGroupID, variesBy, and hasVariant[Product + Offer].
 * - Never emits fake brand, gtin, or aggregateRating.
 */
export function buildProductJsonLd(
  siteUrl: string,
  product: StoreProductDetail,
  settings?: PublicSettings | null
): Record<string, unknown> {
  const cleanOrigin = siteUrl.replace(/\/+$/, "");
  const productUrl = `${cleanOrigin}/san-pham/${product.slug}`;
  const description = trimWordsToLimit(
    product.seo.description || product.shortDescription || stripHtmlToText(product.descriptionHtml),
    300
  );
  const allImages = product.images.map((item) => item.image.url).filter(Boolean);
  const productProperties = buildAdditionalProperties(product.attributes);

  if (product.variants.length === 0) {
    return {
      "@context": "https://schema.org",
      "@type": "Product",
      name: product.name,
      url: productUrl,
      ...(description ? { description } : {}),
      ...(allImages.length > 0 ? { image: allImages } : {}),
      ...(product.material?.name ? { material: product.material.name } : {}),
      ...(productProperties.length > 0 ? { additionalProperty: productProperties } : {})
    };
  }

  if (product.variants.length === 1) {
    const variant = product.variants[0];
    const combinedProps = buildAdditionalProperties([...product.attributes, ...variant.attributes]);
    return {
      "@context": "https://schema.org",
      "@type": "Product",
      name: product.name,
      url: productUrl,
      sku: variant.sku,
      ...(description ? { description } : {}),
      ...(allImages.length > 0 ? { image: allImages } : {}),
      ...(product.material?.name ? { material: product.material.name } : {}),
      ...(combinedProps.length > 0 ? { additionalProperty: combinedProps } : {}),
      offers: buildOfferJsonLd(cleanOrigin, product.slug, variant, false, settings)
    };
  }

  const variesBy = resolveVariesBy(product.variants);
  const hasVariant = product.variants.map((variant) => {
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
      ...(product.material?.name ? { material: product.material.name } : {}),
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
    ...(product.material?.name ? { material: product.material.name } : {}),
    variesBy: variesBy.length === 1 ? variesBy[0] : variesBy,
    hasVariant
  };
}
