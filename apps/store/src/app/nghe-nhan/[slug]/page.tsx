import type { Metadata } from "next";
import { notFound } from "next/navigation";
import {
  assertFoundOrThrow,
  getStoreArtisan,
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
  const res = await getStoreArtisan(slug);
  if (!res.data) return { title: "Nghệ nhân không tồn tại" };
  const noindex = hasActiveCatalogFilters(filterState) || !res.data.seo.indexable;
  return {
    title: res.data.seo.title || `Nghệ nhân ${res.data.name}`,
    description: res.data.seo.description || res.data.summary || undefined,
    robots: noindex ? { index: false, follow: true } : undefined
  };
}

export default async function ArtisanDetailPage({
  params,
  searchParams
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<RawSearchParams>;
}) {
  const { slug } = await params;
  const raw = await searchParams;
  const filterState = parseCatalogSearchParams(raw);

  const [artisanRes, productsRes] = await Promise.all([
    getStoreArtisan(slug),
    getStoreProducts(buildBackendProductQuery(filterState, { artisan: slug }))
  ]);

  const artisan = assertFoundOrThrow(artisanRes, `nghệ nhân ${slug}`, notFound);

  return (
    <div className="space-y-8">
      <div>
        <Breadcrumbs
          items={[
            { label: "Trang chủ", href: "/" },
            { label: "Nghệ nhân", href: "/nghe-nhan" },
            { label: artisan.name }
          ]}
        />
        <div className="flex flex-col gap-6 rounded-2xl border border-[#DFD6C8] bg-white p-6 sm:flex-row sm:items-center">
          {artisan.image?.url ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={artisan.image.url}
              alt={artisan.image.alt || artisan.name}
              width={toNumber(artisan.image.width) || 128}
              height={toNumber(artisan.image.height) || 128}
              className="h-28 w-28 shrink-0 rounded-full object-cover"
            />
          ) : null}
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-[#7C2D12]">
              Nghệ nhân chế tác
            </p>
            <h1 className="mt-1 text-3xl font-bold text-[#1C1917]">{artisan.name}</h1>
            {artisan.summary ? (
              <p className="mt-2 max-w-3xl text-base text-[#57534E]">{artisan.summary}</p>
            ) : null}
          </div>
        </div>
      </div>

      <CatalogBrowser
        basePath={`/nghe-nhan/${slug}`}
        filterState={filterState}
        productPage={productsRes.data}
        hideArtisanFacet
      />

      {artisan.descriptionHtml || artisan.bodyHtml ? (
        <section
          aria-label={`Tiểu sử nghệ nhân ${artisan.name}`}
          className="rounded-2xl border border-[#DFD6C8] bg-white p-6 sm:p-8"
        >
          <RichHtml html={artisan.descriptionHtml || artisan.bodyHtml} />
        </section>
      ) : null}
    </div>
  );
}
