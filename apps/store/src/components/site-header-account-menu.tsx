"use client";

import Link from "next/link";
import { useEffect, type RefObject } from "react";

export default function SiteHeaderAccountMenu({
  containerRef,
  onClose
}: {
  containerRef?: RefObject<HTMLDivElement | null>;
  onClose: () => void;
}) {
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
          Tài khoản
        </p>
      </div>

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
