"use client";

import Link from "next/link";
import { useEffect, useSyncExternalStore, type RefObject } from "react";
import {
  getServerStudioVisibleSnapshot,
  readStudioVisibleSnapshot,
  subscribeStudioVisible,
  toggleStudioVisible
} from "@/lib/preview-runtime";

export default function SiteHeaderAccountMenu({
  containerRef,
  onClose
}: {
  containerRef?: RefObject<HTMLDivElement | null>;
  onClose: () => void;
}) {
  const studioVisible = useSyncExternalStore(
    subscribeStudioVisible,
    readStudioVisibleSnapshot,
    getServerStudioVisibleSnapshot
  );

  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (containerRef?.current && e.target instanceof Node && !containerRef.current.contains(e.target)) {
        onClose();
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [containerRef, onClose]);

  return (
    <div
      role="menu"
      data-testid="header-account-menu"
      className="absolute right-0 top-full z-[60] mt-2 w-[272px] rounded-none border border-[#DFDCD4] bg-white py-1.5 text-[#232220] shadow-xl"
    >
      <div className="px-3.5 pb-1.5 pt-1">
        <p className="text-[10.5px] font-bold uppercase tracking-[0.12em] text-[#63605A]">
          Tài khoản &amp; Hiển thị
        </p>
      </div>

      <button
        type="button"
        role="menuitemcheckbox"
        aria-checked={studioVisible}
        data-testid="account-studio-toggle"
        onClick={() => toggleStudioVisible()}
        className="flex w-full cursor-pointer items-center justify-between gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-[#F6F5F1] focus-visible:bg-[#F6F5F1] focus-visible:outline-none"
      >
        <span className="flex min-w-0 items-start gap-2.5">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="mt-0.5 h-4 w-4 shrink-0 text-[var(--primary)]" aria-hidden="true">
            <line x1="21" x2="14" y1="4" y2="4" /><line x1="10" x2="3" y1="4" y2="4" /><line x1="21" x2="12" y1="12" y2="12" /><line x1="8" x2="3" y1="12" y2="12" /><line x1="21" x2="16" y1="20" y2="20" /><line x1="12" x2="3" y1="20" y2="20" /><line x1="14" x2="14" y1="2" y2="6" /><line x1="8" x2="8" y1="10" y2="14" /><line x1="16" x2="16" y1="18" y2="22" />
          </svg>
          <span className="min-w-0">
            <span className="block text-[13px] font-semibold text-[#232220]">
              Tùy chỉnh giao diện
            </span>
            <span className="block text-[11px] text-[#63605A]">
              {studioVisible ? "Đang bật thanh chỉnh mẫu" : "Đang ẩn · dùng bản chuẩn"}
            </span>
          </span>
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

      <div className="my-1 border-t border-[#EFECE5]" />

      <Link
        href="/tai-khoan"
        prefetch={false}
        role="menuitem"
        onClick={onClose}
        className="flex items-center gap-2.5 px-3.5 py-2 text-[13px] font-medium text-[#232220] transition-colors hover:bg-[#F6F5F1] hover:text-[var(--primary)] focus-visible:bg-[#F6F5F1] focus-visible:outline-none"
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4 shrink-0 text-[#63605A]" aria-hidden="true">
          <path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2" /><circle cx="12" cy="7" r="4" />
        </svg>
        <span>Quản lý tài khoản</span>
      </Link>

      <Link
        href="/tra-cuu-don"
        prefetch={false}
        role="menuitem"
        onClick={onClose}
        className="flex items-center gap-2.5 px-3.5 py-2 text-[13px] font-medium text-[#232220] transition-colors hover:bg-[#F6F5F1] hover:text-[var(--primary)] focus-visible:bg-[#F6F5F1] focus-visible:outline-none"
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4 shrink-0 text-[#63605A]" aria-hidden="true">
          <circle cx="11" cy="11" r="8" /><path d="m21 21-4.3-4.3" />
        </svg>
        <span>Tra cứu đơn hàng</span>
      </Link>
    </div>
  );
}
