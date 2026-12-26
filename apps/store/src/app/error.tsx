"use client";

import Link from "next/link";

export default function StoreError({
  retry
}: {
  error: Error & { digest?: string };
  /** Asks the server again. `reset` only redraws the failed answer already in the browser. */
  retry: () => void;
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
          onClick={() => retry()}
          className="th-err-retry"
        >
          Thử lại
        </button>
        <Link href="/" className="th-err-home">Về trang chủ</Link>
      </div>
    </div>
  );
}
