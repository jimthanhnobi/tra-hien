import type { Metadata } from "next";
import { notFound } from "next/navigation";
import {
  assertFoundOrThrow,
  getStoreCategory,
  getStoreLandingPages,
  getStoreProducts
} from "@/lib/server-api";
import {
  buildBackendProductQuery,
  hasActiveCatalogFilters,
  parseCatalogSearchParams,
  type RawSearchParams
} from "@/lib/catalog-query";
import { toNumber } from "@/lib/format";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { CatalogBrowser } from "@/components/catalog-browser";
import { RichHtml } from "@/components/rich-html";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
  searchParams
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<RawSearchParams>;
}): Promise<Metadata> {
  const { slug } = await params;
  const raw = await searchParams;
  const filterState = parseCatalogSearchParams(raw);
  const res = await getStoreCategory(slug);
  if (!res.data) return { title: "Danh mục không tồn tại" };
  const baseTitle = res.data.seo.title || res.data.name;
  const title = filterState.page > 1 ? `${baseTitle} – Trang ${filterState.page}` : baseTitle;
  const noindex = hasActiveCatalogFilters(filterState) || !res.data.seo.indexable;
  return {
    title,
    description: res.data.seo.description || res.data.summary || undefined,
    robots: noindex ? { index: false, follow: true } : undefined
  };
}

export default async function CategoryPage({
  params,
  searchParams
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<RawSearchParams>;
}) {
  const { slug } = await params;
  const raw = await searchParams;
  const filterState = parseCatalogSearchParams(raw);

  const [categoryRes, productsRes, landingsRes] = await Promise.all([
    getStoreCategory(slug),
    getStoreProducts(buildBackendProductQuery(filterState, { category: slug })),
    getStoreLandingPages({ category: slug, pageSize: 12 })
  ]);

  const category = assertFoundOrThrow(categoryRes, `danh mục ${slug}`, notFound);
  const productPage = productsRes.data;
  const totalItems = toNumber(productPage?.totalItems);
  const pageSize = toNumber(productPage?.pageSize) || filterState.pageSize;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  if (filterState.page > totalPages && totalItems > 0) {
    notFound();
  }

  const relatedLandings = (landingsRes.data?.items ?? []).filter((lp) => lp.indexable);

  return (
    <div className="space-y-8">
      <div>
        <Breadcrumbs
          items={[
            { label: "Trang chủ", href: "/" },
            { label: category.name }
          ]}
        />
        <h1 className="text-3xl font-bold text-[#1C1917]">{category.name}</h1>
        {category.summary ? (
          <p className="mt-2 max-w-3xl text-base text-[#57534E]">{category.summary}</p>
        ) : null}
        {category.descriptionHtml ? (
          <div className="mt-4 max-w-3xl">
            <RichHtml html={category.descriptionHtml} />
          </div>
        ) : null}
      </div>

      <CatalogBrowser
        basePath={`/danh-muc/${slug}`}
        filterState={filterState}
        productPage={productPage}
        relatedLandings={relatedLandings}
        hideCategoryFacet
      />

      {category.bodyHtml ? (
        <section
          aria-label={`Hướng dẫn chọn ${category.name}`}
          className="rounded-2xl border border-[#DFD6C8] bg-white p-6 sm:p-8"
        >
          <RichHtml html={category.bodyHtml} />
        </section>
      ) : null}
    </div>
  );
}
