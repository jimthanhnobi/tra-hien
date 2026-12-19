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
      className="fixed inset-0 z-[80] flex items-center justify-center bg-[#24130B]/60 p-4"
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
        className="w-full max-w-lg rounded-[2px] border border-[var(--s-line)] bg-[var(--s-surface)] p-6 text-[var(--s-ink)] shadow-2xl focus:outline-none"
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="tp-cookie-dialog-title" className="text-lg font-bold text-[var(--s-ink)]">
              Cài đặt cookie
            </h2>
            <p className="mt-1 text-xs font-medium text-[var(--s-muted)]" data-testid="cookie-current-status">
              Trạng thái hiện tại:{" "}
              <span className="font-semibold text-[var(--s-ink)]">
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
            className="rounded-[3px] border border-[var(--s-line)] px-2.5 py-1 text-sm font-medium text-[var(--s-ink)] transition-colors hover:border-[var(--primary)] hover:text-[var(--primary)]"
          >
            Đóng
          </button>
        </div>

        <div className="mt-4 space-y-3 text-sm text-[var(--s-muted)]">
          <div className="rounded-[2px] border border-[var(--s-line)] bg-[var(--s-paper)] p-3.5">
            <p className="font-semibold text-[var(--s-ink)]">Cookie thiết yếu (luôn bật)</p>
            <p className="mt-1 text-xs leading-relaxed">
              Dùng cho giỏ hàng, bảo vệ CSRF, phiên đăng nhập và ghi nhận nguồn truy cập lần
              đầu không chứa thông tin cá nhân (<code className="font-mono">tp_utm</code>).
            </p>
          </div>
          <div className="rounded-[2px] border border-[var(--s-line)] bg-[var(--s-paper)] p-3.5">
            <p className="font-semibold text-[var(--s-ink)]">Cookie phân tích (Google Analytics 4)</p>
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
              className="font-semibold text-[#8A4B16] transition-colors hover:text-[#3B1F11]"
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
            className="flex-1 rounded-[3px] border-2 border-[var(--primary)] bg-[var(--s-surface)] px-4 py-2.5 text-sm font-semibold text-[var(--primary)] transition-colors hover:bg-[var(--s-paper)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)]"
          >
            Từ chối
          </button>
          <button
            type="button"
            onClick={() => onSelectDecision("granted")}
            data-testid="cookie-dialog-accept"
            className="flex-1 rounded-[3px] border-2 border-[var(--primary)] bg-[var(--primary)] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:border-[var(--primary-hover)] hover:bg-[var(--primary-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)]"
          >
            Đồng ý
          </button>
        </div>
      </div>
    </div>
  );
}
