import { permanentRedirect } from "next/navigation";
import {
  buildCatalogHref,
  parseCatalogSearchParams,
  type RawSearchParams
} from "@/lib/catalog-query";

/** Khách hay xóa bớt đường dẫn `/san-pham/{slug}`: đưa về trang Cửa hàng, giữ nguyên bộ lọc. */
export default async function ProductsAliasRedirect({
  searchParams
}: {
  searchParams: Promise<RawSearchParams>;
}) {
  permanentRedirect(
    buildCatalogHref("/cua-hang", { ...parseCatalogSearchParams(await searchParams), q: undefined })
  );
}
