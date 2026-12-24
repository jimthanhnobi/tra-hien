import type { Metadata } from "next";
import Link from "next/link";
import { StoreImage } from "@/components/store-image";
import { assertUpstreamAvailable, getPublicSettings, getStoreArtisans } from "@/lib/server-api";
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
  assertUpstreamAvailable(res, "danh sách nghệ nhân");
  const artisans = res.data ?? [];
  const breadcrumbJsonLd = buildBreadcrumbJsonLd(resolveSiteUrl(), [
    { name: "Trang chủ", path: "/" },
    { name: "Nghệ nhân", path: "/nghe-nhan" }
  ]);

  return (
    <div className="space-y-6">
      <JsonLdScript id="jsonld-breadcrumb" data={breadcrumbJsonLd} />
      <div className="border-b border-[#EAEAEA] pb-5">
        <Breadcrumbs
          items={[
            { label: "Trang chủ", href: "/" },
            { label: "Nghệ nhân" }
          ]}
        />
        <h1 className="text-2xl font-bold text-[#3B1F11] sm:text-3xl">Nghệ nhân chế tác</h1>
        <p className="mt-2 max-w-3xl text-[15px] leading-relaxed text-[#474747]">
          Các nghệ nhân và xưởng thủ công hợp tác cùng Trà Tâm Giao, cùng tuyển tập tác phẩm tiêu biểu.
        </p>
      </div>

      {artisans.length > 0 ? (
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {artisans.map((artisan) => (
            <article
              key={artisan.slug}
              className="flex flex-col rounded-none border border-[#EAEAEA] bg-white p-5 transition-colors hover:border-[#CCCCCC]"
            >
              <div className="flex items-center gap-4">
                {artisan.image?.url ? (
                  <StoreImage
                    src={artisan.image.url}
                    alt={artisan.image.alt || artisan.name}
                    width={toNumber(artisan.image.width) || 72}
                    height={toNumber(artisan.image.height) || 72}
                    sizes="64px"
                    className="h-16 w-16 shrink-0 rounded-[2px] border border-[#EAEAEA] object-cover"
                  />
                ) : (
                  <div
                    aria-hidden="true"
                    className="flex h-16 w-16 shrink-0 items-center justify-center rounded-[2px] border border-[#E5C158] bg-[#FAF6F0] text-lg font-bold text-[#3B1F11]"
                  >
                    {artisan.name.slice(0, 1)}
                  </div>
                )}
                <h2 className="text-lg font-bold text-[#0A0A0A]">
                  <Link
                    href={`/nghe-nhan/${artisan.slug}`}
                    className="transition-colors hover:text-[#3B1F11] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tea-btn)]"
                  >
                    {artisan.name}
                  </Link>
                </h2>
              </div>
              {artisan.summary ? (
                <p className="mt-3 text-sm leading-relaxed text-[#474747]">{artisan.summary}</p>
              ) : null}
              <Link
                href={`/nghe-nhan/${artisan.slug}`}
                className="mt-auto pt-4 text-sm font-semibold text-[#8A4B16] transition-colors hover:text-[#3B1F11] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tea-btn)]"
              >
                Xem hồ sơ &amp; tác phẩm của {artisan.name} →
              </Link>
            </article>
          ))}
        </div>
      ) : (
        <div className="rounded-none border border-[#EAEAEA] bg-white p-8 text-center text-sm text-[#474747]">
          Chưa có hồ sơ nghệ nhân nào được xuất bản.
        </div>
      )}
    </div>
  );
}
