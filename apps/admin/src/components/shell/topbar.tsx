"use client";

import { Fragment, type RefObject } from "react";
import Link from "next/link";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import {
  Bell,
  ChevronRight,
  HelpCircle,
  Menu,
  PanelLeft,
  ScanLine,
  Search,
  ShieldCheck
} from "lucide-react";
import type { BreadcrumbItem } from "./nav-config";

export interface TopbarProps {
  breadcrumbs: readonly BreadcrumbItem[];
  collapsed: boolean;
  permissions: readonly string[];
  navigating?: boolean;
  onToggleCollapse: () => void;
  onOpenMobileDrawer: () => void;
  mobileDrawerTriggerRef?: RefObject<HTMLButtonElement | null>;
  onOpenCommandSearch: () => void;
  onOpenScan: () => void;
}

export function Topbar({
  breadcrumbs,
  collapsed,
  permissions,
  navigating = false,
  onToggleCollapse,
  onOpenMobileDrawer,
  mobileDrawerTriggerRef,
  onOpenCommandSearch,
  onOpenScan
}: TopbarProps) {
  const canReadInventory = permissions.includes("inventory.read");
  const canReadCustomers = permissions.includes("customers.read");

  return (
    <header className="sticky top-0 z-30 flex h-[var(--topbar-height)] shrink-0 items-center gap-3 border-b border-[var(--border)] bg-[var(--bg)] px-4 md:px-6">
      {/* Mobile Drawer Trigger (< 768px) */}
      <button
        ref={mobileDrawerTriggerRef}
        type="button"
        onClick={onOpenMobileDrawer}
        aria-label="Mở điều hướng"
        className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[var(--radius-md)] text-[var(--fg)] transition-colors hover:bg-[var(--accent)] md:hidden"
      >
        <Menu size={18} aria-hidden="true" />
      </button>

      {/* Desktop / Tablet Sidebar Collapse Toggle (>= 768px) */}
      <button
        type="button"
        onClick={onToggleCollapse}
        aria-label={collapsed ? "Mở rộng thanh điều hướng" : "Thu gọn thanh điều hướng"}
        title={collapsed ? "Mở rộng menu" : "Thu gọn menu"}
        className="hidden h-7 w-7 shrink-0 items-center justify-center rounded-[var(--radius-md)] text-[var(--fg)] transition-colors hover:bg-[var(--accent)] md:inline-flex"
      >
        <PanelLeft size={16} aria-hidden="true" />
      </button>

      <span aria-hidden="true" className="h-5 w-px shrink-0 bg-[var(--border)]" />

      {/* Dynamic Breadcrumb */}
      <nav
        aria-label="Đường dẫn"
        className="flex min-w-0 flex-1 items-center gap-1.5 text-[13px]"
      >
        {breadcrumbs.map((crumb, index) => {
          const isLast = index === breadcrumbs.length - 1;
          return (
            <Fragment key={`${crumb.label}-${index}`}>
              {index > 0 && (
                <ChevronRight
                  size={14}
                  aria-hidden="true"
                  className="hidden shrink-0 text-[var(--faint)] sm:inline"
                />
              )}
              {isLast || !crumb.href ? (
                <span
                  aria-current={isLast ? "page" : undefined}
                  className={
                    isLast
                      ? "truncate font-semibold text-[var(--fg)]"
                      : "hidden truncate font-medium text-[var(--muted)] sm:inline"
                  }
                >
                  {crumb.label}
                </span>
              ) : (
                <Link
                  href={crumb.href}
                  className="hidden truncate font-medium text-[var(--muted)] transition-colors hover:text-[var(--fg)] sm:inline"
                >
                  {crumb.label}
                </Link>
              )}
            </Fragment>
          );
        })}
      </nav>

      {/* Quick Search Trigger (⌘K) */}
      <button
        type="button"
        onClick={onOpenCommandSearch}
        title="Tìm kiếm nhanh (Ctrl+K)"
        className="hidden h-9 w-[220px] shrink-0 items-center gap-2 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg)] px-2.5 text-[13px] text-[var(--muted)] shadow-[var(--shadow-xs)] transition-colors hover:bg-[var(--canvas)] sm:flex lg:w-[288px]"
      >
        <Search size={15} aria-hidden="true" className="shrink-0 text-[var(--muted)]" />
        <span className="min-w-0 flex-1 truncate text-left">
          Tìm đơn, khách, sản phẩm…
        </span>
        <kbd
          aria-hidden="true"
          className="rounded bg-[var(--accent)] px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[var(--muted)]"
        >
          ⌘K
        </kbd>
      </button>

      {/* Compact mobile search icon */}
      <button
        type="button"
        onClick={onOpenCommandSearch}
        aria-label="Tìm kiếm nhanh"
        className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[var(--radius)] text-[var(--fg)] transition-colors hover:bg-[var(--accent)] sm:hidden"
      >
        <Search size={16} aria-hidden="true" />
      </button>

      {canReadInventory && (
        <button
          type="button"
          onClick={onOpenScan}
          aria-label="Quét mã"
          title="Quét mã sản phẩm"
          className="inline-flex h-8 min-w-8 shrink-0 items-center justify-center gap-1.5 rounded-[var(--radius)] text-[13px] font-medium text-[var(--fg)] transition-colors hover:bg-[var(--accent)] lg:border lg:border-[var(--border)] lg:px-2.5"
        >
          <ScanLine size={16} aria-hidden="true" />
          <span aria-hidden="true" className="hidden lg:inline">Quét mã</span>
        </button>
      )}

      {/* Right utility icons: Notifications & Help */}
      <div className="flex shrink-0 items-center gap-1">
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <button
              type="button"
              aria-label="Thông báo vận hành"
              className="inline-flex h-8 w-8 items-center justify-center rounded-[var(--radius)] text-[var(--fg)] transition-colors hover:bg-[var(--accent)]"
            >
              <Bell size={16} aria-hidden="true" />
            </button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content
              align="end"
              sideOffset={6}
              className="z-40 w-[264px] rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg)] p-2 shadow-[var(--shadow-popover)]"
            >
              <DropdownMenu.Label className="px-2 py-1 text-xs font-semibold text-[var(--fg)]">
                Thông báo vận hành
              </DropdownMenu.Label>
              <DropdownMenu.Separator className="my-1 h-px bg-[var(--border-soft)]" />
              <p className="px-2 py-2 text-xs text-[var(--muted)]">
                Chưa có nguồn thông báo đẩy trực tiếp. Bạn có thể kiểm tra nhanh các mục cảnh báo:
              </p>
              {canReadInventory && (
                <DropdownMenu.Item asChild>
                  <Link
                    href="/inventory"
                    className="block rounded-[var(--radius-sm)] px-2 py-1.5 text-xs font-medium text-[var(--primary)] outline-none hover:bg-[var(--accent)] focus:bg-[var(--accent)]"
                  >
                    Xem cảnh báo tồn kho →
                  </Link>
                </DropdownMenu.Item>
              )}
              {canReadCustomers && (
                <DropdownMenu.Item asChild>
                  <Link
                    href="/customers/follow-ups"
                    className="block rounded-[var(--radius-sm)] px-2 py-1.5 text-xs font-medium text-[var(--primary)] outline-none hover:bg-[var(--accent)] focus:bg-[var(--accent)]"
                  >
                    Xem lịch hẹn chăm sóc hôm nay →
                  </Link>
                </DropdownMenu.Item>
              )}
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>

        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <button
              type="button"
              aria-label="Trợ giúp và phím tắt"
              className="inline-flex h-8 w-8 items-center justify-center rounded-[var(--radius)] text-[var(--fg)] transition-colors hover:bg-[var(--accent)]"
            >
              <HelpCircle size={16} aria-hidden="true" />
            </button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content
              align="end"
              sideOffset={6}
              className="z-40 w-[256px] rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg)] p-2.5 shadow-[var(--shadow-popover)]"
            >
              <DropdownMenu.Label className="flex items-center gap-1.5 px-1 pb-1.5 text-xs font-semibold text-[var(--fg)]">
                <ShieldCheck size={14} className="text-[var(--primary)]" aria-hidden="true" />
                <span>Không gian nội bộ Trà Tâm Giao</span>
              </DropdownMenu.Label>
              <DropdownMenu.Separator className="my-1 h-px bg-[var(--border-soft)]" />
              <div className="space-y-1.5 px-1 py-1 text-xs text-[var(--muted)]">
                <div className="flex items-center justify-between gap-2">
                  <span>Tìm kiếm nhanh</span>
                  <kbd className="rounded bg-[var(--accent)] px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[var(--fg)]">
                    Ctrl / ⌘ + K
                  </kbd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span>Đóng hộp thoại</span>
                  <kbd className="rounded bg-[var(--accent)] px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[var(--fg)]">
                    ESC
                  </kbd>
                </div>
              </div>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </div>

      <div
        aria-hidden="true"
        data-route-progress={navigating ? "loading" : "idle"}
        className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] overflow-hidden bg-transparent"
      >
        {navigating && (
          <div className="ui-progress-bar h-full w-1/3 rounded-full bg-[var(--primary)]" />
        )}
      </div>
    </header>
  );
}
