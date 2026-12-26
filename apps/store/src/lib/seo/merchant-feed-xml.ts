import { toNumber } from "@/lib/format";
import { isSiteIndexable, isSiteIndexableUnknown, resolveBrandName, resolveSiteUrl } from "@/lib/seo/config";
import { escapeXml } from "@/lib/seo/sitemap-xml";
import { outageResponse } from "@/lib/upstream-outage";
import {
  getPublicSettings,
  getStoreGoogleMerchantFeed,
  type PublicSettings,
  type StoreMerchantFeed
} from "@/lib/server-api";

const XML_HEADER = '<?xml version="1.0" encoding="UTF-8"?>';
const FEED_UNAVAILABLE = "Merchant feed upstream unavailable.";
const GOOGLE_MERCHANT_NS = "http://base.google.com/ns/1.0";
// Strip illegal XML 1.0 control characters (keep tab 0x09, LF 0x0A, CR 0x0D).
const ILLEGAL_XML_CONTROL_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;

function safeXmlText(value: string): string {
  return escapeXml(value.replace(ILLEGAL_XML_CONTROL_RE, ""));
}

function formatMerchantIso(raw: string): string {
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) {
    return raw.trim();
  }
  return parsed.toISOString().replace(/\.\d{3}Z$/, "Z");
}

function resolveAbsoluteItemUrl(cleanOrigin: string, path: string): string {
  if (/^https?:\/\//i.test(path)) {
    return path;
  }
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  return `${cleanOrigin}${normalizedPath}`;
}

/**
 * BR-SEO-80, BR-SEO-81, GAP-P315-01..03:
 * Pure Google Merchant Center RSS 2.0 XML renderer (namespace g:).
 * - Always emits well-formed RSS 2.0; returns 0 <item> when siteIndexable=false.
 * - Omits optional tags (item_group_id, image_link, additional_image_link, sale_price,
 *   sale_price_effective_date, google_product_category, product_type, shipping_weight,
 *   material, size) when null/empty/non-positive while keeping the item in the feed.
 * - Always emits <g:brand>, <g:condition>new</g:condition>, and <g:identifier_exists>no</g:identifier_exists>.
 */
export function renderGoogleMerchantFeedXml(
  siteUrl: string,
  feed: StoreMerchantFeed | null,
  siteIndexable: boolean,
  settings?: PublicSettings | null
): string {
  const cleanOrigin = siteUrl.replace(/\/+$/, "");
  const channelBrand = feed?.brandName?.trim() || resolveBrandName(settings);
  const channelTitle = `${channelBrand} – Google Merchant Center Feed`;
  const channelDescription = `Danh mục sản phẩm chính thức từ ${channelBrand}.`;

  const effectiveIndexable = siteIndexable && (feed?.siteIndexable ?? false);
  const items = effectiveIndexable && feed?.items?.length ? feed.items : [];

  if (items.length === 0) {
    return [
      XML_HEADER,
      `<rss version="2.0" xmlns:g="${GOOGLE_MERCHANT_NS}">`,
      "  <channel>",
      `    <title>${safeXmlText(channelTitle)}</title>`,
      `    <link>${safeXmlText(cleanOrigin)}</link>`,
      `    <description>${safeXmlText(channelDescription)}</description>`,
      "  </channel>",
      "</rss>",
      ""
    ].join("\n");
  }

  const itemBlocks = items.map((item) => {
    const lines: string[] = ["    <item>"];
    lines.push(`      <g:id>${safeXmlText(item.id)}</g:id>`);
    if (item.itemGroupId?.trim()) {
      lines.push(`      <g:item_group_id>${safeXmlText(item.itemGroupId.trim())}</g:item_group_id>`);
    }
    lines.push(`      <title>${safeXmlText(item.title)}</title>`);
    lines.push(`      <description>${safeXmlText(item.description)}</description>`);
    lines.push(`      <link>${safeXmlText(resolveAbsoluteItemUrl(cleanOrigin, item.path))}</link>`);

    if (item.imageLink?.trim()) {
      lines.push(`      <g:image_link>${safeXmlText(item.imageLink.trim())}</g:image_link>`);
    }
    for (const extraImage of item.additionalImageLinks ?? []) {
      if (extraImage?.trim()) {
        lines.push(`      <g:additional_image_link>${safeXmlText(extraImage.trim())}</g:additional_image_link>`);
      }
    }

    const availability = item.availability === "in_stock" ? "in_stock" : "out_of_stock";
    lines.push(`      <g:availability>${availability}</g:availability>`);
    lines.push(`      <g:price>${toNumber(item.priceVnd)} VND</g:price>`);

    if (item.salePriceVnd !== null && item.salePriceVnd !== undefined) {
      const salePrice = toNumber(item.salePriceVnd);
      lines.push(`      <g:sale_price>${salePrice} VND</g:sale_price>`);
      if (item.salePriceStartsAt?.trim() && item.salePriceEndsAt?.trim()) {
        const effectiveDate = `${formatMerchantIso(item.salePriceStartsAt)}/${formatMerchantIso(item.salePriceEndsAt)}`;
        lines.push(`      <g:sale_price_effective_date>${safeXmlText(effectiveDate)}</g:sale_price_effective_date>`);
      }
    }

    lines.push(`      <g:condition>${safeXmlText(item.condition?.trim() || "new")}</g:condition>`);
    const itemBrand = item.brand?.trim() || channelBrand;
    lines.push(`      <g:brand>${safeXmlText(itemBrand)}</g:brand>`);
    lines.push(`      <g:identifier_exists>${item.identifierExists ? "yes" : "no"}</g:identifier_exists>`);

    if (item.googleProductCategory?.trim()) {
      lines.push(
        `      <g:google_product_category>${safeXmlText(item.googleProductCategory.trim())}</g:google_product_category>`
      );
    }
    if (item.productType?.trim()) {
      lines.push(`      <g:product_type>${safeXmlText(item.productType.trim())}</g:product_type>`);
    }

    lines.push("      <g:shipping>");
    lines.push("        <g:country>VN</g:country>");
    lines.push(`        <g:price>${toNumber(item.shippingFeeVnd)} VND</g:price>`);
    lines.push("      </g:shipping>");

    if (item.weightG !== null && item.weightG !== undefined) {
      const weight = toNumber(item.weightG);
      if (weight > 0) {
        lines.push(`      <g:shipping_weight>${weight} g</g:shipping_weight>`);
      }
    }
    if (item.material?.trim()) {
      lines.push(`      <g:material>${safeXmlText(item.material.trim())}</g:material>`);
    }
    if (item.size?.trim()) {
      lines.push(`      <g:size>${safeXmlText(item.size.trim())}</g:size>`);
    }

    lines.push("    </item>");
    return lines.join("\n");
  });

  return [
    XML_HEADER,
    `<rss version="2.0" xmlns:g="${GOOGLE_MERCHANT_NS}">`,
    "  <channel>",
    `    <title>${safeXmlText(channelTitle)}</title>`,
    `    <link>${safeXmlText(cleanOrigin)}</link>`,
    `    <description>${safeXmlText(channelDescription)}</description>`,
    ...itemBlocks,
    "  </channel>",
    "</rss>",
    ""
  ].join("\n");
}

export async function renderGoogleMerchantFeedResponse(): Promise<Response> {
  const settings = await getPublicSettings();
  if (isSiteIndexableUnknown(settings)) {
    return outageResponse(FEED_UNAVAILABLE, "text/plain; charset=utf-8");
  }
  const siteIndexable = isSiteIndexable(settings);
  const siteUrl = resolveSiteUrl();

  if (!siteIndexable) {
    const emptyXml = renderGoogleMerchantFeedXml(siteUrl, null, false, settings);
    return new Response(emptyXml, {
      status: 200,
      headers: {
        "Content-Type": "application/xml; charset=utf-8",
        "Cache-Control": "no-store"
      }
    });
  }

  const feedRes = await getStoreGoogleMerchantFeed();
  if (feedRes.unreachable || feedRes.status >= 500 || !feedRes.data) {
    return outageResponse(FEED_UNAVAILABLE, "text/plain; charset=utf-8");
  }

  const xml = renderGoogleMerchantFeedXml(siteUrl, feedRes.data, siteIndexable, settings);
  return new Response(xml, {
    status: 200,
    headers: {
      "Content-Type": "application/xml; charset=utf-8",
      "Cache-Control": "public, max-age=300, stale-while-revalidate=3600"
    }
  });
}
