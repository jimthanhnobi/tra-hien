import type { Metadata } from "next";
import { getPublicSettings, getStoreProducts } from "@/lib/server-api";
import { buildNoIndexMetadata } from "@/lib/seo/metadata";
import {
  buildBackendProductQuery,
  parseCatalogSearchParams,
  type RawSearchParams
} from "@/lib/catalog-query";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { CatalogBrowser } from "@/components/catalog-browser";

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
  const productsRes = await getStoreProducts(buildBackendProductQuery(filterState), { noStore: true });

  return (
    <div className="space-y-8">
      <div>
        <Breadcrumbs
          items={[
            { label: "Trang chủ", href: "/" },
            { label: "Tìm kiếm" }
          ]}
        />
        <h1 className="text-3xl font-bold text-[#1C1917]">
          {filterState.q ? `Kết quả tìm kiếm cho “${filterState.q}”` : "Tìm kiếm trà cụ"}
        </h1>

        <form
          action="/tim-kiem"
          method="get"
          role="search"
          aria-label="Tìm kiếm trong cửa hàng"
          className="mt-4 flex max-w-xl gap-2"
        >
          <label htmlFor="search-page-input" className="sr-only">
            Từ khóa tìm kiếm
          </label>
          <input
            id="search-page-input"
            name="q"
            type="search"
            defaultValue={filterState.q ?? ""}
            placeholder="Nhập tên sản phẩm, SKU, nghệ nhân, chất đất..."
            className="w-full rounded-lg border border-[#DFD6C8] bg-white px-4 py-2.5 text-sm text-[#1C1917]"
          />
          <button
            type="submit"
            className="rounded-lg bg-[#7C2D12] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#62220D]"
          >
            Tìm kiếm
          </button>
        </form>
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
