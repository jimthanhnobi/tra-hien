import type { Metadata } from "next";
import Link from "next/link";
import { getStoreReviewRequest } from "@/lib/server-api";
import { ReviewSubmitClient } from "@/components/review-submit-client";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Đánh giá sản phẩm — Trà Hiên",
  description: "Gửi đánh giá sản phẩm từ người mua thật tại Trà Hiên.",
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

  if (res.status !== 200 || !res.data) {
    return (
      <div className="mx-auto max-w-2xl space-y-6 rounded-2xl border border-[#DFD6C8] bg-white p-8">
        <h1 className="text-2xl font-bold text-[#1C1917]">Liên kết đánh giá không khả dụng</h1>
        <p data-testid="review-token-error" className="text-sm leading-relaxed text-[#57534E]">
          Liên kết đánh giá không hợp lệ, đã hết hạn (quá 60 ngày) hoặc đơn hàng không còn đủ điều
          kiện gửi đánh giá.
        </p>
        <div>
          <Link
            href="/"
            className="inline-flex rounded-lg bg-[#7C2D12] px-4 py-2 text-sm font-semibold text-white hover:bg-[#5E210D]"
          >
            Về trang chủ Trà Hiên
          </Link>
        </div>
      </div>
    );
  }

  const request = res.data;

  if (request.alreadySubmitted) {
    return (
      <div className="mx-auto max-w-2xl space-y-6 rounded-2xl border border-[#DFD6C8] bg-white p-8">
        <h1 className="text-2xl font-bold text-[#1C1917]">Cảm ơn bạn đã đánh giá</h1>
        <p data-testid="review-already-submitted" className="text-sm leading-relaxed text-[#57534E]">
          Bạn đã gửi đánh giá cho <strong>{request.productName}</strong> (đơn hàng{" "}
          <strong>#{request.orderCode}</strong>). Đánh giá sẽ hiển thị công khai sau khi được Trà
          Hiên kiểm duyệt.
        </p>
        <div>
          <Link
            href={`/san-pham/${request.productSlug}`}
            className="inline-flex rounded-lg bg-[#7C2D12] px-4 py-2 text-sm font-semibold text-white hover:bg-[#5E210D]"
          >
            Xem sản phẩm
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div className="rounded-2xl border border-[#DFD6C8] bg-white p-6 sm:p-8">
        <p className="text-xs font-semibold uppercase tracking-wider text-[#7C2D12]">
          Đánh giá người mua thật · Đơn #{request.orderCode}
        </p>
        <h1 className="mt-1 text-2xl font-bold text-[#1C1917]">{request.productName}</h1>
        {request.variantName ? (
          <p className="mt-1 text-sm text-[#57534E]">Phiên bản: {request.variantName}</p>
        ) : null}

        <div className="mt-6">
          <ReviewSubmitClient token={token} request={request} />
        </div>
      </div>
    </div>
  );
}
