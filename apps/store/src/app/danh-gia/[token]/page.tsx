import type { Metadata } from "next";
import Link from "next/link";
import { getStoreReviewRequest, isUpstreamOutage } from "@/lib/server-api";
import { ReviewSubmitClient } from "@/components/review-submit-client";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Đánh giá sản phẩm — Trà Tâm Giao",
  description: "Gửi đánh giá sản phẩm từ người mua thật tại Trà Tâm Giao.",
  robots: {
    index: false,
    follow: false
  }
};

export default async function ReviewSubmissionPage({
  params
}: {
  params: Promise<{ token: string }>;
}) {
  const { token: rawToken } = await params;
  const token = decodeURIComponent(rawToken);
  const res = await getStoreReviewRequest(token);

  if (isUpstreamOutage(res)) {
    return (
      <div className="mx-auto max-w-2xl space-y-6 rounded-none border border-[#EAEAEA] bg-white p-8">
        <h1 className="text-2xl font-bold text-[#0A0A0A]">Chưa kiểm tra được liên kết đánh giá</h1>
        <p data-testid="review-check-failed" className="text-sm leading-relaxed text-[#474747]">
          Hệ thống đang gián đoạn nên chưa mở được liên kết của bạn. Liên kết có thể vẫn còn dùng được,
          vui lòng thử lại sau ít phút.
        </p>
        <div>
          {/* Plain link on purpose: a full reload asks the server again. */}
          <a
            href={`/danh-gia/${encodeURIComponent(token)}`}
            className="inline-flex rounded-[2px] bg-[#3B1F11] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#522C19] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)]"
          >
            Thử lại
          </a>
        </div>
      </div>
    );
  }

  if (res.status !== 200 || !res.data) {
    return (
      <div className="mx-auto max-w-2xl space-y-6 rounded-none border border-[#EAEAEA] bg-white p-8">
        <h1 className="text-2xl font-bold text-[#0A0A0A]">Liên kết đánh giá không khả dụng</h1>
        <p data-testid="review-token-error" className="text-sm leading-relaxed text-[#474747]">
          Liên kết đánh giá không hợp lệ, đã hết hạn (quá 60 ngày) hoặc đơn hàng không còn đủ điều
          kiện gửi đánh giá.
        </p>
        <div>
          <Link
            href="/"
            className="inline-flex rounded-[2px] bg-[#3B1F11] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#522C19] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)]"
          >
            Về trang chủ Trà Tâm Giao
          </Link>
        </div>
      </div>
    );
  }

  const request = res.data;

  if (request.alreadySubmitted) {
    return (
      <div className="mx-auto max-w-2xl space-y-6 rounded-none border border-[#EAEAEA] bg-white p-8">
        <h1 className="text-2xl font-bold text-[#0A0A0A]">Cảm ơn bạn đã đánh giá</h1>
        <p data-testid="review-already-submitted" className="text-sm leading-relaxed text-[#474747]">
          Bạn đã gửi đánh giá cho <strong className="text-[#0A0A0A]">{request.productName}</strong> (đơn hàng{" "}
          <strong className="text-[#0A0A0A]">#{request.orderCode}</strong>). Đánh giá sẽ hiển thị công khai sau khi được Trà
          Tâm Giao kiểm duyệt.
        </p>
        <div>
          <Link
            href={`/san-pham/${request.productSlug}`}
            className="inline-flex rounded-[2px] bg-[#3B1F11] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#522C19] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)]"
          >
            Xem sản phẩm
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div className="rounded-none border border-[#EAEAEA] bg-white p-6 sm:p-8">
        <p className="text-xs font-semibold uppercase tracking-wider text-[#8A4B16]">
          Đánh giá người mua thật · Đơn #{request.orderCode}
        </p>
        <h1 className="mt-1 break-words text-2xl font-bold text-[#0A0A0A]">{request.productName}</h1>
        {request.variantName ? (
          <p className="mt-1 text-sm text-[#474747]">Phiên bản: {request.variantName}</p>
        ) : null}

        <div className="mt-6">
          <ReviewSubmitClient token={token} request={request} />
        </div>
      </div>
    </div>
  );
}
