"use client";

import Link from "next/link";

export default function StoreError({
  reset
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="mx-auto max-w-xl rounded-2xl border border-[#DFD6C8] bg-white p-8 text-center">
      <p className="text-sm font-semibold uppercase tracking-widest text-[#7C2D12]">
        Đã có sự cố tạm thời
      </p>
      <h1 className="mt-2 text-2xl font-bold text-[#1C1917]">Không thể tải nội dung lúc này</h1>
      <p className="mt-3 text-sm text-[#57534E]">
        Xin lỗi vì sự bất tiện. Vui lòng thử tải lại trang hoặc quay về trang chủ.
      </p>
      <div className="mt-6 flex flex-wrap justify-center gap-3">
        <button
          type="button"
          onClick={() => reset()}
          className="rounded-lg bg-[#7C2D12] px-4 py-2 text-sm font-medium text-white hover:bg-[#62220D]"
        >
          Thử lại
        </button>
        <Link
          href="/"
          className="rounded-lg border border-[#DFD6C8] px-4 py-2 text-sm font-medium text-[#1C1917] hover:border-[#7C2D12]"
        >
          Về trang chủ
        </Link>
      </div>
    </div>
  );
}
