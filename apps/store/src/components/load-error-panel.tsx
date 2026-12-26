"use client";

import { useState } from "react";

/** Tải lỗi khác với không có dữ liệu: nói rõ và cho thử lại, không hiện trạng thái trống. */
export function LoadErrorPanel({ message, onRetry }: { message: string; onRetry: () => void | Promise<void> }) {
  const [busy, setBusy] = useState(false);

  async function retry() {
    if (busy) return;
    setBusy(true);
    try {
      await onRetry();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      role="alert"
      data-testid="load-error-panel"
      className="rounded-[2px] border border-[var(--bad-fg)]/30 bg-[var(--bad-bg)] p-5 text-sm text-[var(--bad-fg)]"
    >
      <p>{message}</p>
      <button
        type="button"
        aria-disabled={busy}
        onClick={() => void retry()}
        className="mt-3 rounded-[2px] bg-[#3B1F11] px-4 py-2 font-semibold text-white transition-colors hover:bg-[#522C19] aria-disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tea-btn)]"
      >
        {busy ? "Đang tải..." : "Tải lại"}
      </button>
    </div>
  );
}
