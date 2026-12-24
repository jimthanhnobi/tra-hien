import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { assertFoundOrThrow, getPublicSettings, getStorePage } from "@/lib/server-api";
import { resolveBrandName, resolveSiteUrl } from "@/lib/seo/config";
import { appendBrandIfFits, buildStoreMetadata, stripHtmlToText } from "@/lib/seo/metadata";
import { buildBreadcrumbJsonLd } from "@/lib/seo/jsonld";
import { FAQ_PAGE_SLUG, parseFaq } from "@/lib/faq";
import { formatDateVn } from "@/lib/format";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { ContactDetails } from "@/components/contact-details";
import { FaqList } from "@/components/faq-list";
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
  const isContactPage = slug === "lien-he";
  const isFaqPage = slug === FAQ_PAGE_SLUG;
  const [res, settings] = await Promise.all([
    getStorePage(slug),
    isContactPage || isFaqPage ? getPublicSettings() : null
  ]);
  const page = assertFoundOrThrow(res, `trang ${slug}`, notFound);
  const faq = isFaqPage ? parseFaq(page.contentHtml) : null;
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
      {faq ? (
        <>
          <FaqList faq={faq} />
          <section className="bg-[#FAF7F1] px-5 pb-1 pt-5 sm:px-6">
            <h2 className="text-lg font-bold text-[#0A0A0A]">Chưa thấy câu trả lời?</h2>
            <p className="mt-1 text-[15px] text-[#474747]">Bạn gọi hoặc nhắn cho cửa hàng để được trả lời.</p>
            <ContactDetails settings={settings} />
          </section>
        </>
      ) : (
        <div className="rounded-none border border-[#EAEAEA] bg-white p-6 sm:p-8">
          {isContactPage ? <ContactDetails settings={settings} /> : null}
          <RichHtml html={page.contentHtml} />
        </div>
      )}
    </article>
  );
}
