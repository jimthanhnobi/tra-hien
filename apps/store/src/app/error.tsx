"use client";

import Link from "next/link";

export default function StoreError({
  reset
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="th-err-box">
      <p className="th-err-kicker">Đã có sự cố tạm thời</p>
      <h1>Không thể tải nội dung lúc này</h1>
      <p className="th-err-text">
        Xin lỗi vì sự bất tiện. Vui lòng thử tải lại trang hoặc quay về trang chủ.
      </p>
      <div className="th-err-actions">
        <button
          type="button"
          onClick={() => reset()}
          className="th-err-retry"
        >
          Thử lại
        </button>
        <Link href="/" className="th-err-home">Về trang chủ</Link>
      </div>
    </div>
  );
}
