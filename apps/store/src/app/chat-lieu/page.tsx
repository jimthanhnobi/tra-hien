import type { Metadata } from "next";
import Link from "next/link";
import { StoreImage } from "@/components/store-image";
import { getPublicSettings, getStoreMaterials } from "@/lib/server-api";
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
  const materials = res.data ?? [];
  const breadcrumbJsonLd = buildBreadcrumbJsonLd(resolveSiteUrl(), [
    { name: "Trang chủ", path: "/" },
    { name: "Chất liệu", path: "/chat-lieu" }
  ]);

  return (
    <div className="space-y-8">
      <JsonLdScript id="jsonld-breadcrumb" data={breadcrumbJsonLd} />
      <div>
        <Breadcrumbs
          items={[
            { label: "Trang chủ", href: "/" },
            { label: "Chất liệu" }
          ]}
        />
        <h1 className="text-3xl font-bold text-[#1C1917]">Chất liệu &amp; chất đất</h1>
        <p className="mt-2 max-w-3xl text-base text-[#57534E]">
          Đặc điểm từng loại đất tử sa, khoáng liệu và khả năng lưu hương phù hợp từng dòng trà.
        </p>
      </div>

      {materials.length > 0 ? (
        <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {materials.map((item) => (
            <article
              key={item.slug}
              className="flex flex-col overflow-hidden rounded-xl border border-[#DFD6C8] bg-white"
            >
              {item.image?.url ? (
                <Link href={`/chat-lieu/${item.slug}`} className="block aspect-[16/10] bg-[#F3EDE4]">
                  <StoreImage
                    src={item.image.url}
                    alt={item.image.alt || item.name}
                    width={toNumber(item.image.width) || 640}
                    height={toNumber(item.image.height) || 400}
                    sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw"
                    className="h-full w-full object-cover"
                  />
                </Link>
              ) : null}
              <div className="flex flex-1 flex-col p-5">
                <h2 className="text-xl font-bold text-[#1C1917]">
                  <Link href={`/chat-lieu/${item.slug}`} className="hover:text-[#7C2D12]">
                    {item.name}
                  </Link>
                </h2>
                {item.summary ? (
                  <p className="mt-2 text-sm text-[#57534E]">{item.summary}</p>
                ) : null}
                <Link
                  href={`/chat-lieu/${item.slug}`}
                  className="mt-auto pt-4 text-sm font-semibold text-[#7C2D12] hover:underline"
                >
                  Xem đặc điểm &amp; tác phẩm {item.name} →
                </Link>
              </div>
            </article>
          ))}
        </div>
      ) : (
        <div className="rounded-xl border border-[#DFD6C8] bg-white p-8 text-center text-sm text-[#57534E]">
          Chưa có trang chất liệu nào được xuất bản.
        </div>
      )}
    </div>
  );
}
