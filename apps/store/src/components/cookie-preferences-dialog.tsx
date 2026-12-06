"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import type { ConsentDecision, ConsentState } from "@/lib/analytics/consent";

export default function CookiePreferencesDialog({
  consentState,
  onClose,
  onSelectDecision
}: {
  consentState: ConsentState;
  onClose: () => void;
  onSelectDecision: (decision: ConsentDecision) => void;
}) {
  const dialogRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    dialogRef.current?.focus();
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        onClose();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#1C1917]/50 p-4"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="tp-cookie-dialog-title"
        data-testid="cookie-preferences-dialog"
        className="w-full max-w-lg rounded-2xl border border-[#DFD6C8] bg-white p-6 text-[#1C1917] shadow-2xl focus:outline-none"
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="tp-cookie-dialog-title" className="text-lg font-bold text-[#1C1917]">
              Cài đặt cookie
            </h2>
            <p className="mt-1 text-xs font-medium text-[#57534E]" data-testid="cookie-current-status">
              Trạng thái hiện tại:{" "}
              <span className="font-semibold text-[#1C1917]">
                {consentState === "granted"
                  ? "Đang đồng ý cookie phân tích"
                  : consentState === "denied"
                    ? "Đang từ chối cookie phân tích"
                    : "Chưa chọn"}
              </span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            data-testid="cookie-dialog-close"
            aria-label="Đóng cài đặt cookie"
            className="rounded-lg border border-[#DFD6C8] px-2.5 py-1 text-sm font-medium text-[#1C1917] hover:border-[#7C2D12] hover:text-[#7C2D12]"
          >
            Đóng
          </button>
        </div>

        <div className="mt-4 space-y-3 text-sm text-[#57534E]">
          <div className="rounded-xl border border-[#EFE7DB] bg-[#FAF7F2] p-3.5">
            <p className="font-semibold text-[#1C1917]">Cookie thiết yếu (luôn bật)</p>
            <p className="mt-1 text-xs leading-relaxed">
              Dùng cho giỏ hàng, bảo vệ CSRF, phiên đăng nhập và ghi nhận nguồn truy cập lần
              đầu không chứa thông tin cá nhân (<code className="font-mono">tp_utm</code>).
            </p>
          </div>
          <div className="rounded-xl border border-[#EFE7DB] bg-[#FAF7F2] p-3.5">
            <p className="font-semibold text-[#1C1917]">Cookie phân tích (Google Analytics 4)</p>
            <p className="mt-1 text-xs leading-relaxed">
              Lưu lựa chọn trong cookie <code className="font-mono">tp_consent</code> (180 ngày,
              không chứa PII). Chỉ khi bạn bấm <strong>Đồng ý</strong>, trình duyệt mới tải
              GA4 với Consent Mode v2 (chỉ bật <code className="font-mono">analytics_storage</code>
              , tắt toàn bộ tín hiệu quảng cáo).
            </p>
          </div>
          <p className="text-xs">
            Tìm hiểu thêm tại{" "}
            <Link
              href="/trang/chinh-sach-bao-mat"
              onClick={onClose}
              className="font-medium text-[#7C2D12] underline hover:text-[#62220D]"
            >
              Chính sách bảo mật thông tin
            </Link>
            .
          </p>
        </div>

        <div className="mt-5 flex flex-col gap-2.5 sm:flex-row">
          <button
            type="button"
            onClick={() => onSelectDecision("denied")}
            data-testid="cookie-dialog-reject"
            className="flex-1 rounded-lg border-2 border-[#7C2D12] bg-white px-4 py-2.5 text-sm font-semibold text-[#7C2D12] transition-colors hover:bg-[#FAF7F2] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7C2D12]"
          >
            Từ chối
          </button>
          <button
            type="button"
            onClick={() => onSelectDecision("granted")}
            data-testid="cookie-dialog-accept"
            className="flex-1 rounded-lg border-2 border-[#7C2D12] bg-[#7C2D12] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#62220D] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7C2D12]"
          >
            Đồng ý
          </button>
        </div>
      </div>
    </div>
  );
}
