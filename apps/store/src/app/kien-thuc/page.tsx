import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getPublicSettings, getStoreArticles } from "@/lib/server-api";
import { resolveBrandName, resolveSiteUrl } from "@/lib/seo/config";
import { appendBrandIfFits, buildStoreMetadata } from "@/lib/seo/metadata";
import { buildBreadcrumbJsonLd } from "@/lib/seo/jsonld";
import { formatDateVn, toNumber } from "@/lib/format";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { JsonLdScript } from "@/components/json-ld";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  searchParams
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}): Promise<Metadata> {
  const raw = await searchParams;
  const rawPage = typeof raw.trang === "string" ? raw.trang : typeof raw.page === "string" ? raw.page : "1";
  const page = /^\d+$/.test(rawPage) && Number(rawPage) > 0 ? Number(rawPage) : 1;
  const settings = await getPublicSettings();
  const brand = resolveBrandName(settings);
  return buildStoreMetadata({
    title: appendBrandIfFits("Kiến thức trà & ấm tử sa", brand, 60),
    description: "Bài viết hướng dẫn chọn ấm tử sa, phân biệt chất đất, khai ấm và thưởng trà.",
    canonicalPath: "/kien-thuc",
    page,
    ogType: "website",
    ogBadge: "Kiến thức trà",
    settings
  });
}

export default async function ArticlesListPage({
  searchParams
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const raw = await searchParams;
  const rawPage = typeof raw.trang === "string" ? raw.trang : typeof raw.page === "string" ? raw.page : "1";
  const page = /^\d+$/.test(rawPage) && Number(rawPage) > 0 ? Number(rawPage) : 1;
  const pageSize = 12;

  const res = await getStoreArticles({ page, pageSize });
  const list = res.data;
  const items = list?.items ?? [];
  const totalItems = toNumber(list?.totalItems);
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  if (page > totalPages) {
    notFound();
  }
  const breadcrumbJsonLd = buildBreadcrumbJsonLd(resolveSiteUrl(), [
    { name: "Trang chủ", path: "/" },
    { name: "Kiến thức trà", path: "/kien-thuc" }
  ]);

  return (
    <div className="space-y-8">
      <JsonLdScript id="jsonld-breadcrumb" data={breadcrumbJsonLd} />
      <div>
        <Breadcrumbs
          items={[
            { label: "Trang chủ", href: "/" },
            { label: "Kiến thức trà" }
          ]}
        />
        <h1 className="text-3xl font-bold text-[#1C1917]">Kiến thức trà &amp; ấm tử sa</h1>
        <p className="mt-2 max-w-3xl text-base text-[#57534E]">
          Chia sẻ kinh nghiệm thực tế về chất đất, cách chọn dung tích, khai ấm và bảo quản trà cụ.
        </p>
      </div>

      {items.length > 0 ? (
        <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
          {items.map((article) => (
            <article
              key={article.slug}
              className="flex flex-col rounded-xl border border-[#DFD6C8] bg-white p-6"
            >
              {article.category ? (
                <Link
                  href={`/kien-thuc/chuyen-muc/${article.category.slug}`}
                  className="text-xs font-semibold uppercase tracking-wider text-[#7C2D12] hover:underline"
                >
                  {article.category.name}
                </Link>
              ) : null}
              <h2 className="mt-2 text-xl font-bold text-[#1C1917]">
                <Link href={`/kien-thuc/${article.slug}`} className="hover:text-[#7C2D12]">
                  {article.title}
                </Link>
              </h2>
              {article.excerpt ? (
                <p className="mt-2 text-sm text-[#57534E]">{article.excerpt}</p>
              ) : null}
              <div className="mt-auto flex items-center justify-between pt-4 text-xs text-[#57534E]">
                <Link href={`/tac-gia/${article.author.slug}`} className="font-medium hover:text-[#7C2D12]">
                  {article.author.name}
                </Link>
                <time dateTime={article.publishedAt}>{formatDateVn(article.publishedAt)}</time>
              </div>
            </article>
          ))}
        </div>
      ) : (
        <div className="rounded-xl border border-[#DFD6C8] bg-white p-8 text-center text-sm text-[#57534E]">
          Chưa có bài viết nào được xuất bản.
        </div>
      )}

      {totalPages > 1 ? (
        <nav aria-label="Phân trang bài viết" className="flex justify-center gap-2">
          {Array.from({ length: totalPages }, (_, idx) => idx + 1).map((p) => (
            <Link
              key={p}
              href={p === 1 ? "/kien-thuc" : `/kien-thuc?trang=${p}`}
              aria-current={p === page ? "page" : undefined}
              className={`rounded-lg px-3.5 py-2 text-sm font-medium ${
                p === page
                  ? "bg-[#7C2D12] text-white"
                  : "border border-[#DFD6C8] bg-white text-[#1C1917] hover:border-[#7C2D12]"
              }`}
            >
              {p}
            </Link>
          ))}
        </nav>
      ) : null}
    </div>
  );
}
