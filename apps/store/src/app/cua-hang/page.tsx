import type { Metadata } from "next";
import { notFound } from "next/navigation";
import {
  assertFoundOrThrow,
  assertUpstreamAvailable,
  getPublicSettings,
  getStoreProducts,
  hasVisibleStoreProducts
} from "@/lib/server-api";
import {
  buildBackendProductQuery,
  hasActiveCatalogFilters,
  parseCatalogSearchParams,
  type RawSearchParams
} from "@/lib/catalog-query";
import { resolveBrandName, resolveSiteUrl } from "@/lib/seo/config";
import { appendBrandIfFits, buildStoreMetadata } from "@/lib/seo/metadata";
import { buildBreadcrumbJsonLd } from "@/lib/seo/jsonld";
import { toNumber } from "@/lib/format";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { CatalogBrowser } from "@/components/catalog-browser";
import { JsonLdScript } from "@/components/json-ld";

export const dynamic = "force-dynamic";

function parseFilterState(raw: RawSearchParams) {
  return { ...parseCatalogSearchParams(raw), q: undefined };
}

export async function generateMetadata({
  searchParams
}: {
  searchParams: Promise<RawSearchParams>;
}): Promise<Metadata> {
  const filterState = parseFilterState(await searchParams);
  const [settings, hasProducts] = await Promise.all([
    getPublicSettings(),
    hasVisibleStoreProducts()
  ]);
  const brand = resolveBrandName(settings);
  return buildStoreMetadata({
    title: appendBrandIfFits("Cửa hàng ấm tử sa, trà cụ", brand, 60),
    description: `Toàn bộ ấm tử sa và trà cụ tại ${brand}. Lọc theo giá, chất liệu, dung tích để chọn món hợp ý.`,
    canonicalPath: "/cua-hang",
    page: filterState.page,
    hasActiveFilters: hasActiveCatalogFilters(filterState),
    entityIndexable: hasProducts,
    ogType: "website",
    ogBadge: "Cửa hàng",
    settings
  });
}

export default async function ShopPage({
  searchParams
}: {
  searchParams: Promise<RawSearchParams>;
}) {
  const filterState = parseFilterState(await searchParams);
  const filtered = hasActiveCatalogFilters(filterState);
  const productsRes = await getStoreProducts(buildBackendProductQuery(filterState));
  // Máy chủ lỗi thì trả 5xx, có lọc hay không: không đưa khách và Google một trang rỗng mã 200.
  assertUpstreamAvailable(productsRes, "cửa hàng");
  const productPage = filtered
    ? productsRes.data
    : assertFoundOrThrow(productsRes, "cửa hàng", notFound);

  if (productPage) {
    const pageSize = toNumber(productPage.pageSize) || filterState.pageSize;
    const totalPages = Math.max(1, Math.ceil(toNumber(productPage.totalItems) / pageSize));
    if (filterState.page > totalPages) notFound();
  }

  const breadcrumbJsonLd = buildBreadcrumbJsonLd(resolveSiteUrl(), [
    { name: "Trang chủ", path: "/" },
    { name: "Cửa hàng", path: "/cua-hang" }
  ]);

  return (
    <div className="space-y-6">
      <JsonLdScript id="jsonld-breadcrumb" data={breadcrumbJsonLd} />
      <div className="border-b border-[#EAEAEA] pb-5">
        <Breadcrumbs items={[{ label: "Trang chủ", href: "/" }, { label: "Cửa hàng" }]} />
        <h1 className="text-2xl font-bold text-[var(--primary)] sm:text-3xl">Cửa hàng</h1>
      </div>

      <CatalogBrowser
        basePath="/cua-hang"
        filterState={filterState}
        productPage={productPage}
        listName="Cửa hàng"
      />
    </div>
  );
}
