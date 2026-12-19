"use client";

import { useEffect, useState } from "react";
type IconProps = { className?: string; "aria-hidden"?: boolean | "true" | "false" };
const Check = ({ className }: IconProps) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
    <path d="M20 6 9 17l-5-5" />
  </svg>
);
const Copy = ({ className }: IconProps) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
    <path d="M8 8h12v12H8zM4 16V4h12" />
  </svg>
);
import type { StorePaymentInstructionsView } from "@/lib/order-confirmation";
import { renderVietQrDataUrl } from "@/lib/vietqr";
import { formatDateTimeVn, formatVnd } from "@/lib/format";

export function VietQrCard({
  instructions
}: {
  instructions: StorePaymentInstructionsView;
}) {
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [qrError, setQrError] = useState<string | null>(null);
  const [copiedField, setCopiedField] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    renderVietQrDataUrl(instructions.vietQrPayload)
      .then((url) => {
        if (active) {
          setQrDataUrl(url);
          setQrError(null);
        }
      })
      .catch(() => {
        if (active) {
          setQrDataUrl(null);
          setQrError("Không thể tạo mã QR cục bộ. Vui lòng chuyển khoản theo thông tin tài khoản bên cạnh.");
        }
      });
    return () => {
      active = false;
    };
  }, [instructions.vietQrPayload]);

  async function copyText(field: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(field);
      window.setTimeout(() => setCopiedField(null), 2000);
    } catch {
      // Ignore clipboard permission errors in restricted contexts.
    }
  }

  return (
    <section
      aria-label="Hướng dẫn chuyển khoản VietQR"
      className="rounded-none border border-[#EAEAEA] bg-white p-6"
    >
      <h2 className="text-xl font-bold text-[#0A0A0A]">Hướng dẫn chuyển khoản VietQR</h2>
      <p className="mt-1 text-sm text-[#474747]">
        Quét mã QR bằng ứng dụng ngân hàng hoặc nhập chính xác nội dung chuyển khoản bên dưới.
      </p>

      <div className="mt-5 grid gap-6 md:grid-cols-[260px_1fr] md:items-start">
        <div className="flex flex-col items-center justify-center rounded-none border border-[#EAEAEA] bg-[#FAF6F0] p-4">
          {qrDataUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={qrDataUrl}
              alt={`Mã VietQR chuyển khoản cho đơn ${instructions.transferContent}`}
              width={240}
              height={240}
              className="h-56 w-56 rounded-none border border-[#EAEAEA] bg-white p-2 sm:h-60 sm:w-60"
              data-testid="vietqr-image"
            />
          ) : qrError ? (
            <p className="text-center text-sm text-[var(--bad-fg)]">{qrError}</p>
          ) : (
            <div className="flex h-56 w-56 items-center justify-center text-sm text-[#474747] sm:h-60 sm:w-60">
              Đang tạo mã VietQR...
            </div>
          )}
        </div>

        <dl className="min-w-0 space-y-3 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EAEAEA] pb-2">
            <dt className="text-[#474747]">Ngân hàng</dt>
            <dd className="font-semibold text-[#0A0A0A]">{instructions.bankName}</dd>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EAEAEA] pb-2">
            <dt className="text-[#474747]">Số tài khoản</dt>
            <dd className="flex flex-wrap items-center gap-2 font-mono font-semibold text-[#0A0A0A]">
              <span className="break-all">{instructions.accountNumber}</span>
              <button
                type="button"
                onClick={() => copyText("accountNumber", instructions.accountNumber)}
                className="inline-flex items-center gap-1 rounded-[2px] border border-[#3B1F11] bg-white px-2 py-0.5 font-sans text-xs font-medium text-[#3B1F11] transition-colors hover:bg-[#3B1F11] hover:text-white focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)]"
                aria-label="Sao chép số tài khoản"
              >
                {copiedField === "accountNumber" ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-[var(--ok-fg)]" aria-hidden="true" />
                    Đã chép
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    Sao chép
                  </>
                )}
              </button>
            </dd>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EAEAEA] pb-2">
            <dt className="text-[#474747]">Chủ tài khoản</dt>
            <dd className="font-semibold text-[#0A0A0A]">{instructions.accountName}</dd>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EAEAEA] pb-2">
            <dt className="text-[#474747]">Số tiền cần chuyển</dt>
            <dd className="text-base font-bold text-[#DF0000]">{formatVnd(instructions.amountVnd)}</dd>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EAEAEA] pb-2">
            <dt className="text-[#474747]">Nội dung chuyển khoản</dt>
            <dd className="flex flex-wrap items-center gap-2 font-mono font-bold text-[#3B1F11]">
              <span className="break-all" data-testid="vietqr-transfer-content">
                {instructions.transferContent}
              </span>
              <button
                type="button"
                onClick={() => copyText("transferContent", instructions.transferContent)}
                className="inline-flex items-center gap-1 rounded-[2px] border border-[#3B1F11] bg-white px-2 py-0.5 font-sans text-xs font-medium text-[#3B1F11] transition-colors hover:bg-[#3B1F11] hover:text-white focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)]"
                aria-label="Sao chép nội dung chuyển khoản"
              >
                {copiedField === "transferContent" ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-[var(--ok-fg)]" aria-hidden="true" />
                    Đã chép
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    Sao chép
                  </>
                )}
              </button>
            </dd>
          </div>
          {instructions.dueAt ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <dt className="text-[#474747]">Hạn giữ đơn (giờ VN)</dt>
              <dd className="font-medium text-[#0A0A0A]">{formatDateTimeVn(instructions.dueAt)}</dd>
            </div>
          ) : null}
        </dl>
      </div>
    </section>
  );
}
