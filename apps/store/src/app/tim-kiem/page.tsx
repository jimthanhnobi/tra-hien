import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { assertUpstreamAvailable, getPublicSettings, getStoreProducts } from "@/lib/server-api";
import { withTrackingParams } from "@/lib/seo/config";
import { buildNoIndexMetadata } from "@/lib/seo/metadata";
import {
  buildBackendProductQuery,
  buildCatalogHref,
  parseCatalogSearchParams,
  type RawSearchParams
} from "@/lib/catalog-query";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { CatalogBrowser } from "@/components/catalog-browser";
import { MobileSearchForm } from "@/components/mobile-search-form";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const settings = await getPublicSettings();
  return buildNoIndexMetadata("Tìm kiếm sản phẩm", true, settings);
}

export default async function SearchPage({
  searchParams
}: {
  searchParams: Promise<RawSearchParams>;
}) {
  const raw = await searchParams;
  const filterState = parseCatalogSearchParams(raw);
  // Không có từ khóa thì đây là xem hàng, không phải tìm kiếm.
  if (!filterState.q) redirect(withTrackingParams(buildCatalogHref("/cua-hang", filterState), raw));

  const productsRes = await getStoreProducts(buildBackendProductQuery(filterState), {
    noStore: true
  });
  assertUpstreamAvailable(productsRes, "kết quả tìm kiếm");

  return (
    <div className="space-y-6">
      <div className="border-b border-[#EAEAEA] pb-5">
        <Breadcrumbs
          items={[
            { label: "Trang chủ", href: "/" },
            { label: "Tìm kiếm" }
          ]}
        />
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <h1 className="text-2xl font-bold text-[var(--primary)] sm:text-3xl">
            {`Kết quả tìm kiếm cho “${filterState.q}”`}
          </h1>
          <Link
            href="/cua-hang"
            className="inline-flex min-h-6 items-center text-xs font-semibold text-[var(--tea)] transition-colors hover:text-[var(--primary)]"
          >
            Xóa từ khóa
          </Link>
        </div>

        <MobileSearchForm initialQuery={filterState.q} />
      </div>

      <CatalogBrowser
        basePath="/tim-kiem"
        filterState={filterState}
        productPage={productsRes.data}
        listName="Kết quả tìm kiếm"
      />
    </div>
  );
}
