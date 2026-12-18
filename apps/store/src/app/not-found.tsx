import { headers } from "next/headers";
import Link from "next/link";
import { getStoreNavigation, getStoreProducts } from "@/lib/server-api";
import { reportStoreNotFound, STORE_REQUEST_PATH_HEADER } from "@/lib/seo/not-found";
import { ProductCard } from "@/components/product-card";

export default async function StoreNotFound() {
  const reqHeaders = await headers();
  const [navigation, newest] = await Promise.all([
    getStoreNavigation(),
    getStoreProducts(new URLSearchParams({ sort: "newest", page: "1", pageSize: "4" })),
    reportStoreNotFound({
      path: reqHeaders.get(STORE_REQUEST_PATH_HEADER),
      referer: reqHeaders.get("referer"),
      host: reqHeaders.get("x-forwarded-host") ?? reqHeaders.get("host"),
      userAgent: reqHeaders.get("user-agent")
    })
  ]);

  const categories = navigation?.categories ?? [];
  const products = newest.data?.items ?? [];

  return (
    <div className="space-y-10 py-6">
      <section className="rounded-none border border-[#EAEAEA] bg-white p-8 text-center">
        <p className="text-xs font-bold uppercase tracking-widest text-[#8A4B16]">Lỗi 404</p>
        <h1 className="mt-2 text-2xl font-bold text-[#0A0A0A] sm:text-3xl">
          Không tìm thấy trang bạn yêu cầu
        </h1>
        <p className="mx-auto mt-3 max-w-xl text-sm text-[#474747]">
          Đường dẫn có thể đã thay đổi hoặc sản phẩm đã được lưu trữ. Bạn có thể tìm kiếm trà cụ hoặc khám phá các danh mục nổi bật bên dưới.
        </p>

        <form
          action="/tim-kiem"
          method="get"
          role="search"
          aria-label="Tìm kiếm từ trang 404"
          className="mx-auto mt-6 flex max-w-md gap-2"
        >
          <label htmlFor="not-found-search" className="sr-only">
            Từ khóa tìm kiếm
          </label>
          <input
            id="not-found-search"
            name="q"
            type="search"
            placeholder="Tìm ấm tử sa, chất liệu, nghệ nhân..."
            className="w-full rounded-[2px] border border-[#CCCCCC] bg-white px-3.5 py-2.5 text-sm text-[#0A0A0A] placeholder:text-[#474747]"
          />
          <button
            type="submit"
            className="shrink-0 rounded-[2px] bg-[#3B1F11] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#9E661F]"
          >
            Tìm kiếm
          </button>
        </form>

        <div className="mt-6 flex flex-wrap items-center justify-center gap-2">
          <Link
            href="/"
            className="rounded-[2px] border border-[#3B1F11] px-4 py-2 text-sm font-semibold text-[#3B1F11] transition-colors hover:bg-[#3B1F11] hover:text-white"
          >
            Về trang chủ
          </Link>
          {categories.slice(0, 5).map((cat) => (
            <Link
              key={cat.slug}
              href={`/danh-muc/${cat.slug}`}
              className="rounded-[2px] border border-[#EAEAEA] bg-[#FAF6F0] px-3.5 py-2 text-sm font-medium text-[#0A0A0A] transition-colors hover:border-[#3B1F11] hover:text-[#3B1F11]"
            >
              {cat.name}
            </Link>
          ))}
        </div>
      </section>

      {products.length > 0 ? (
        <section aria-label="Sản phẩm mới">
          <h2 className="mb-4 border-b border-[#EAEAEA] pb-2.5 text-lg font-bold uppercase tracking-wide text-[#3B1F11]">
            Tác phẩm mới về
          </h2>
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {products.map((product) => (
              <ProductCard key={product.slug} product={product} />
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}
