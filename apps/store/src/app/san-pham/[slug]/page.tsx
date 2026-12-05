import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  assertFoundOrThrow,
  getPublicSettings,
  getStoreProductDetail,
  getStoreProducts
} from "@/lib/server-api";
import { formatAttributeValue } from "@/lib/format";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { ProductCard } from "@/components/product-card";
import { ProductDetailClient } from "@/components/product-detail-client";
import { RichHtml } from "@/components/rich-html";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const res = await getStoreProductDetail(slug);
  if (!res.data) return { title: "Sản phẩm không tồn tại" };
  const product = res.data;
  return {
    title: product.seo.title || product.name,
    description: product.seo.description || product.shortDescription || undefined,
    robots: !product.seo.indexable ? { index: false, follow: true } : undefined
  };
}

export default async function ProductDetailPage({
  params,
  searchParams
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { slug } = await params;
  const query = await searchParams;
  const rawSku = query["bien-the"];
  const initialSku = typeof rawSku === "string" ? rawSku : Array.isArray(rawSku) ? rawSku[0] : undefined;

  const [productRes, settings] = await Promise.all([
    getStoreProductDetail(slug),
    getPublicSettings()
  ]);

  const product = assertFoundOrThrow(productRes, `sản phẩm ${slug}`, notFound);
  const allSold =
    product.variants.length > 0 && product.variants.every((v) => v.availability === "sold");

  // BR-SEO-21: When a unique piece is sold, show similar in-stock works right below the hero gallery.
  let similarWorks = [] as NonNullable<Awaited<ReturnType<typeof getStoreProducts>>["data"]>["items"];
  if (allSold) {
    const similarParams = new URLSearchParams({ inStock: "true", page: "1", pageSize: "8" });
    if (product.artisan?.slug) similarParams.set("artisan", product.artisan.slug);
    else if (product.material?.slug) similarParams.set("material", product.material.slug);
    else if (product.type?.slug) similarParams.set("type", product.type.slug);
    const similarRes = await getStoreProducts(similarParams);
    similarWorks = (similarRes.data?.items ?? []).filter((item) => item.slug !== product.slug);
  }

  const primaryCategory = product.categories[0];

  return (
    <div className="space-y-10">
      <Breadcrumbs
        items={[
          { label: "Trang chủ", href: "/" },
          ...(primaryCategory
            ? [{ label: primaryCategory.name, href: `/danh-muc/${primaryCategory.slug}` }]
            : []),
          { label: product.name }
        ]}
      />

      <ProductDetailClient
        product={product}
        initialSku={initialSku}
        zaloUrl={settings?.site?.zaloUrl}
        hotline={settings?.site?.hotline}
      />

      {allSold && similarWorks.length > 0 ? (
        <section
          aria-labelledby="similar-works-heading"
          data-testid="sold-similar-works"
          className="space-y-4"
        >
          <h2 id="similar-works-heading" className="text-2xl font-bold text-[#1C1917]">
            Tác phẩm tương tự còn hàng
          </h2>
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {similarWorks.map((item) => (
              <ProductCard key={item.slug} product={item} />
            ))}
          </div>
        </section>
      ) : null}

      <div className="grid gap-8 lg:grid-cols-3">
        <section
          aria-labelledby="pdp-description-heading"
          className="space-y-6 rounded-2xl border border-[#DFD6C8] bg-white p-6 lg:col-span-2"
        >
          <h2 id="pdp-description-heading" className="text-xl font-bold text-[#1C1917]">
            Giới thiệu tác phẩm
          </h2>
          <RichHtml html={product.descriptionHtml} />

          {product.careHtml ? (
            <div className="border-t border-[#EFE7DB] pt-6">
              <h3 className="text-lg font-bold text-[#1C1917]">Cách dùng &amp; bảo quản</h3>
              <div className="mt-3">
                <RichHtml html={product.careHtml} />
              </div>
            </div>
          ) : null}

          {product.originNote ? (
            <div className="rounded-lg bg-[#FAF7F2] p-4 text-sm text-[#57534E]">
              <strong className="text-[#1C1917]">Ghi chú xuất xứ:</strong> {product.originNote}
            </div>
          ) : null}
        </section>

        <aside aria-labelledby="pdp-specs-heading" className="space-y-6">
          <div className="rounded-2xl border border-[#DFD6C8] bg-white p-6">
            <h2 id="pdp-specs-heading" className="text-xl font-bold text-[#1C1917]">
              Thông số sản phẩm
            </h2>
            <dl className="mt-4 divide-y divide-[#EFE7DB] text-sm">
              <div className="flex justify-between gap-3 py-2">
                <dt className="text-[#57534E]">Loại sản phẩm</dt>
                <dd className="font-medium text-[#1C1917]">{product.type.name}</dd>
              </div>
              {product.material ? (
                <div className="flex justify-between gap-3 py-2">
                  <dt className="text-[#57534E]">Chất liệu</dt>
                  <dd>
                    <Link
                      href={`/chat-lieu/${product.material.slug}`}
                      className="font-medium text-[#7C2D12] hover:underline"
                    >
                      {product.material.name}
                    </Link>
                  </dd>
                </div>
              ) : null}
              {product.artisan ? (
                <div className="flex justify-between gap-3 py-2">
                  <dt className="text-[#57534E]">Nghệ nhân</dt>
                  <dd>
                    <Link
                      href={`/nghe-nhan/${product.artisan.slug}`}
                      className="font-medium text-[#7C2D12] hover:underline"
                    >
                      {product.artisan.name}
                    </Link>
                  </dd>
                </div>
              ) : null}
              {product.attributes.map((attr) => (
                <div key={attr.code} className="flex justify-between gap-3 py-2">
                  <dt className="text-[#57534E]">{attr.name}</dt>
                  <dd className="text-right font-medium text-[#1C1917]">
                    {formatAttributeValue(attr)}
                  </dd>
                </div>
              ))}
            </dl>
          </div>

          {product.categories.length > 0 ? (
            <div className="rounded-2xl border border-[#DFD6C8] bg-white p-6">
              <h2 className="text-base font-bold text-[#1C1917]">Danh mục liên quan</h2>
              <div className="mt-3 flex flex-wrap gap-2">
                {product.categories.map((cat) => (
                  <Link
                    key={cat.slug}
                    href={`/danh-muc/${cat.slug}`}
                    className="rounded-full border border-[#DFD6C8] bg-[#FAF7F2] px-3 py-1 text-xs font-medium text-[#1C1917] hover:border-[#7C2D12] hover:text-[#7C2D12]"
                  >
                    {cat.name}
                  </Link>
                ))}
              </div>
            </div>
          ) : null}
        </aside>
      </div>

      {product.relatedProducts.length > 0 ? (
        <section
          aria-labelledby="pdp-related-heading"
          className="rounded-2xl border border-[#DFD6C8] bg-white p-6"
        >
          <h2 id="pdp-related-heading" className="text-xl font-bold text-[#1C1917]">
            Sản phẩm liên quan
          </h2>
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {product.relatedProducts.map((rel) => (
              <Link
                key={rel.slug}
                href={`/san-pham/${rel.slug}`}
                className="rounded-lg border border-[#EFE7DB] bg-[#FAF7F2] p-4 font-medium text-[#1C1917] hover:border-[#7C2D12] hover:text-[#7C2D12]"
              >
                {rel.name}
              </Link>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}
