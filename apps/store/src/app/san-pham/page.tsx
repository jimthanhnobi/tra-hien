import { permanentRedirect } from "next/navigation";
import {
  buildCatalogHref,
  parseCatalogSearchParams,
  type RawSearchParams
} from "@/lib/catalog-query";
import { withTrackingParams } from "@/lib/seo/config";

/** Khách hay xóa bớt đường dẫn `/san-pham/{slug}`: đưa về trang Cửa hàng, giữ nguyên bộ lọc và nguồn khách. */
export default async function ProductsAliasRedirect({
  searchParams
}: {
  searchParams: Promise<RawSearchParams>;
}) {
  const raw = await searchParams;
  permanentRedirect(
    withTrackingParams(
      buildCatalogHref("/cua-hang", { ...parseCatalogSearchParams(raw), q: undefined }),
      raw
    )
  );
}
