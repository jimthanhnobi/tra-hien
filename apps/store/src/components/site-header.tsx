"use client";

import { useState } from "react";
import Link from "next/link";
import { Menu, PackageSearch, Search, ShoppingBag, User, X } from "lucide-react";
import type { PublicSettings, StoreNavigation } from "@/lib/server-api";
import { useStoreCart } from "@/components/store-cart-context";

export function SiteHeader({
  navigation,
  settings
}: {
  navigation: StoreNavigation | null;
  settings: PublicSettings | null;
}) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const { totalQuantity } = useStoreCart();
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
          <button
            type="button"
            onClick={() => setMobileOpen((prev) => !prev)}
            className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-[#DFD6C8] bg-white text-[#1C1917] lg:hidden"
            aria-label={mobileOpen ? "Đóng menu điều hướng" : "Mở menu điều hướng"}
            aria-expanded={mobileOpen}
          >
            {mobileOpen ? <X className="h-5 w-5" aria-hidden="true" /> : <Menu className="h-5 w-5" aria-hidden="true" />}
          </button>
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
              <Search className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </form>

        <div className="flex items-center gap-2 sm:gap-3">
          <Link
            href="/tra-cuu-don"
            className="hidden items-center gap-1.5 rounded-lg px-2.5 py-2 text-sm font-medium text-[#1C1917] hover:bg-[#F3EDE4] sm:inline-flex"
          >
            <PackageSearch className="h-4 w-4 text-[#7C2D12]" aria-hidden="true" />
            <span>Tra đơn</span>
          </Link>
          <Link
            href="/tai-khoan"
            className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-2 text-sm font-medium text-[#1C1917] hover:bg-[#F3EDE4]"
          >
            <User className="h-4 w-4 text-[#7C2D12]" aria-hidden="true" />
            <span className="sr-only sm:not-sr-only">Tài khoản</span>
          </Link>
          <Link
            href="/gio-hang"
            className="relative inline-flex items-center gap-1.5 rounded-lg bg-[#7C2D12] px-3 py-2 text-sm font-medium text-white hover:bg-[#62220D]"
            data-testid="header-cart-link"
          >
            <ShoppingBag className="h-4 w-4" aria-hidden="true" />
            <span className="sr-only sm:not-sr-only">Giỏ hàng</span>
            <span
              data-testid="header-cart-badge"
              className="inline-flex min-w-5 items-center justify-center rounded-full bg-white px-1.5 text-xs font-bold text-[#7C2D12]"
            >
              {totalQuantity}
            </span>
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

      {mobileOpen ? (
        <div className="border-t border-[#DFD6C8] bg-white px-4 py-4 lg:hidden">
          <form
            action="/tim-kiem"
            method="get"
            role="search"
            aria-label="Tìm kiếm trà cụ trên di động"
            className="mb-4 flex gap-2"
          >
            <label htmlFor="mobile-search-input" className="sr-only">
              Tìm kiếm sản phẩm
            </label>
            <input
              id="mobile-search-input"
              name="q"
              type="search"
              placeholder="Tìm sản phẩm..."
              className="w-full rounded-lg border border-[#DFD6C8] bg-[#FAF7F2] px-3 py-2 text-sm text-[#1C1917]"
            />
            <button
              type="submit"
              className="rounded-lg bg-[#7C2D12] px-3 py-2 text-sm font-medium text-white"
            >
              Tìm
            </button>
          </form>

          <nav aria-label="Điều hướng di động" className="space-y-2 text-sm">
            {topCategories.map((cat) => (
              <div key={cat.slug}>
                <Link
                  href={`/danh-muc/${cat.slug}`}
                  onClick={() => setMobileOpen(false)}
                  className="block rounded px-2 py-1.5 font-medium text-[#1C1917] hover:bg-[#F3EDE4]"
                >
                  {cat.name}
                </Link>
                {cat.children && cat.children.length > 0 ? (
                  <div className="ml-4 space-y-1">
                    {cat.children.map((child) => (
                      <Link
                        key={child.slug}
                        href={`/danh-muc/${child.slug}`}
                        onClick={() => setMobileOpen(false)}
                        className="block rounded px-2 py-1 text-[#57534E] hover:bg-[#F3EDE4]"
                      >
                        {child.name}
                      </Link>
                    ))}
                  </div>
                ) : null}
              </div>
            ))}

            {collections.length > 0 ? (
              <div className="border-t border-[#EFE7DB] pt-2">
                <p className="px-2 pb-1 text-xs font-semibold uppercase tracking-wider text-[#57534E]">
                  Bộ sưu tập
                </p>
                {collections.map((col) => (
                  <Link
                    key={col.slug}
                    href={`/bo-suu-tap/${col.slug}`}
                    onClick={() => setMobileOpen(false)}
                    className="block rounded px-2 py-1.5 text-[#1C1917] hover:bg-[#F3EDE4]"
                  >
                    {col.name}
                  </Link>
                ))}
              </div>
            ) : null}

            <div className="border-t border-[#EFE7DB] pt-2 space-y-1">
              <Link
                href="/chat-lieu"
                onClick={() => setMobileOpen(false)}
                className="block rounded px-2 py-1.5 font-medium text-[#1C1917] hover:bg-[#F3EDE4]"
              >
                Chất liệu
              </Link>
              <Link
                href="/nghe-nhan"
                onClick={() => setMobileOpen(false)}
                className="block rounded px-2 py-1.5 font-medium text-[#1C1917] hover:bg-[#F3EDE4]"
              >
                Nghệ nhân
              </Link>
              <Link
                href="/kien-thuc"
                onClick={() => setMobileOpen(false)}
                className="block rounded px-2 py-1.5 font-medium text-[#1C1917] hover:bg-[#F3EDE4]"
              >
                Kiến thức trà
              </Link>
              <Link
                href="/tra-cuu-don"
                onClick={() => setMobileOpen(false)}
                className="block rounded px-2 py-1.5 font-medium text-[#1C1917] hover:bg-[#F3EDE4]"
              >
                Tra cứu đơn hàng
              </Link>
            </div>
          </nav>
        </div>
      ) : null}
    </header>
  );
}
