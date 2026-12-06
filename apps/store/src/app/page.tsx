import type { Metadata } from "next";
import Link from "next/link";
import { StoreImage } from "@/components/store-image";
import { API_BASE_PATH } from "@teapremium/api-client";
import {
  getPublicSettings,
  getStoreArticles,
  getStoreArtisans,
  getStoreMaterials,
  getStoreNavigation,
  getStoreProducts
} from "@/lib/server-api";
import { resolveBrandName, resolveSiteUrl } from "@/lib/seo/config";
import { buildStoreMetadata } from "@/lib/seo/metadata";
import { buildOrganizationJsonLd, buildWebSiteJsonLd } from "@/lib/seo/jsonld";
import { formatDateVn, toNumber } from "@/lib/format";
import { JsonLdScript } from "@/components/json-ld";
import { ProductCard } from "@/components/product-card";
import { ProductListTracker } from "@/components/product-list-tracker";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const settings = await getPublicSettings();
  const brand = resolveBrandName(settings);
  return buildStoreMetadata({
    title: `${brand} — Ấm tử sa & trà cụ thủ công tuyển chọn`,
    description: `${brand} chuyên ấm tử sa nguyên khoáng, trà cụ thủ công tuyển chọn minh bạch chất đất và nghệ nhân chế tác.`,
    canonicalPath: "/",
    ogType: "website",
    ogCard: false,
    ogBadge: brand,
    settings
  });
}

export default async function HomePage() {
  const [settings, navigation, newestRes, materialsRes, artisansRes, articlesRes] =
    await Promise.all([
      getPublicSettings(),
      getStoreNavigation(),
      getStoreProducts(new URLSearchParams({ sort: "newest", page: "1", pageSize: "8" })),
      getStoreMaterials(),
      getStoreArtisans(),
      getStoreArticles({ page: 1, pageSize: 3 })
    ]);

  const brandName = resolveBrandName(settings);
  const siteUrl = resolveSiteUrl();
  const categories = navigation?.categories ?? [];
  const collections = navigation?.collections ?? [];
  const newestProducts = newestRes.data?.items ?? [];
  const materials = (materialsRes.data ?? []).slice(0, 4);
  const artisans = (artisansRes.data ?? []).slice(0, 4);
  const articles = (articlesRes.data?.items ?? []).slice(0, 3);

  return (
    <div className="space-y-14" data-api-base-path={API_BASE_PATH}>
      <JsonLdScript id="jsonld-organization" data={buildOrganizationJsonLd(siteUrl, settings)} />
      <JsonLdScript id="jsonld-website" data={buildWebSiteJsonLd(siteUrl, settings)} />
      <section className="rounded-2xl border border-[#DFD6C8] bg-gradient-to-br from-[#F3EDE4] via-[#FAF7F2] to-white p-8 sm:p-12">
        <div className="max-w-3xl">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[#7C2D12]">
            Trà cụ thủ công tuyển chọn
          </p>
          <h1 className="mt-3 text-3xl font-bold tracking-tight text-[#1C1917] sm:text-4xl">
            {brandName} — Ấm tử sa &amp; trà cụ nguyên khoáng
          </h1>
          <p className="mt-4 text-base text-[#57534E]">
            Mỗi tác phẩm tại {brandName} đều minh bạch chất đất, dung tích đo thực tế, nghệ nhân chế tác và hình ảnh thật trước khi đến tay người thưởng trà.
          </p>
          <div className="mt-6 flex flex-wrap gap-3">
            {categories[0] ? (
              <Link
                href={`/danh-muc/${categories[0].slug}`}
                className="rounded-lg bg-[#7C2D12] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#62220D]"
              >
                Khám phá {categories[0].name}
              </Link>
            ) : (
              <Link
                href="/tim-kiem"
                className="rounded-lg bg-[#7C2D12] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#62220D]"
              >
                Khám phá sản phẩm
              </Link>
            )}
            <Link
              href="/chat-lieu"
              className="rounded-lg border border-[#7C2D12] bg-white px-5 py-2.5 text-sm font-semibold text-[#7C2D12] hover:bg-[#F3EDE4]"
            >
              Tìm hiểu chất đất
            </Link>
            <Link
              href="/nghe-nhan"
              className="rounded-lg border border-[#DFD6C8] bg-white px-5 py-2.5 text-sm font-semibold text-[#1C1917] hover:border-[#7C2D12]"
            >
              Nghệ nhân chế tác
            </Link>
          </div>
        </div>
      </section>

      {collections.length > 0 ? (
        <section aria-labelledby="home-collections-heading">
          <div className="mb-5 flex items-end justify-between gap-4">
            <div>
              <h2 id="home-collections-heading" className="text-2xl font-bold text-[#1C1917]">
                Bộ sưu tập tuyển chọn
              </h2>
              <p className="mt-1 text-sm text-[#57534E]">
                Các nhóm tác phẩm chọn lọc theo phong cách pha trà và quà biếu.
              </p>
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {collections.map((col) => (
              <Link
                key={col.slug}
                href={`/bo-suu-tap/${col.slug}`}
                className="flex flex-col justify-between rounded-xl border border-[#DFD6C8] bg-white p-5 transition-colors hover:border-[#7C2D12]"
              >
                <span className="font-serif-store text-lg font-semibold text-[#1C1917]">
                  {col.name}
                </span>
                <span className="mt-3 text-sm font-medium text-[#7C2D12]">
                  Xem bộ sưu tập →
                </span>
              </Link>
            ))}
          </div>
        </section>
      ) : null}

      <section aria-labelledby="home-newest-heading">
        <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
          <div>
            <h2 id="home-newest-heading" className="text-2xl font-bold text-[#1C1917]">
              Tác phẩm mới về
            </h2>
            <p className="mt-1 text-sm text-[#57534E]">
              Cập nhật những mẫu ấm, chén và trà cụ mới nhất tại {brandName}.
            </p>
          </div>
          <Link href="/tim-kiem" className="text-sm font-semibold text-[#7C2D12] hover:underline">
            Xem tất cả sản phẩm →
          </Link>
        </div>

        {newestProducts.length > 0 ? (
          <>
            <ProductListTracker
              listId="home:newest"
              listName="Tác phẩm mới về"
              items={newestProducts.map((product, index) => ({
                itemId: product.slug,
                itemName: product.name,
                price: toNumber(product.price.effectivePriceVnd),
                quantity: 1,
                index
              }))}
            />
            <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
              {newestProducts.map((product, index) => (
                <ProductCard
                  key={product.slug}
                  product={product}
                  listId="home:newest"
                  listName="Tác phẩm mới về"
                  index={index}
                  priority={index === 0}
                />
              ))}
            </div>
          </>
        ) : (
          <div className="rounded-xl border border-[#DFD6C8] bg-white p-8 text-center text-sm text-[#57534E]">
            Chưa có sản phẩm nào được hiển thị. Vui lòng quay lại sau hoặc tìm kiếm trong danh mục.
          </div>
        )}
      </section>

      {materials.length > 0 || artisans.length > 0 ? (
        <section className="grid gap-8 lg:grid-cols-2">
          {materials.length > 0 ? (
            <div className="rounded-2xl border border-[#DFD6C8] bg-white p-6">
              <div className="mb-4 flex items-center justify-between">
                <h2 className="text-xl font-bold text-[#1C1917]">Chất liệu nổi bật</h2>
                <Link href="/chat-lieu" className="text-sm font-medium text-[#7C2D12] hover:underline">
                  Tất cả chất liệu
                </Link>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                {materials.map((m) => (
                  <Link
                    key={m.slug}
                    href={`/chat-lieu/${m.slug}`}
                    className="rounded-lg border border-[#EFE7DB] bg-[#FAF7F2] p-4 hover:border-[#7C2D12]"
                  >
                    <p className="font-semibold text-[#1C1917]">{m.name}</p>
                    {m.summary ? (
                      <p className="mt-1 line-clamp-2 text-xs text-[#57534E]">{m.summary}</p>
                    ) : null}
                  </Link>
                ))}
              </div>
            </div>
          ) : null}

          {artisans.length > 0 ? (
            <div className="rounded-2xl border border-[#DFD6C8] bg-white p-6">
              <div className="mb-4 flex items-center justify-between">
                <h2 className="text-xl font-bold text-[#1C1917]">Nghệ nhân tiêu biểu</h2>
                <Link href="/nghe-nhan" className="text-sm font-medium text-[#7C2D12] hover:underline">
                  Tất cả nghệ nhân
                </Link>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                {artisans.map((a) => (
                  <Link
                    key={a.slug}
                    href={`/nghe-nhan/${a.slug}`}
                    className="flex items-start gap-3 rounded-lg border border-[#EFE7DB] bg-[#FAF7F2] p-4 hover:border-[#7C2D12]"
                  >
                    {a.image?.url ? (
                      <StoreImage
                        src={a.image.url}
                        alt={a.image.alt || a.name}
                        width={toNumber(a.image.width) || 48}
                        height={toNumber(a.image.height) || 48}
                        sizes="48px"
                        className="h-12 w-12 shrink-0 rounded-full object-cover"
                      />
                    ) : null}
                    <div>
                      <p className="font-semibold text-[#1C1917]">{a.name}</p>
                      {a.summary ? (
                        <p className="mt-1 line-clamp-2 text-xs text-[#57534E]">{a.summary}</p>
                      ) : null}
                    </div>
                  </Link>
                ))}
              </div>
            </div>
          ) : null}
        </section>
      ) : null}

      {articles.length > 0 ? (
        <section aria-labelledby="home-articles-heading">
          <div className="mb-5 flex items-end justify-between gap-4">
            <div>
              <h2 id="home-articles-heading" className="text-2xl font-bold text-[#1C1917]">
                Kiến thức trà &amp; ấm tử sa
              </h2>
              <p className="mt-1 text-sm text-[#57534E]">
                Kinh nghiệm chọn dung tích, khai ấm và bảo quản trà cụ từ {brandName}.
              </p>
            </div>
            <Link href="/kien-thuc" className="text-sm font-semibold text-[#7C2D12] hover:underline">
              Đọc thêm bài viết →
            </Link>
          </div>
          <div className="grid gap-5 md:grid-cols-3">
            {articles.map((article) => (
              <article
                key={article.slug}
                className="flex flex-col rounded-xl border border-[#DFD6C8] bg-white p-5"
              >
                {article.category ? (
                  <Link
                    href={`/kien-thuc/chuyen-muc/${article.category.slug}`}
                    className="text-xs font-semibold uppercase tracking-wider text-[#7C2D12] hover:underline"
                  >
                    {article.category.name}
                  </Link>
                ) : null}
                <h3 className="mt-2 text-lg font-bold text-[#1C1917]">
                  <Link href={`/kien-thuc/${article.slug}`} className="hover:text-[#7C2D12]">
                    {article.title}
                  </Link>
                </h3>
                {article.excerpt ? (
                  <p className="mt-2 line-clamp-3 text-sm text-[#57534E]">{article.excerpt}</p>
                ) : null}
                <div className="mt-auto flex items-center justify-between pt-4 text-xs text-[#57534E]">
                  <span>{article.author.name}</span>
                  <time dateTime={article.publishedAt}>{formatDateVn(article.publishedAt)}</time>
                </div>
              </article>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}
