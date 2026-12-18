"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import * as Dialog from "@radix-ui/react-dialog";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, CornerDownLeft, Package, PlusCircle, Search, X } from "lucide-react";
import { cn } from "../../lib/cn";
import { ProductsApi, productRoute, productsKey } from "../../lib/products-api";
import { useAdmin } from "../providers";
import { getCommandNavItems } from "../shell/nav-config";

interface CommandEntry {
  readonly id: string;
  readonly label: string;
  readonly subtitle: string;
  readonly href: string;
  readonly group: "Thao tác nhanh" | "Điều hướng" | "Sản phẩm";
  readonly keywords: string;
}

function normalizeVietnamese(value: string): string {
  return value
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .trim();
}

export interface CommandSearchProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  permissions: readonly string[];
}

export function CommandSearch({
  open,
  onOpenChange,
  permissions
}: CommandSearchProps) {
  const router = useRouter();
  const { api } = useAdmin();
  const productsApi = useMemo(() => new ProductsApi(api), [api]);
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const canReadProducts = permissions.includes("catalog.read");

  useEffect(() => {
    if (!open) return;
    const trimmed = query.trim();
    const timer = window.setTimeout(
      () => setDebouncedQuery(trimmed),
      trimmed ? 450 : 0
    );
    return () => window.clearTimeout(timer);
  }, [open, query]);

  const productSearch = useQuery({
    queryKey: [...productsKey, "command-search", debouncedQuery],
    enabled: open && canReadProducts && debouncedQuery.length >= 2,
    staleTime: 15_000,
    queryFn: ({ signal }) =>
      productsApi.list({ q: debouncedQuery, page: 1, pageSize: 5 }, signal)
  });

  const staticEntries = useMemo<CommandEntry[]>(() => {
    const rawItems = getCommandNavItems(permissions);
    const byHref = new Map<string, CommandEntry>();
    for (const item of rawItems) {
      const normalizedKeywords = normalizeVietnamese(
        [item.label, item.subtitle, ...item.keywords].join(" ")
      );
      const existing = byHref.get(item.href);
      if (existing) {
        byHref.set(item.href, {
          ...existing,
          keywords: `${existing.keywords} ${normalizedKeywords}`.trim()
        });
        continue;
      }
      byHref.set(item.href, {
        id: item.id,
        label: item.label,
        subtitle: item.subtitle,
        href: item.href,
        group: item.group,
        keywords: normalizedKeywords
      });
    }
    return Array.from(byHref.values());
  }, [permissions]);

  const results = useMemo<CommandEntry[]>(() => {
    const normalized = normalizeVietnamese(query);
    const matchedStatic = normalized
      ? staticEntries.filter(
          (entry) =>
            normalizeVietnamese(entry.label).includes(normalized) ||
            normalizeVietnamese(entry.subtitle).includes(normalized) ||
            entry.keywords.includes(normalized)
        )
      : staticEntries.slice(0, 8);

    const productEntries: CommandEntry[] =
      debouncedQuery.length >= 2 && productSearch.data?.items
        ? productSearch.data.items
            .filter((item) => Boolean(item.id))
            .map((item) => ({
              id: `product-${item.id}`,
              label: item.name ?? "Sản phẩm chưa đặt tên",
              subtitle: item.skuBase ? `SKU: ${item.skuBase}` : "Sản phẩm",
              href: `${productRoute}/${item.id}`,
              group: "Sản phẩm" as const,
              keywords: ""
            }))
        : [];

    return [...productEntries, ...matchedStatic];
  }, [query, debouncedQuery, staticEntries, productSearch.data]);

  const safeActiveIndex =
    results.length > 0 ? Math.min(activeIndex, results.length - 1) : 0;

  function handleOpenChange(nextOpen: boolean) {
    if (!nextOpen) {
      setQuery("");
      setDebouncedQuery("");
      setActiveIndex(0);
    }
    onOpenChange(nextOpen);
  }

  function selectEntry(entry: CommandEntry) {
    handleOpenChange(false);
    router.push(entry.href);
  }

  const grouped = useMemo(() => {
    const order: CommandEntry["group"][] = ["Sản phẩm", "Thao tác nhanh", "Điều hướng"];
    return order
      .map((groupName) => ({
        groupName,
        items: results
          .map((item, flatIndex) => ({ item, flatIndex }))
          .filter(({ item }) => item.group === groupName)
      }))
      .filter((section) => section.items.length > 0);
  }, [results]);

  return (
    <Dialog.Root open={open} onOpenChange={handleOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-[#15271e]/40 backdrop-blur-[1px]" />
        <Dialog.Content
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            inputRef.current?.focus();
          }}
          className="fixed left-1/2 top-[12vh] z-50 w-[min(560px,calc(100vw-24px))] -translate-x-1/2 overflow-hidden rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--bg)] shadow-[var(--shadow-dialog)] focus:outline-none"
        >
          <Dialog.Title className="sr-only">Tìm kiếm nhanh quản trị</Dialog.Title>
          <Dialog.Description className="sr-only">
            Nhập từ khóa để chuyển nhanh tới khu vực quản trị hoặc sản phẩm được cấp quyền.
          </Dialog.Description>

          <div className="flex items-center gap-2.5 border-b border-[var(--border)] px-3.5 py-2.5">
            <Search size={17} aria-hidden="true" className="text-[var(--muted)]" />
            <input
              ref={inputRef}
              type="text"
              role="combobox"
              aria-expanded={results.length > 0}
              aria-controls="command-search-results"
              aria-label="Tìm đơn, khách, sản phẩm hoặc mục menu"
              placeholder="Tìm sản phẩm (SKU/tên) hoặc chuyển nhanh mục quản trị…"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setActiveIndex(0);
              }}
              onKeyDown={(event) => {
                if (event.key === "ArrowDown") {
                  event.preventDefault();
                  setActiveIndex((prev) =>
                    results.length ? (prev + 1) % results.length : 0
                  );
                } else if (event.key === "ArrowUp") {
                  event.preventDefault();
                  setActiveIndex((prev) =>
                    results.length ? (prev - 1 + results.length) % results.length : 0
                  );
                } else if (event.key === "Enter" && results[safeActiveIndex]) {
                  event.preventDefault();
                  selectEntry(results[safeActiveIndex]);
                }
              }}
              className="h-8 flex-1 bg-transparent text-sm text-[var(--fg)] placeholder:text-[var(--faint)] focus:outline-none"
            />
            {query && (
              <button
                type="button"
                aria-label="Xóa từ khóa"
                onClick={() => {
                  setQuery("");
                  setDebouncedQuery("");
                  setActiveIndex(0);
                  inputRef.current?.focus();
                }}
                className="rounded-md p-1 text-[var(--muted)] hover:bg-[var(--accent)] hover:text-[var(--fg)]"
              >
                <X size={15} aria-hidden="true" />
              </button>
            )}
            <Dialog.Close asChild>
              <button
                type="button"
                aria-label="Đóng tìm kiếm nhanh"
                className="rounded border border-[var(--border)] bg-[var(--canvas)] px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[var(--muted)] hover:bg-[var(--accent)]"
              >
                ESC
              </button>
            </Dialog.Close>
          </div>

          <div
            id="command-search-results"
            role="listbox"
            className="max-h-[360px] overflow-y-auto p-2"
          >
            {productSearch.isFetching && debouncedQuery.length >= 2 && (
              <p className="px-2.5 py-1.5 text-xs text-[var(--muted)]">
                Đang tìm sản phẩm khớp “{debouncedQuery}”…
              </p>
            )}

            {grouped.length === 0 ? (
              <p className="px-4 py-8 text-center text-sm text-[var(--muted)]">
                Không tìm thấy mục nào khớp với “{query}”.
              </p>
            ) : (
              grouped.map((section) => (
                <div key={section.groupName} className="mb-2 last:mb-0">
                  <p className="px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wide text-[var(--faint)]">
                    {section.groupName}
                  </p>
                  <ul className="m-0 list-none space-y-0.5 p-0">
                    {section.items.map(({ item, flatIndex }) => {
                      const isActive = flatIndex === safeActiveIndex;
                      return (
                        <li key={item.id} role="option" aria-selected={isActive}>
                          <button
                            type="button"
                            onMouseEnter={() => setActiveIndex(flatIndex)}
                            onClick={() => selectEntry(item)}
                            className={cn(
                              "flex w-full items-center gap-2.5 rounded-[var(--radius-md)] px-2.5 py-2 text-left text-sm transition-colors",
                              isActive
                                ? "bg-[var(--accent)] text-[var(--fg)]"
                                : "text-[var(--fg-2)] hover:bg-[var(--accent)]"
                            )}
                          >
                            {item.group === "Sản phẩm" ? (
                              <Package size={15} className="text-[var(--primary)]" aria-hidden="true" />
                            ) : item.group === "Thao tác nhanh" ? (
                              <PlusCircle size={15} className="text-[var(--primary)]" aria-hidden="true" />
                            ) : (
                              <ArrowRight size={14} className="text-[var(--faint)]" aria-hidden="true" />
                            )}
                            <span className="min-w-0 flex-1 truncate font-medium">
                              {item.label}
                            </span>
                            <span className="shrink-0 text-xs text-[var(--muted)]">
                              {item.subtitle}
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))
            )}
          </div>

          <div className="flex items-center justify-between border-t border-[var(--border-soft)] bg-[var(--canvas)] px-3.5 py-2 text-[11px] text-[var(--muted)]">
            <span>Gõ ít nhất 2 ký tự để tìm sản phẩm theo tên hoặc SKU</span>
            <span className="hidden items-center gap-1 sm:inline-flex">
              <CornerDownLeft size={12} aria-hidden="true" /> Mở mục đang chọn
            </span>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
