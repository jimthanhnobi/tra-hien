import type { Metadata } from "next";
import { notFound } from "next/navigation";
import {
  assertFoundOrThrow,
  getStoreLandingPages,
  getStoreMaterial,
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
  const res = await getStoreMaterial(slug);
  if (!res.data) return { title: "Chất liệu không tồn tại" };
  const noindex = hasActiveCatalogFilters(filterState) || !res.data.seo.indexable;
  return {
    title: res.data.seo.title || res.data.name,
    description: res.data.seo.description || res.data.summary || undefined,
    robots: noindex ? { index: false, follow: true } : undefined
  };
}

export default async function MaterialDetailPage({
  params,
  searchParams
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<RawSearchParams>;
}) {
  const { slug } = await params;
  const raw = await searchParams;
  const filterState = parseCatalogSearchParams(raw);

  const [materialRes, productsRes, landingsRes] = await Promise.all([
    getStoreMaterial(slug),
    getStoreProducts(buildBackendProductQuery(filterState, { material: slug })),
    getStoreLandingPages({ material: slug, pageSize: 12 })
  ]);

  const material = assertFoundOrThrow(materialRes, `chất liệu ${slug}`, notFound);
  const relatedLandings = (landingsRes.data?.items ?? []).filter((lp) => lp.indexable);

  return (
    <div className="space-y-8">
      <div>
        <Breadcrumbs
          items={[
            { label: "Trang chủ", href: "/" },
            { label: "Chất liệu", href: "/chat-lieu" },
            { label: material.name }
          ]}
        />
        <div className="grid gap-6 rounded-2xl border border-[#DFD6C8] bg-white p-6 md:grid-cols-[1fr_280px] md:items-center">
          <div>
            <h1 className="text-3xl font-bold text-[#1C1917]">{material.name}</h1>
            {material.summary ? (
              <p className="mt-2 text-base text-[#57534E]">{material.summary}</p>
            ) : null}
          </div>
          {material.image?.url ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={material.image.url}
              alt={material.image.alt || material.name}
              width={toNumber(material.image.width) || 400}
              height={toNumber(material.image.height) || 300}
              className="aspect-[4/3] w-full rounded-xl object-cover"
            />
          ) : null}
        </div>
      </div>

      <CatalogBrowser
        basePath={`/chat-lieu/${slug}`}
        filterState={filterState}
        productPage={productsRes.data}
        relatedLandings={relatedLandings}
        hideMaterialFacet
      />

      {material.descriptionHtml || material.bodyHtml ? (
        <section
          aria-label={`Thông tin chi tiết về ${material.name}`}
          className="rounded-2xl border border-[#DFD6C8] bg-white p-6 sm:p-8"
        >
          <RichHtml html={material.descriptionHtml || material.bodyHtml} />
        </section>
      ) : null}
    </div>
  );
}
