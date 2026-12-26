"use client";

import { useRouter } from "next/navigation";
import { useRef, type FormEvent } from "react";
import { announceNavigation } from "@/lib/navigation-loading";

export function MobileSearchForm({ initialQuery }: { initialQuery: string }) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement | null>(null);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const raw = inputRef.current?.value.trim() ?? "";
    const target = raw ? `/tim-kiem?q=${encodeURIComponent(raw)}` : "/cua-hang";
    announceNavigation(target);
    router.push(target);
  }

  return (
    <form
      action="/tim-kiem"
      method="get"
      role="search"
      aria-label="Tìm kiếm trong cửa hàng"
      data-testid="search-page-mobile-form"
      onSubmit={handleSubmit}
      className="mt-4 flex max-w-xl gap-2 lg:hidden"
    >
      <label htmlFor="search-page-input" className="sr-only">
        Từ khóa tìm kiếm
      </label>
      <input
        ref={inputRef}
        key={initialQuery}
        id="search-page-input"
        name="q"
        type="search"
        defaultValue={initialQuery}
        placeholder="Nhập tên sản phẩm, SKU, nghệ nhân, chất đất..."
        className="w-full rounded-[2px] border border-[#CCCCCC] bg-white px-4 py-2.5 text-sm text-[#0A0A0A] placeholder:text-[#474747] focus:border-[#3B1F11] focus:outline-none"
      />
      <button
        type="submit"
        className="shrink-0 rounded-[2px] bg-[#9E661F] px-5 py-2.5 text-sm font-bold uppercase tracking-wide text-white transition-colors hover:bg-[#875518] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tea-btn)]"
      >
        Tìm kiếm
      </button>
    </form>
  );
}
