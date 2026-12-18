"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import type { PublicSettings, StoreNavigation } from "@/lib/server-api";

function NavIcon({
  name,
  className = "h-4 w-4"
}: {
  name: "chevron" | "message" | "phone" | "search" | "sliders" | "close";
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.9}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      {name === "chevron" ? <path d="m6 9 6 6 6-6" /> : null}
      {name === "search" ? (
        <>
          <circle cx="11" cy="11" r="8" />
          <path d="m21 21-4.3-4.3" />
        </>
      ) : null}
      {name === "close" ? <path d="M18 6 6 18M6 6l12 12" /> : null}
      {name === "sliders" ? (
        <>
          <path d="M21 4h-7M10 4H3M21 12h-9M8 12H3M21 20h-5M12 20H3M14 2v4M8 10v4M16 18v4" />
        </>
      ) : null}
      {name === "phone" ? (
        <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z" />
      ) : null}
      {name === "message" ? <path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z" /> : null}
    </svg>
  );
}
import {
  getServerStudioVisibleSnapshot,
  readStudioVisibleSnapshot,
  subscribeStudioVisible,
  toggleStudioVisible
} from "@/lib/preview-runtime";

function toSafeHttpsUrl(raw: string | null | undefined): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function toSafeTelHref(raw: string | null | undefined): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  const digits = trimmed.replace(/\D/g, "");
  if (digits.length < 8) return null;
  const normalized = trimmed.startsWith("+") ? `+${digits}` : digits;
  return `tel:${normalized}`;
}

export default function MobileNavPanel({
  navigation,
  settings,
  onClose
}: {
  navigation: StoreNavigation | null;
  settings?: PublicSettings | null;
  onClose: () => void;
}) {
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const [expandedKeys, setExpandedKeys] = useState<Record<string, boolean>>({});
  const studioVisible = useSyncExternalStore(
    subscribeStudioVisible,
    readStudioVisibleSnapshot,
    getServerStudioVisibleSnapshot
  );
  const topCategories = navigation?.categories ?? [];
  const collections = navigation?.collections ?? [];
  const site = settings?.site;
  const hotline = site?.hotline?.trim() || null;
  const safeTelHref = toSafeTelHref(hotline);
  const safeZaloUrl = toSafeHttpsUrl(site?.zaloUrl);

  const toggleExpand = (key: string) => {
    setExpandedKeys((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  useEffect(() => {
    closeButtonRef.current?.focus();
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        onClose();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  if (typeof document === "undefined") {
    return null;
  }

  return createPortal(
    <div
      className="fixed inset-0 z-[60] flex lg:hidden"
      role="dialog"
      aria-modal="true"
      aria-label="Menu điều hướng"
    >
      <div
        className="fixed inset-0 bg-[#232220]/55"
        onClick={onClose}
        aria-hidden="true"
      />

      <div className="relative z-10 flex h-full w-[280px] max-w-[85vw] flex-col bg-[#F6F5F1] text-[#232220] shadow-2xl">
        <div className="flex items-center gap-2 border-b border-[#DFDCD4] bg-[#ECE9E2] p-3">
          <form
            action="/tim-kiem"
            method="get"
            role="search"
            aria-label="Tìm kiếm trà cụ trên di động"
            className="flex flex-1 items-center rounded-full border border-[#DFDCD4] bg-white px-3 focus-within:border-[#3B1F11]"
          >
            <label htmlFor="mobile-search-input" className="sr-only">
              Tìm kiếm sản phẩm
            </label>
            <input
              id="mobile-search-input"
              name="q"
              type="search"
              placeholder="Tìm ấm, trà cụ…"
              className="h-9 w-full bg-transparent text-sm text-[#232220] placeholder:text-[#63605A] focus:outline-none"
            />
            <button
              type="submit"
              aria-label="Tìm kiếm"
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center text-[#5A5853] transition-colors hover:text-[#232220]"
            >
              <NavIcon name="search" className="h-4 w-4" />
            </button>
          </form>

          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            aria-label="Đóng menu"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[4px] border border-[#DFDCD4] bg-white text-[#232220] transition-colors hover:bg-[#F6F5F1] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tea-btn)]"
          >
            <NavIcon name="close" className="h-4 w-4" />
          </button>
        </div>

        <nav
          aria-label="Điều hướng di động"
          className="flex-1 overflow-y-auto bg-white text-[13.5px]"
        >
          {topCategories.map((cat) => {
            const hasChildren = Boolean(cat.children && cat.children.length > 0);
            const isExpanded = Boolean(expandedKeys[`cat:${cat.slug}`]);
            return (
              <div key={cat.slug} className="border-b border-[#EFECE5]">
                <div className="flex items-center">
                  <Link
                    href={`/danh-muc/${cat.slug}`}
                    onClick={onClose}
                    className="flex-1 px-4 py-3 font-medium text-[#232220] transition-colors hover:bg-[#F6F5F1] hover:text-[#3B1F11]"
                  >
                    {cat.name}
                  </Link>
                  {hasChildren ? (
                    <button
                      type="button"
                      onClick={() => toggleExpand(`cat:${cat.slug}`)}
                      aria-expanded={isExpanded}
                      aria-label={
                        isExpanded
                          ? `Thu gọn ${cat.name}`
                          : `Mở rộng ${cat.name}`
                      }
                      className="inline-flex h-11 w-11 shrink-0 items-center justify-center border-l border-[#EFECE5] text-[#63605A] transition-colors hover:bg-[#F6F5F1] hover:text-[#232220]"
                    >
                      <NavIcon
                        name="chevron"
                        className={`h-4 w-4 transition-transform ${
                          isExpanded ? "rotate-180" : ""
                        }`}
                      />
                    </button>
                  ) : null}
                </div>
                {hasChildren && isExpanded ? (
                  <div className="border-t border-[#EFECE5] bg-[#F6F5F1]">
                    {cat.children!.map((child) => (
                      <Link
                        key={child.slug}
                        href={`/danh-muc/${child.slug}`}
                        onClick={onClose}
                        className="block border-b border-[#EFECE5] py-2.5 pl-7 pr-4 text-[13px] text-[#5A5853] transition-colors last:border-b-0 hover:text-[#232220]"
                      >
                        {child.name}
                      </Link>
                    ))}
                  </div>
                ) : null}
              </div>
            );
          })}

          {collections.length > 0 ? (
            <div className="border-b border-[#EFECE5]">
              <button
                type="button"
                onClick={() => toggleExpand("collections")}
                aria-expanded={Boolean(expandedKeys.collections)}
                className="flex w-full items-center justify-between px-4 py-3 text-left font-medium text-[#232220] transition-colors hover:bg-[#F6F5F1] hover:text-[#3B1F11]"
              >
                <span>Bộ sưu tập</span>
                <NavIcon
                  name="chevron"
                  className={`h-4 w-4 text-[#63605A] transition-transform ${
                    expandedKeys.collections ? "rotate-180" : ""
                  }`}
                />
              </button>
              {expandedKeys.collections ? (
                <div className="border-t border-[#EFECE5] bg-[#F6F5F1]">
                  {collections.map((col) => (
                    <Link
                      key={col.slug}
                      href={`/bo-suu-tap/${col.slug}`}
                      onClick={onClose}
                      className="block border-b border-[#EFECE5] py-2.5 pl-7 pr-4 text-[13px] text-[#5A5853] transition-colors last:border-b-0 hover:text-[#232220]"
                    >
                      {col.name}
                    </Link>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}

          <Link
            href="/chat-lieu"
            onClick={onClose}
            className="block border-b border-[#EFECE5] px-4 py-3 font-medium text-[#232220] transition-colors hover:bg-[#F6F5F1] hover:text-[#3B1F11]"
          >
            Chất liệu
          </Link>
          <Link
            href="/nghe-nhan"
            onClick={onClose}
            className="block border-b border-[#EFECE5] px-4 py-3 font-medium text-[#232220] transition-colors hover:bg-[#F6F5F1] hover:text-[#3B1F11]"
          >
            Nghệ nhân
          </Link>
          <Link
            href="/kien-thuc"
            onClick={onClose}
            className="block border-b border-[#EFECE5] px-4 py-3 font-medium text-[#232220] transition-colors hover:bg-[#F6F5F1] hover:text-[#3B1F11]"
          >
            Chuyện trà
          </Link>
          <Link
            href="/trang/gioi-thieu"
            onClick={onClose}
            className="block border-b border-[#EFECE5] px-4 py-3 font-medium text-[#232220] transition-colors hover:bg-[#F6F5F1] hover:text-[#3B1F11]"
          >
            Giới thiệu
          </Link>
          <Link
            href="/tra-cuu-don"
            onClick={onClose}
            className="block border-b border-[#EFECE5] px-4 py-3 font-medium text-[#232220] transition-colors hover:bg-[#F6F5F1] hover:text-[#3B1F11]"
          >
            Tra cứu đơn hàng
          </Link>
          <Link
            href="/tai-khoan"
            onClick={onClose}
            className="block border-b border-[#EFECE5] px-4 py-3 font-medium text-[#232220] transition-colors hover:bg-[#F6F5F1] hover:text-[#3B1F11]"
          >
            Tài khoản
          </Link>
          <div className="border-b border-[#EFECE5] bg-[#FAF8F4] px-4 py-3">
            <button
              type="button"
              role="switch"
              aria-checked={studioVisible}
              data-testid="mobile-account-studio-toggle"
              onClick={() => toggleStudioVisible()}
              className="flex w-full cursor-pointer items-center justify-between gap-3 text-left"
            >
              <span className="flex min-w-0 items-center gap-2 font-medium text-[#232220]">
                <NavIcon name="sliders" className="h-4 w-4 shrink-0 text-[var(--primary)]" />
                <span className="truncate">Tùy chỉnh giao diện</span>
              </span>
              <span
                aria-hidden="true"
                className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors duration-200 ${
                  studioVisible ? "bg-[#1B5E3F]" : "bg-[#D4CFC5]"
                }`}
              >
                <span
                  className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-sm transition-transform duration-200 ${
                    studioVisible ? "translate-x-[18px]" : "translate-x-[3px]"
                  }`}
                />
              </span>
            </button>
          </div>
        </nav>

        {(safeTelHref && hotline) || safeZaloUrl ? (
          <div className="space-y-2 border-t border-[#DFDCD4] bg-[#ECE9E2] px-4 py-3 text-xs">
            {safeTelHref && hotline ? (
              <a
                href={safeTelHref}
                className="flex items-center gap-2 font-semibold text-[#232220] transition-colors hover:text-[#3B1F11]"
              >
                <NavIcon name="phone" className="h-4 w-4 shrink-0 text-[#3B1F11]" />
                <span>Tư vấn: {hotline}</span>
              </a>
            ) : null}
            {safeZaloUrl ? (
              <a
                href={safeZaloUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-2 font-medium text-[#5A5853] transition-colors hover:text-[#232220]"
              >
                <NavIcon name="message" className="h-4 w-4 shrink-0" />
                <span>Zalo tư vấn trực tuyến</span>
              </a>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>,
    document.body
  );
}
