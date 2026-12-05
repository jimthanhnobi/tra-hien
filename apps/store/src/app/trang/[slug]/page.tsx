import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { assertFoundOrThrow, getStorePage } from "@/lib/server-api";
import { formatDateVn } from "@/lib/format";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { RichHtml } from "@/components/rich-html";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const res = await getStorePage(slug);
  if (!res.data) return { title: "Trang không tồn tại" };
  return {
    title: res.data.seoTitle || res.data.title,
    description: res.data.seoDescription || undefined
  };
}

export default async function StaticContentPage({
  params
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const res = await getStorePage(slug);
  const page = assertFoundOrThrow(res, `trang ${slug}`, notFound);

  return (
    <article className="mx-auto max-w-3xl space-y-6">
      <Breadcrumbs
        items={[
          { label: "Trang chủ", href: "/" },
          { label: page.title }
        ]}
      />
      <header>
        <h1 className="text-3xl font-bold text-[#1C1917]">{page.title}</h1>
        {page.updatedAt ? (
          <p className="mt-2 text-xs text-[#57534E]">
            Cập nhật lần cuối: <time dateTime={page.updatedAt}>{formatDateVn(page.updatedAt)}</time>
          </p>
        ) : null}
      </header>
      <div className="rounded-2xl border border-[#DFD6C8] bg-white p-6 sm:p-8">
        <RichHtml html={page.contentHtml} />
      </div>
    </article>
  );
}
