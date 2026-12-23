"use client";

import { useId, useLayoutEffect, useRef } from "react";

/** Hỏi lại trước việc không hoàn tác được. Thẻ dialog của trình duyệt lo giữ tiêu điểm, phím Esc và trả tiêu điểm. */
export function ConfirmDialog({
  title,
  children,
  confirmLabel,
  busyLabel,
  cancelLabel = "Quay lại",
  busy = false,
  onConfirm,
  onClose
}: {
  title: string;
  children: React.ReactNode;
  confirmLabel: string;
  busyLabel: string;
  cancelLabel?: string;
  busy?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement | null>(null);
  const titleId = useId();
  const bodyId = useId();

  // Layout effect: close() must run while the dialog is still in the page, or focus is not given back.
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => dialog?.close();
  }, []);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      aria-describedby={bodyId}
      data-testid="confirm-dialog"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
      className="m-auto w-[calc(100vw-32px)] max-w-md rounded-[2px] border border-[#EAEAEA] bg-white p-6 text-[#0A0A0A] shadow-2xl backdrop:bg-[#24130B]/60"
    >
      <h2 id={titleId} className="text-lg font-bold">
        {title}
      </h2>
      <div id={bodyId} className="mt-2 text-sm text-[#474747]">
        {children}
      </div>
      <div className="mt-5 flex flex-col-reverse gap-2.5 sm:flex-row sm:justify-end">
        <button
          type="button"
          disabled={busy}
          onClick={onClose}
          data-testid="confirm-dialog-cancel"
          className="rounded-[2px] border border-[#3B1F11] bg-white px-4 py-2 text-sm font-semibold text-[#3B1F11] transition-colors hover:bg-[#F7F7F7] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tea-btn)] disabled:opacity-50"
        >
          {cancelLabel}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={onConfirm}
          data-testid="confirm-dialog-confirm"
          className="rounded-[2px] border border-[var(--bad-fg)] bg-[var(--bad-fg)] px-4 py-2 text-sm font-semibold text-white transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--bad-fg)] disabled:opacity-50"
        >
          {busy ? busyLabel : confirmLabel}
        </button>
      </div>
    </dialog>
  );
}
