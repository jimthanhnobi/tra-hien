"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import {
  ChevronsUpDown,
  LogOut,
  MoreVertical,
  PlusCircle,
  Search,
  ShieldCheck
} from "lucide-react";
import type { Auth } from "../../lib/api";
import { cn } from "../../lib/cn";
import { useAdmin } from "../providers";
import { ConfirmDialog, FormErrorBanner } from "../ui/index";
import { BrandMark } from "./brand-mark";
import { NavCollapse } from "./nav-collapse";
import { filterNavGroups, formatUserInitials, formatUserRoleLabel } from "./nav-config";
import { SidebarNav, sidebarTextClass } from "./sidebar-nav";

export interface SidebarProps {
  auth: Auth;
  pathname: string;
  collapsed: boolean;
  inDrawer?: boolean;
  onNavigate?: () => void;
  onOpenCommandSearch: () => void;
}

export function Sidebar({
  auth,
  pathname,
  collapsed,
  inDrawer = false,
  onNavigate,
  onOpenCommandSearch
}: SidebarProps) {
  const effectiveCollapsed = inDrawer ? false : collapsed;
  const groups = filterNavGroups(auth.user.permissions);
  const canCreateOrder = auth.user.permissions.includes("orders.write");
  const [logoutConfirmOpen, setLogoutConfirmOpen] = useState(false);
  const [logoutPending, setLogoutPending] = useState(false);
  const [logoutError, setLogoutError] = useState<unknown>(null);
  const logoutBusy = useRef(false);
  const runtime = useAdmin();
  const router = useRouter();

  const initials = formatUserInitials(auth.user.displayName);
  const roleLabel = formatUserRoleLabel(auth.user.roles);

  return (
    <div
      className={cn(
        "flex h-full flex-col overflow-hidden bg-[var(--sidebar)] text-[var(--fg)] transition-[width] duration-200 ease-out",
        !inDrawer && "border-r border-[var(--border)]",
        inDrawer
          ? "w-full"
          : effectiveCollapsed
            ? "w-[var(--sidebar-collapsed-width)]"
            : "w-[var(--sidebar-width)]"
      )}
    >
      {/* Brand + Quick Action */}
      <div className="shrink-0 p-2">
        <Link
          href="/"
          onClick={onNavigate}
          title={effectiveCollapsed ? "Trà Tâm Giao · Tổng quan" : undefined}
          className={cn(
            "flex h-12 items-center gap-2.5 overflow-hidden rounded-[var(--radius-md)] transition-[padding,background-color] duration-200 hover:bg-[var(--accent)]",
            effectiveCollapsed ? "pl-1.5 pr-0" : "pl-2 pr-2",
            inDrawer && "pr-10"
          )}
        >
          <BrandMark size={32} />
          <span className={cn("min-w-0 flex-1", sidebarTextClass(effectiveCollapsed))}>
            <span className="block font-serif text-[22px] font-bold leading-none text-[var(--fg)]">
              TÂM GIAO
            </span>
            <span className="mt-0.5 block text-[11px] leading-tight text-[var(--muted)]">
              Trà cụ thủ công · Quản trị
            </span>
          </span>
          {!inDrawer && !effectiveCollapsed && (
            <ChevronsUpDown
              size={15}
              aria-hidden="true"
              className="shrink-0 text-[var(--faint)]"
            />
          )}
        </Link>

        <NavCollapse open={!effectiveCollapsed}>
          <div className="flex items-center gap-2 whitespace-nowrap pb-0.5 pt-3">
            {canCreateOrder ? (
              <Link
                href="/orders/new"
                onClick={onNavigate}
                className="flex h-8 flex-1 items-center gap-2 rounded-[var(--radius-md)] bg-[var(--primary)] px-2.5 text-[13px] font-semibold text-white shadow-[var(--shadow-xs)] transition-colors hover:bg-[var(--primary-hover)]"
              >
                <PlusCircle size={15} aria-hidden="true" />
                <span className="truncate">Tạo đơn nhanh</span>
              </Link>
            ) : (
              <button
                type="button"
                onClick={onOpenCommandSearch}
                className="flex h-8 flex-1 items-center gap-2 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--bg)] px-2.5 text-[13px] font-medium text-[var(--muted)] shadow-[var(--shadow-xs)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--fg)]"
              >
                <Search size={15} aria-hidden="true" />
                <span className="truncate">Tìm nhanh…</span>
              </button>
            )}

            <button
              type="button"
              onClick={onOpenCommandSearch}
              aria-label="Mở tìm kiếm nhanh"
              title="Tìm kiếm nhanh (Ctrl+K)"
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg)] text-[var(--fg-2)] shadow-[var(--shadow-xs)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--fg)]"
            >
              <Search size={15} aria-hidden="true" />
            </button>
          </div>
        </NavCollapse>
      </div>

      <SidebarNav
        groups={groups}
        pathname={pathname}
        collapsed={effectiveCollapsed}
        onNavigate={onNavigate}
      />

      {/* Footer User Account Menu */}
      <div className="shrink-0 border-t border-[var(--border-soft)] p-2">
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <button
              type="button"
              title={effectiveCollapsed ? `Tài khoản ${auth.user.displayName}` : undefined}
              className={cn(
                "flex h-12 w-full items-center gap-2.5 overflow-hidden rounded-[var(--radius-md)] text-left transition-[padding,background-color] duration-200 hover:bg-[var(--accent)]",
                effectiveCollapsed ? "pl-1.5 pr-0" : "px-2"
              )}
            >
              <span
                aria-hidden="true"
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[var(--radius)] bg-[var(--primary-soft)] text-xs font-bold text-[var(--primary-ink)]"
              >
                {initials}
              </span>
              <span className={cn("min-w-0 flex-1", sidebarTextClass(effectiveCollapsed))}>
                <span className="block truncate text-[13px] font-semibold leading-4 text-[var(--fg-2)]">
                  <span className="sr-only">Tài khoản </span>
                  {auth.user.displayName}
                </span>
                <span className="mt-0.5 block truncate text-[11px] leading-tight text-[var(--muted)]">
                  {roleLabel}
                </span>
              </span>
              {!effectiveCollapsed && (
                <MoreVertical size={15} aria-hidden="true" className="shrink-0 text-[var(--muted)]" />
              )}
            </button>
          </DropdownMenu.Trigger>

          <DropdownMenu.Portal>
            <DropdownMenu.Content
              side={effectiveCollapsed ? "right" : "top"}
              align="start"
              sideOffset={8}
              className={cn(
                inDrawer ? "z-50" : "z-40",
                "min-w-[240px] max-w-[calc(100vw-24px)] rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg)] p-1.5 shadow-[var(--shadow-popover)]"
              )}
            >
              <DropdownMenu.Label className="px-2.5 py-2">
                <span className="block text-[13px] font-semibold text-[var(--fg)]">
                  {auth.user.displayName}
                </span>
                <span className="block break-all text-xs text-[var(--muted)]">
                  {auth.user.email}
                </span>
              </DropdownMenu.Label>
              <DropdownMenu.Separator className="my-1 h-px bg-[var(--border-soft)]" />
              {!auth.user.totpEnabled && (
                <DropdownMenu.Item asChild>
                  <Link
                    href="/totp-setup"
                    onClick={onNavigate}
                    className="flex items-center gap-2 rounded-[var(--radius-sm)] px-2.5 py-2 text-[13px] text-[var(--fg)] outline-none hover:bg-[var(--accent)] focus:bg-[var(--accent)]"
                  >
                    <ShieldCheck size={16} aria-hidden="true" className="text-[var(--primary)]" />
                    <span>Thiết lập TOTP</span>
                  </Link>
                </DropdownMenu.Item>
              )}
              <DropdownMenu.Item
                asChild
                onSelect={(event) => {
                  event.preventDefault();
                  setLogoutError(null);
                  setLogoutConfirmOpen(true);
                }}
              >
                <button
                  type="button"
                  className="flex w-full items-center gap-2 rounded-[var(--radius-sm)] px-2.5 py-2 text-left text-[13px] font-medium text-[var(--primary)] outline-none hover:bg-[var(--primary-soft)] focus:bg-[var(--primary-soft)]"
                >
                  <LogOut size={16} aria-hidden="true" />
                  <span>Đăng xuất</span>
                </button>
              </DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>

        <ConfirmDialog
          open={logoutConfirmOpen}
          onOpenChange={(nextOpen) => {
            if (logoutPending) return;
            setLogoutConfirmOpen(nextOpen);
            if (!nextOpen) setLogoutError(null);
          }}
          title="Kết thúc phiên làm việc?"
          confirmLabel={logoutPending ? "Đang xử lý…" : "Xác nhận đăng xuất"}
          cancelLabel="Quay lại"
          busy={logoutPending}
          description={
            <div className="space-y-3">
              <p>Bạn có thể đăng nhập lại khi cần tiếp tục công việc.</p>
              <FormErrorBanner error={logoutError} />
            </div>
          }
          onConfirm={() => {
            void (async () => {
              if (logoutBusy.current) return;
              logoutBusy.current = true;
              setLogoutPending(true);
              setLogoutError(null);
              try {
                await runtime.api.logout();
                await runtime.signedOut();
                runtime.setNotice("Bạn đã đăng xuất an toàn.");
                setLogoutConfirmOpen(false);
                router.replace("/login");
              } catch (error) {
                setLogoutError(error);
              } finally {
                logoutBusy.current = false;
                setLogoutPending(false);
              }
            })();
          }}
        />
      </div>
    </div>
  );
}
