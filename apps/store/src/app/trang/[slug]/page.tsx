import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { assertFoundOrThrow, getPublicSettings, getStorePage } from "@/lib/server-api";
import { resolveBrandName, resolveSiteUrl } from "@/lib/seo/config";
import { appendBrandIfFits, buildStoreMetadata, stripHtmlToText } from "@/lib/seo/metadata";
import { buildBreadcrumbJsonLd } from "@/lib/seo/jsonld";
import { formatDateVn } from "@/lib/format";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { JsonLdScript } from "@/components/json-ld";
import { RichHtml } from "@/components/rich-html";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const [res, settings] = await Promise.all([
    getStorePage(slug),
    getPublicSettings()
  ]);
  if (!res.data) return { title: "Trang không tồn tại", robots: { index: false, follow: false } };
  const brand = resolveBrandName(settings);
  return buildStoreMetadata({
    title: res.data.seoTitle?.trim() || appendBrandIfFits(res.data.title, brand, 60),
    description: res.data.seoDescription || stripHtmlToText(res.data.contentHtml),
    canonicalPath: `/trang/${slug}`,
    ogType: "website",
    ogBadge: brand,
    settings
  });
}

export default async function StaticContentPage({
  params
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const res = await getStorePage(slug);
  const page = assertFoundOrThrow(res, `trang ${slug}`, notFound);
  const breadcrumbJsonLd = buildBreadcrumbJsonLd(resolveSiteUrl(), [
    { name: "Trang chủ", path: "/" },
    { name: page.title, path: `/trang/${slug}` }
  ]);

  return (
    <article className="mx-auto max-w-3xl space-y-6">
      <JsonLdScript id="jsonld-breadcrumb" data={breadcrumbJsonLd} />
      <Breadcrumbs
        items={[
          { label: "Trang chủ", href: "/" },
          { label: page.title }
        ]}
      />
      <header className="border-b border-[#EAEAEA] pb-4">
        <h1 className="text-2xl font-bold text-[#0A0A0A] sm:text-3xl">{page.title}</h1>
        {page.updatedAt ? (
          <p className="mt-2 text-xs text-[#474747]">
            Cập nhật lần cuối: <time dateTime={page.updatedAt}>{formatDateVn(page.updatedAt)}</time>
          </p>
        ) : null}
      </header>
      <div className="rounded-none border border-[#EAEAEA] bg-white p-6 sm:p-8">
        <RichHtml html={page.contentHtml} />
      </div>
    </article>
  );
}
