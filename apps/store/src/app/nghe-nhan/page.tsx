import type { Metadata } from "next";
import Link from "next/link";
import { getPublicSettings, getStoreArtisans } from "@/lib/server-api";
import { resolveBrandName, resolveSiteUrl } from "@/lib/seo/config";
import { appendBrandIfFits, buildStoreMetadata } from "@/lib/seo/metadata";
import { buildBreadcrumbJsonLd } from "@/lib/seo/jsonld";
import { toNumber } from "@/lib/format";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { JsonLdScript } from "@/components/json-ld";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const settings = await getPublicSettings();
  const brand = resolveBrandName(settings);
  return buildStoreMetadata({
    title: appendBrandIfFits("Nghệ nhân chế tác", brand, 60),
    description: `Hồ sơ nghệ nhân chế tác ấm tử sa và trà cụ thủ công tại ${brand}.`,
    canonicalPath: "/nghe-nhan",
    ogType: "website",
    ogBadge: "Nghệ nhân",
    settings
  });
}

export default async function ArtisansListPage() {
  const res = await getStoreArtisans();
  const artisans = res.data ?? [];
  const breadcrumbJsonLd = buildBreadcrumbJsonLd(resolveSiteUrl(), [
    { name: "Trang chủ", path: "/" },
    { name: "Nghệ nhân", path: "/nghe-nhan" }
  ]);

  return (
    <div className="space-y-8">
      <JsonLdScript id="jsonld-breadcrumb" data={breadcrumbJsonLd} />
      <div>
        <Breadcrumbs
          items={[
            { label: "Trang chủ", href: "/" },
            { label: "Nghệ nhân" }
          ]}
        />
        <h1 className="text-3xl font-bold text-[#1C1917]">Nghệ nhân chế tác</h1>
        <p className="mt-2 max-w-3xl text-base text-[#57534E]">
          Các nghệ nhân và xưởng thủ công hợp tác cùng Trà Hiên, cùng tuyển tập tác phẩm tiêu biểu.
        </p>
      </div>

      {artisans.length > 0 ? (
        <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {artisans.map((artisan) => (
            <article
              key={artisan.slug}
              className="flex flex-col rounded-xl border border-[#DFD6C8] bg-white p-6"
            >
              <div className="flex items-center gap-4">
                {artisan.image?.url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={artisan.image.url}
                    alt={artisan.image.alt || artisan.name}
                    width={toNumber(artisan.image.width) || 72}
                    height={toNumber(artisan.image.height) || 72}
                    loading="lazy"
                    className="h-16 w-16 rounded-full object-cover"
                  />
                ) : (
                  <div className="flex h-16 w-16 items-center justify-center rounded-full bg-[#F3EDE4] text-lg font-bold text-[#7C2D12]">
                    {artisan.name.slice(0, 1)}
                  </div>
                )}
                <h2 className="text-xl font-bold text-[#1C1917]">
                  <Link href={`/nghe-nhan/${artisan.slug}`} className="hover:text-[#7C2D12]">
                    {artisan.name}
                  </Link>
                </h2>
              </div>
              {artisan.summary ? (
                <p className="mt-3 text-sm text-[#57534E]">{artisan.summary}</p>
              ) : null}
              <Link
                href={`/nghe-nhan/${artisan.slug}`}
                className="mt-auto pt-4 text-sm font-semibold text-[#7C2D12] hover:underline"
              >
                Xem hồ sơ &amp; tác phẩm của {artisan.name} →
              </Link>
            </article>
          ))}
        </div>
      ) : (
        <div className="rounded-xl border border-[#DFD6C8] bg-white p-8 text-center text-sm text-[#57534E]">
          Chưa có hồ sơ nghệ nhân nào được xuất bản.
        </div>
      )}
    </div>
  );
}
