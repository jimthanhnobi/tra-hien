import type { Metadata } from "next";
import Link from "next/link";
import { StoreImage } from "@/components/store-image";
import { assertUpstreamAvailable, getPublicSettings, getStoreMaterials } from "@/lib/server-api";
import { resolveBrandName, resolveSiteUrl } from "@/lib/seo/config";
import { appendBrandIfFits, buildStoreMetadata } from "@/lib/seo/metadata";
import { buildBreadcrumbJsonLd } from "@/lib/seo/jsonld";
import { toNumber } from "@/lib/format";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { JsonLdScript } from "@/components/json-ld";
import { ImperialFrameOverlay } from "@/components/ui/imperial-frame-overlay";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const settings = await getPublicSettings();
  const brand = resolveBrandName(settings);
  return buildStoreMetadata({
    title: appendBrandIfFits("Chất liệu & chất đất", brand, 60),
    description: `Tìm hiểu các dòng đất tử sa nguyên khoáng và chất liệu chế tác trà cụ tại ${brand}.`,
    canonicalPath: "/chat-lieu",
    ogType: "website",
    ogBadge: "Chất liệu",
    settings
  });
}

export default async function MaterialsListPage() {
  const res = await getStoreMaterials();
  assertUpstreamAvailable(res, "danh sách chất liệu");
  const materials = res.data ?? [];
  const breadcrumbJsonLd = buildBreadcrumbJsonLd(resolveSiteUrl(), [
    { name: "Trang chủ", path: "/" },
    { name: "Chất liệu", path: "/chat-lieu" }
  ]);

  return (
    <div className="space-y-6">
      <JsonLdScript id="jsonld-breadcrumb" data={breadcrumbJsonLd} />
      <div className="border-b border-[#EAEAEA] pb-5">
        <Breadcrumbs
          items={[
            { label: "Trang chủ", href: "/" },
            { label: "Chất liệu" }
          ]}
        />
        <h1 className="text-2xl font-bold text-[#3B1F11] sm:text-3xl">Chất liệu &amp; chất đất</h1>
        <p className="mt-2 max-w-3xl text-[15px] leading-relaxed text-[#474747]">
          Đặc điểm từng loại đất tử sa, khoáng liệu và khả năng lưu hương phù hợp từng dòng trà.
        </p>
      </div>

      {materials.length > 0 ? (
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {materials.map((item) => (
            <article
              key={item.slug}
              className="store-hover-card group flex flex-col overflow-hidden rounded-none border border-[#EAEAEA] bg-white transition-colors hover:border-[#CCCCCC]"
            >
              {item.image?.url ? (
                <Link
                  href={`/chat-lieu/${item.slug}`}
                  className="store-card-shine relative block aspect-[16/10] overflow-hidden bg-[#F4F4F4] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tea-btn)]"
                >
                  <StoreImage
                    src={item.image.url}
                    alt={item.image.alt || item.name}
                    width={toNumber(item.image.width) || 640}
                    height={toNumber(item.image.height) || 400}
                    sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw"
                    className="h-full w-full object-cover"
                  />
                  <ImperialFrameOverlay />
                </Link>
              ) : null}
              <div className="flex flex-1 flex-col p-5">
                <h2 className="text-lg font-bold text-[#0A0A0A]">
                  <Link
                    href={`/chat-lieu/${item.slug}`}
                    className="transition-colors hover:text-[#3B1F11] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tea-btn)]"
                  >
                    {item.name}
                  </Link>
                </h2>
                {item.summary ? (
                  <p className="mt-2 text-sm leading-relaxed text-[#474747]">{item.summary}</p>
                ) : null}
                <Link
                  href={`/chat-lieu/${item.slug}`}
                  className="mt-auto pt-4 text-sm font-semibold text-[#8A4B16] transition-colors hover:text-[#3B1F11] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tea-btn)]"
                >
                  Xem đặc điểm &amp; tác phẩm {item.name} →
                </Link>
              </div>
            </article>
          ))}
        </div>
      ) : (
        <div className="rounded-none border border-[#EAEAEA] bg-white p-8 text-center text-sm text-[#474747]">
          Chưa có trang chất liệu nào được xuất bản.
        </div>
      )}
    </div>
  );
}
