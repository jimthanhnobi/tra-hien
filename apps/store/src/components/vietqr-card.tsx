"use client";

import { useEffect, useState } from "react";
import { Check, Copy } from "lucide-react";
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
      className="rounded-xl border border-[#DFD6C8] bg-white p-6"
    >
      <h2 className="text-xl font-bold text-[#1C1917]">Hướng dẫn chuyển khoản VietQR</h2>
      <p className="mt-1 text-sm text-[#57534E]">
        Quét mã QR bằng ứng dụng ngân hàng hoặc nhập chính xác nội dung chuyển khoản bên dưới.
      </p>

      <div className="mt-5 grid gap-6 md:grid-cols-[260px_1fr] md:items-start">
        <div className="flex flex-col items-center justify-center rounded-lg border border-[#DFD6C8] bg-[#FAF7F2] p-4">
          {qrDataUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={qrDataUrl}
              alt={`Mã VietQR chuyển khoản cho đơn ${instructions.transferContent}`}
              width={240}
              height={240}
              className="h-60 w-60 rounded bg-white p-2"
              data-testid="vietqr-image"
            />
          ) : qrError ? (
            <p className="text-center text-sm text-[#7C2D12]">{qrError}</p>
          ) : (
            <div className="flex h-60 w-60 items-center justify-center text-sm text-[#57534E]">
              Đang tạo mã VietQR...
            </div>
          )}
        </div>

        <dl className="space-y-3 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#F3EDE4] pb-2">
            <dt className="text-[#57534E]">Ngân hàng</dt>
            <dd className="font-semibold text-[#1C1917]">{instructions.bankName}</dd>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#F3EDE4] pb-2">
            <dt className="text-[#57534E]">Số tài khoản</dt>
            <dd className="flex items-center gap-2 font-mono font-semibold text-[#1C1917]">
              <span>{instructions.accountNumber}</span>
              <button
                type="button"
                onClick={() => copyText("accountNumber", instructions.accountNumber)}
                className="inline-flex items-center gap-1 rounded border border-[#DFD6C8] px-2 py-0.5 text-xs font-sans font-medium text-[#1C1917] hover:bg-[#F3EDE4]"
                aria-label="Sao chép số tài khoản"
              >
                {copiedField === "accountNumber" ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-[#14532D]" aria-hidden="true" />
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
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#F3EDE4] pb-2">
            <dt className="text-[#57534E]">Chủ tài khoản</dt>
            <dd className="font-semibold text-[#1C1917]">{instructions.accountName}</dd>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#F3EDE4] pb-2">
            <dt className="text-[#57534E]">Số tiền cần chuyển</dt>
            <dd className="text-base font-bold text-[#7C2D12]">{formatVnd(instructions.amountVnd)}</dd>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#F3EDE4] pb-2">
            <dt className="text-[#57534E]">Nội dung chuyển khoản</dt>
            <dd className="flex items-center gap-2 font-mono font-bold text-[#7C2D12]">
              <span data-testid="vietqr-transfer-content">{instructions.transferContent}</span>
              <button
                type="button"
                onClick={() => copyText("transferContent", instructions.transferContent)}
                className="inline-flex items-center gap-1 rounded border border-[#DFD6C8] px-2 py-0.5 text-xs font-sans font-medium text-[#1C1917] hover:bg-[#F3EDE4]"
                aria-label="Sao chép nội dung chuyển khoản"
              >
                {copiedField === "transferContent" ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-[#14532D]" aria-hidden="true" />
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
              <dt className="text-[#57534E]">Hạn giữ đơn (giờ VN)</dt>
              <dd className="font-medium text-[#1C1917]">{formatDateTimeVn(instructions.dueAt)}</dd>
            </div>
          ) : null}
        </dl>
      </div>
    </section>
  );
}
