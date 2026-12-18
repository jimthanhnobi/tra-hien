"use client";

import Link from "next/link";
import { LockKeyhole, SearchX } from "lucide-react";
import { buttonClassName } from "../ui/index";

export function StatusPage({
  status,
  embedded = false
}: {
  status: 403 | 404;
  embedded?: boolean;
}) {
  const Icon = status === 403 ? LockKeyhole : SearchX;
  const body = (
    <section className="mx-auto my-6 flex min-h-[50vh] w-full max-w-[640px] flex-col items-center justify-center gap-4 rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--bg)] px-6 py-14 text-center shadow-[var(--shadow-xs)]">
      <span
        aria-hidden="true"
        className="inline-flex h-14 w-14 items-center justify-center rounded-full bg-[var(--primary-soft)] text-[var(--primary)]"
      >
        <Icon size={28} strokeWidth={1.6} />
      </span>
      <span className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[var(--muted)]">
        {status}
      </span>
      <h1 className="text-2xl font-bold tracking-tight text-[var(--fg)]">
        {status === 403 ? "Bạn chưa có quyền truy cập" : "Không tìm thấy trang"}
      </h1>
      <p className="max-w-md text-sm leading-relaxed text-[var(--muted)]">
        {status === 403
          ? "Liên hệ người quản lý nếu bạn cần sử dụng khu vực này."
          : "Đường dẫn có thể đã thay đổi. Hãy trở về không gian làm việc."}
      </p>
      <div className="pt-1">
        <Link
          className={buttonClassName({ variant: "primary", size: "lg" })}
          href="/"
        >
          Về tổng quan
        </Link>
      </div>
    </section>
  );
  return embedded ? (
    body
  ) : (
    <main
      id="main-content"
      className="mx-auto flex min-h-dvh w-full max-w-[720px] flex-col justify-center px-6 py-10"
    >
      {body}
    </main>
  );
}
