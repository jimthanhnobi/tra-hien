"use client";

import Link from "next/link";

export default function StoreError({
  reset
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="mx-auto max-w-xl rounded-none border border-[#EAEAEA] bg-white p-8 text-center">
      <p className="text-xs font-bold uppercase tracking-widest text-[#8A4B16]">
        Đã có sự cố tạm thời
      </p>
      <h1 className="mt-2 text-2xl font-bold text-[#0A0A0A]">Không thể tải nội dung lúc này</h1>
      <p className="mt-3 text-sm text-[#474747]">
        Xin lỗi vì sự bất tiện. Vui lòng thử tải lại trang hoặc quay về trang chủ.
      </p>
      <div className="mt-6 flex flex-wrap justify-center gap-3">
        <button
          type="button"
          onClick={() => reset()}
          className="rounded-[2px] bg-[#3B1F11] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#9E661F]"
        >
          Thử lại
        </button>
        <Link
          href="/"
          className="rounded-[2px] border border-[#CCCCCC] bg-white px-4 py-2 text-sm font-medium text-[#0A0A0A] transition-colors hover:border-[#3B1F11] hover:text-[#3B1F11]"
        >
          Về trang chủ
        </Link>
      </div>
    </div>
  );
}
