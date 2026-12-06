"use client";

import Link from "next/link";
import type { StoreNavigation } from "@/lib/server-api";

export default function MobileNavPanel({
  navigation,
  onClose
}: {
  navigation: StoreNavigation | null;
  onClose: () => void;
}) {
  const topCategories = navigation?.categories ?? [];
  const collections = navigation?.collections ?? [];

  return (
    <div className="fixed inset-x-0 top-[65px] z-40 max-h-[calc(100dvh-65px)] overflow-y-auto border-b border-[#DFD6C8] bg-white px-4 py-4 shadow-lg lg:hidden">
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
              onClick={onClose}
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
                    onClick={onClose}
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
                onClick={onClose}
                className="block rounded px-2 py-1.5 text-[#1C1917] hover:bg-[#F3EDE4]"
              >
                {col.name}
              </Link>
            ))}
          </div>
        ) : null}

        <div className="space-y-1 border-t border-[#EFE7DB] pt-2">
          <Link href="/chat-lieu" onClick={onClose} className="block rounded px-2 py-1.5 font-medium text-[#1C1917] hover:bg-[#F3EDE4]">
            Chất liệu
          </Link>
          <Link href="/nghe-nhan" onClick={onClose} className="block rounded px-2 py-1.5 font-medium text-[#1C1917] hover:bg-[#F3EDE4]">
            Nghệ nhân
          </Link>
          <Link href="/kien-thuc" onClick={onClose} className="block rounded px-2 py-1.5 font-medium text-[#1C1917] hover:bg-[#F3EDE4]">
            Kiến thức trà
          </Link>
          <Link href="/tra-cuu-don" onClick={onClose} className="block rounded px-2 py-1.5 font-medium text-[#1C1917] hover:bg-[#F3EDE4]">
            Tra cứu đơn hàng
          </Link>
        </div>
      </nav>
    </div>
  );
}
