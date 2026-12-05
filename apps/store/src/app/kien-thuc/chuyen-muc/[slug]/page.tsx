import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { assertFoundOrThrow, getStoreArticles } from "@/lib/server-api";
import { formatDateVn, toNumber } from "@/lib/format";
import { Breadcrumbs } from "@/components/breadcrumbs";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const res = await getStoreArticles({ category: slug, page: 1, pageSize: 1 });
  const name = res.data?.items[0]?.category?.name ?? slug;
  return { title: `Chuyên mục ${name}` };
}

export default async function ArticleCategoryPage({
  params,
  searchParams
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { slug } = await params;
  const raw = await searchParams;
  const rawPage = typeof raw.trang === "string" ? raw.trang : "1";
  const page = /^\d+$/.test(rawPage) && Number(rawPage) > 0 ? Number(rawPage) : 1;
  const pageSize = 12;

  const res = await getStoreArticles({ category: slug, page, pageSize });
  const list = assertFoundOrThrow(res, `chuyên mục ${slug}`, notFound);
  const items = list.items;
  const totalItems = toNumber(list.totalItems);
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  if (page > totalPages && totalItems > 0) {
    notFound();
  }
  const categoryName = items[0]?.category?.name ?? slug;

  return (
    <div className="space-y-8">
      <div>
        <Breadcrumbs
          items={[
            { label: "Trang chủ", href: "/" },
            { label: "Kiến thức trà", href: "/kien-thuc" },
            { label: categoryName }
          ]}
        />
        <h1 className="text-3xl font-bold text-[#1C1917]">{categoryName}</h1>
      </div>

      {items.length > 0 ? (
        <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
          {items.map((article) => (
            <article
              key={article.slug}
              className="flex flex-col rounded-xl border border-[#DFD6C8] bg-white p-6"
            >
              <h2 className="text-xl font-bold text-[#1C1917]">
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
          Chưa có bài viết trong chuyên mục này.
        </div>
      )}

      {totalPages > 1 ? (
        <nav aria-label="Phân trang chuyên mục" className="flex justify-center gap-2">
          {Array.from({ length: totalPages }, (_, idx) => idx + 1).map((p) => (
            <Link
              key={p}
              href={p === 1 ? `/kien-thuc/chuyen-muc/${slug}` : `/kien-thuc/chuyen-muc/${slug}?trang=${p}`}
              aria-current={p === page ? "page" : undefined}
              className={`rounded-lg px-3.5 py-2 text-sm font-medium ${
                p === page
                  ? "bg-[#7C2D12] text-white"
                  : "border border-[#DFD6C8] bg-white text-[#1C1917]"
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
