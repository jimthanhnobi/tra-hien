import type { Metadata } from "next";
import { notFound } from "next/navigation";
import {
  assertFoundOrThrow,
  getStoreLandingPage,
  getStoreProducts
} from "@/lib/server-api";
import {
  buildBackendProductQuery,
  hasActiveCatalogFilters,
  parseCatalogSearchParams,
  type RawSearchParams
} from "@/lib/catalog-query";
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
  const res = await getStoreLandingPage(slug);
  if (!res.data) return { title: "Chủ đề không tồn tại" };
  const landing = res.data;
  const noindex =
    hasActiveCatalogFilters(filterState) || !landing.indexable || landing.robotsNoindex;
  return {
    title: landing.seo.title || landing.title,
    description: landing.seo.description || undefined,
    robots: noindex ? { index: false, follow: true } : undefined
  };
}

export default async function LandingTopicPage({
  params,
  searchParams
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<RawSearchParams>;
}) {
  const { slug } = await params;
  const raw = await searchParams;
  const filterState = parseCatalogSearchParams(raw);

  const [landingRes, productsRes] = await Promise.all([
    getStoreLandingPage(slug),
    getStoreProducts(buildBackendProductQuery(filterState, { landing: slug }))
  ]);

  const landing = assertFoundOrThrow(landingRes, `chủ đề ${slug}`, notFound);

  return (
    <div className="space-y-8">
      <div>
        <Breadcrumbs
          items={[
            { label: "Trang chủ", href: "/" },
            { label: landing.h1 || landing.title }
          ]}
        />
        <h1 className="text-3xl font-bold text-[#1C1917]">{landing.h1 || landing.title}</h1>
        <div className="mt-4 max-w-3xl">
          <RichHtml html={landing.introHtml} />
        </div>
      </div>

      <CatalogBrowser
        basePath={`/chu-de/${slug}`}
        filterState={filterState}
        productPage={productsRes.data}
      />

      {landing.bodyHtml ? (
        <section
          aria-label={`Nội dung chuyên sâu về ${landing.title}`}
          className="rounded-2xl border border-[#DFD6C8] bg-white p-6 sm:p-8"
        >
          <RichHtml html={landing.bodyHtml} />
        </section>
      ) : null}
    </div>
  );
}
