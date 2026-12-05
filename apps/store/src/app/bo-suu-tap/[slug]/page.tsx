import type { Metadata } from "next";
import { notFound } from "next/navigation";
import {
  assertFoundOrThrow,
  getStoreCollection,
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
  const res = await getStoreCollection(slug);
  if (!res.data) return { title: "Bộ sưu tập không tồn tại" };
  const baseTitle = res.data.seo.title || res.data.name;
  const title = filterState.page > 1 ? `${baseTitle} – Trang ${filterState.page}` : baseTitle;
  const noindex = hasActiveCatalogFilters(filterState) || !res.data.seo.indexable;
  return {
    title,
    description: res.data.seo.description || res.data.summary || undefined,
    robots: noindex ? { index: false, follow: true } : undefined
  };
}

export default async function CollectionPage({
  params,
  searchParams
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<RawSearchParams>;
}) {
  const { slug } = await params;
  const raw = await searchParams;
  const filterState = parseCatalogSearchParams(raw);

  const [collectionRes, productsRes] = await Promise.all([
    getStoreCollection(slug),
    getStoreProducts(buildBackendProductQuery(filterState, { collection: slug }))
  ]);

  const collection = assertFoundOrThrow(collectionRes, `bộ sưu tập ${slug}`, notFound);
  const productPage = productsRes.data;
  const totalItems = toNumber(productPage?.totalItems);
  const pageSize = toNumber(productPage?.pageSize) || filterState.pageSize;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  if (filterState.page > totalPages && totalItems > 0) {
    notFound();
  }

  return (
    <div className="space-y-8">
      <div>
        <Breadcrumbs
          items={[
            { label: "Trang chủ", href: "/" },
            { label: collection.name }
          ]}
        />
        <h1 className="text-3xl font-bold text-[#1C1917]">{collection.name}</h1>
        {collection.summary ? (
          <p className="mt-2 max-w-3xl text-base text-[#57534E]">{collection.summary}</p>
        ) : null}
        {collection.descriptionHtml ? (
          <div className="mt-4 max-w-3xl">
            <RichHtml html={collection.descriptionHtml} />
          </div>
        ) : null}
      </div>

      <CatalogBrowser
        basePath={`/bo-suu-tap/${slug}`}
        filterState={filterState}
        productPage={productPage}
        hideCollectionFacet
      />

      {collection.bodyHtml ? (
        <section
          aria-label={`Giới thiệu bộ sưu tập ${collection.name}`}
          className="rounded-2xl border border-[#DFD6C8] bg-white p-6 sm:p-8"
        >
          <RichHtml html={collection.bodyHtml} />
        </section>
      ) : null}
    </div>
  );
}
