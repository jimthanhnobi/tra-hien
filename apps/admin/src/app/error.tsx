"use client";

import Link from "next/link";
import { RefreshCw, TriangleAlert } from "lucide-react";
import { Button, buttonClassName } from "../components/ui/index";

export default function ErrorPage({ reset }: { reset: () => void }) {
  return (
    <main
      id="main-content"
      className="mx-auto flex min-h-dvh w-full max-w-[720px] min-w-0 flex-col justify-center bg-[var(--canvas)] px-4 py-10 sm:px-6"
    >
      <section className="mx-auto my-6 flex min-h-[50vh] w-full max-w-[640px] min-w-0 flex-col items-center justify-center gap-4 rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--bg)] px-6 py-14 text-center shadow-[var(--shadow-xs)]">
        <span
          aria-hidden="true"
          className="inline-flex h-14 w-14 items-center justify-center rounded-full bg-[var(--bad-bg)] text-[var(--bad-fg)]"
        >
          <TriangleAlert size={28} strokeWidth={1.6} />
        </span>
        <span className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[var(--muted)]">
          Sự cố hiển thị
        </span>
        <h1 className="text-2xl font-bold tracking-tight text-[var(--fg)]">
          Không thể hiển thị trang
        </h1>
        <p className="max-w-md text-sm leading-relaxed text-[var(--muted)]">
          Vui lòng thử lại. Nếu vẫn gặp lỗi, hãy liên hệ người quản lý.
        </p>
        <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
          <Button type="button" variant="primary" size="lg" onClick={reset}>
            <RefreshCw size={16} aria-hidden="true" />
            <span>Thử lại</span>
          </Button>
          <Link
            className={buttonClassName({ variant: "outline", size: "lg" })}
            href="/"
          >
            Về tổng quan
          </Link>
        </div>
      </section>
    </main>
  );
}
