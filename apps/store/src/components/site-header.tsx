import Link from "next/link";
import type { PublicSettings, StoreNavigation } from "@/lib/server-api";
import { HeaderCartBadge, MobileNavDrawer } from "@/components/site-header-client";

export function SiteHeader({
  navigation,
  settings
}: {
  navigation: StoreNavigation | null;
  settings: PublicSettings | null;
}) {
  const brandName = settings?.site?.name?.trim() || "Trà Hiên";
  const topCategories = navigation?.categories ?? [];
  const collections = navigation?.collections ?? [];

  return (
    <header className="sticky top-0 z-40 border-b border-[#DFD6C8] bg-[#FAF7F2]/95 backdrop-blur">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-3 focus:z-50 focus:rounded focus:bg-[#7C2D12] focus:px-3 focus:py-2 focus:text-sm focus:font-medium focus:text-white"
      >
        Chuyển tới nội dung chính
      </a>

      <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
        <div className="flex items-center gap-3">
          <MobileNavDrawer navigation={navigation} />
          <Link
            href="/"
            className="font-serif-store text-xl font-bold tracking-tight text-[#1C1917] hover:text-[#7C2D12]"
          >
            {brandName}
          </Link>
        </div>

        <form
          action="/tim-kiem"
          method="get"
          role="search"
          aria-label="Tìm kiếm trà cụ"
          className="hidden max-w-md flex-1 items-center lg:flex"
        >
          <label htmlFor="header-search-input" className="sr-only">
            Tìm kiếm sản phẩm
          </label>
          <div className="relative w-full">
            <input
              id="header-search-input"
              name="q"
              type="search"
              placeholder="Tìm ấm tử sa, nghệ nhân, chất đất..."
              className="w-full rounded-lg border border-[#DFD6C8] bg-white py-2 pl-3.5 pr-10 text-sm text-[#1C1917] placeholder:text-[#57534E] focus:border-[#7C2D12] focus:outline-none"
            />
            <button
              type="submit"
              aria-label="Tìm kiếm"
              className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-1.5 text-[#57534E] hover:text-[#7C2D12]"
            >
              <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="11" cy="11" r="8" />
                <path d="m21 21-4.3-4.3" />
              </svg>
            </button>
          </div>
        </form>

        <div className="flex items-center gap-2 sm:gap-3">
          <Link
            href="/tra-cuu-don"
            className="hidden items-center gap-1.5 rounded-lg px-2.5 py-2 text-sm font-medium text-[#1C1917] hover:bg-[#F3EDE4] sm:inline-flex"
          >
            <svg className="h-4 w-4 text-[#7C2D12]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M21 10V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l2-1.14" />
              <circle cx="18.5" cy="15.5" r="2.5" />
              <path d="M20.27 17.27 22 19" />
            </svg>
            <span>Tra đơn</span>
          </Link>
          <Link
            href="/tai-khoan"
            className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-2 text-sm font-medium text-[#1C1917] hover:bg-[#F3EDE4]"
          >
            <svg className="h-4 w-4 text-[#7C2D12]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2" />
              <circle cx="12" cy="7" r="4" />
            </svg>
            <span className="sr-only sm:not-sr-only">Tài khoản</span>
          </Link>
          <Link
            href="/gio-hang"
            className="relative inline-flex items-center gap-1.5 rounded-lg bg-[#7C2D12] px-3 py-2 text-sm font-medium text-white hover:bg-[#62220D]"
            data-testid="header-cart-link"
          >
            <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z" />
              <path d="M3 6h18" />
              <path d="M16 10a4 4 0 0 1-8 0" />
            </svg>
            <span className="sr-only sm:not-sr-only">Giỏ hàng</span>
            <HeaderCartBadge />
            <span className="sr-only"> sản phẩm</span>
          </Link>
        </div>
      </div>

      <nav
        aria-label="Điều hướng chính"
        className="hidden border-t border-[#EFE7DB] bg-white lg:block"
      >
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-6 px-6 py-2.5 text-sm font-medium text-[#1C1917]">
          {topCategories.map((cat) => (
            <Link
              key={cat.slug}
              href={`/danh-muc/${cat.slug}`}
              className="hover:text-[#7C2D12]"
            >
              {cat.name}
            </Link>
          ))}
          {collections.slice(0, 3).map((col) => (
            <Link
              key={col.slug}
              href={`/bo-suu-tap/${col.slug}`}
              className="text-[#57534E] hover:text-[#7C2D12]"
            >
              {col.name}
            </Link>
          ))}
          <Link href="/chat-lieu" className="hover:text-[#7C2D12]">
            Chất liệu
          </Link>
          <Link href="/nghe-nhan" className="hover:text-[#7C2D12]">
            Nghệ nhân
          </Link>
          <Link href="/kien-thuc" className="hover:text-[#7C2D12]">
            Kiến thức trà
          </Link>
        </div>
      </nav>
    </header>
  );
}
