"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import {
  ArrowUpRight,
  ChartNoAxesCombined,
  ChevronRight,
  ChevronsUpDown,
  FileText,
  Globe,
  LayoutDashboard,
  LogOut,
  Megaphone,
  MoreVertical,
  PlusCircle,
  Search,
  Settings,
  ShieldCheck,
  ShoppingBag,
  Store,
  Tag,
  Users,
  Warehouse
} from "lucide-react";
import type { Auth } from "../../lib/api";
import { cn } from "../../lib/cn";
import { useAdmin } from "../providers";
import { ConfirmDialog, FormErrorBanner } from "../ui/index";
import {
  filterNavGroups,
  formatUserInitials,
  formatUserRoleLabel,
  isChildActive,
  isNavItemActive,
  type ShellIconName,
  type ShellNavItem
} from "./nav-config";

const SHELL_ICONS: Record<ShellIconName, typeof LayoutDashboard> = {
  dashboard: LayoutDashboard,
  sales: ShoppingBag,
  products: Tag,
  inventory: Warehouse,
  customers: Users,
  content: FileText,
  marketing: Megaphone,
  reports: ChartNoAxesCombined,
  settings: Settings,
  globe: Globe,
  store: Store
};

export function BrandMark({ size = 32 }: { size?: number }) {
  return (
    <span
      aria-hidden="true"
      style={{ width: size, height: size }}
      className="inline-flex shrink-0 items-center justify-center rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--bg)] shadow-[var(--shadow-xs)]"
    >
      <svg
        width={Math.round(size * 0.68)}
        height={Math.round(size * 0.68)}
        viewBox="0 0 24 24"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <path
          d="M12 20V9"
          stroke="#1F4437"
          strokeWidth="1.75"
          strokeLinecap="round"
        />
        <path
          d="M12 13C12 8.8 15.2 5.2 19.5 4.5C19.2 9 16.4 13 12 13Z"
          fill="#E6F7ED"
          stroke="#208368"
          strokeWidth="1.6"
          strokeLinejoin="round"
        />
        <path
          d="M12 15.5C12 11.8 9.2 8.8 5 8C5.3 12 7.8 15.5 12 15.5Z"
          fill="#E6F7ED"
          stroke="#1F4437"
          strokeWidth="1.6"
          strokeLinejoin="round"
        />
        <circle cx="12" cy="5.5" r="1.35" fill="#A35829" />
      </svg>
    </span>
  );
}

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
  const [groupOverrides, setGroupOverrides] = useState<Record<string, boolean>>({});
  const [logoutConfirmOpen, setLogoutConfirmOpen] = useState(false);
  const [logoutPending, setLogoutPending] = useState(false);
  const [logoutError, setLogoutError] = useState<unknown>(null);
  const logoutBusy = useRef(false);
  const runtime = useAdmin();
  const router = useRouter();

  const initials = formatUserInitials(auth.user.displayName);
  const roleLabel = formatUserRoleLabel(auth.user.roles);

  function isGroupOpen(item: ShellNavItem): boolean {
    if (Object.hasOwn(groupOverrides, item.id)) {
      return Boolean(groupOverrides[item.id]);
    }
    return isNavItemActive(item, pathname);
  }

  function toggleGroup(item: ShellNavItem) {
    const currentlyOpen = isGroupOpen(item);
    setGroupOverrides((prev) => ({ ...prev, [item.id]: !currentlyOpen }));
  }

  return (
    <div
      className={cn(
        "flex h-full flex-col bg-[var(--sidebar)] text-[var(--fg)]",
        !inDrawer && "border-r border-[var(--border)]",
        effectiveCollapsed ? "w-[var(--sidebar-collapsed-width)]" : "w-[var(--sidebar-width)]"
      )}
    >
      {/* Brand + Quick Action */}
      <div className={cn("shrink-0 p-2", effectiveCollapsed ? "space-y-2.5" : "space-y-3")}>
        {effectiveCollapsed ? (
          <div className="flex justify-center pt-1">
            <Link
              href="/"
              onClick={onNavigate}
              title="Trà Hiên · Tổng quan"
              aria-label="Trà Hiên — Tổng quan"
              className="rounded-[var(--radius-md)] p-1 transition-colors hover:bg-[var(--accent)]"
            >
              <BrandMark size={32} />
            </Link>
          </div>
        ) : (
          <Link
            href="/"
            onClick={onNavigate}
            className={cn(
              "flex h-12 items-center gap-2.5 rounded-[var(--radius-md)] px-2 transition-colors hover:bg-[var(--accent)]",
              inDrawer && "pr-10"
            )}
          >
            <BrandMark size={32} />
            <span className="min-w-0 flex-1">
              <span className="block font-serif text-[22px] font-bold leading-none text-[var(--fg)]">
                Trà Hiên
              </span>
              <span className="mt-0.5 block truncate text-[11px] leading-tight text-[var(--muted)]">
                Trà cụ thủ công · Quản trị
              </span>
            </span>
            {!inDrawer && (
              <ChevronsUpDown
                size={15}
                aria-hidden="true"
                className="shrink-0 text-[var(--faint)]"
              />
            )}
          </Link>
        )}

        {!effectiveCollapsed && (
          <div className="flex items-center gap-2">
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
        )}
      </div>

      {/* Navigation Tree */}
      <nav
        aria-label="Điều hướng chính"
        className={cn(
          "flex-1 overflow-y-auto",
          effectiveCollapsed ? "space-y-1 px-2 py-2" : "space-y-3 px-2 py-1"
        )}
      >
        {groups.map((group) => (
          <div key={group.id}>
            {!effectiveCollapsed && (
              <p className="flex h-8 items-center px-2 text-xs font-medium text-[var(--muted)]">
                {group.label}
              </p>
            )}

            <ul className="m-0 list-none space-y-0.5 p-0">
              {group.items.map((item) => {
                const Icon = SHELL_ICONS[item.icon];
                const active = isNavItemActive(item, pathname);

                if (effectiveCollapsed) {
                  if (item.children && item.children.length > 0) {
                    return (
                      <li key={item.id} className="flex justify-center">
                        <DropdownMenu.Root>
                          <DropdownMenu.Trigger asChild>
                            <button
                              type="button"
                              title={item.label}
                              aria-label={item.label}
                              className={cn(
                                "inline-flex h-9 w-9 items-center justify-center rounded-[var(--radius-md)] transition-colors",
                                active
                                  ? "border border-[var(--border)] bg-[var(--bg)] text-[var(--primary)] shadow-[var(--shadow-xs)]"
                                  : "text-[var(--fg-2)] hover:bg-[var(--accent)] hover:text-[var(--fg)]"
                              )}
                            >
                              <Icon size={17} aria-hidden="true" />
                            </button>
                          </DropdownMenu.Trigger>
                          <DropdownMenu.Portal>
                            <DropdownMenu.Content
                              side="right"
                              align="start"
                              sideOffset={10}
                              className="z-40 w-[220px] rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg)] p-1.5 shadow-[var(--shadow-popover)]"
                            >
                              <DropdownMenu.Label className="px-2 py-1 text-[11px] font-semibold text-[var(--muted)]">
                                {item.label}
                              </DropdownMenu.Label>
                              {item.children.map((child) => {
                                const childActive = isChildActive(
                                  child,
                                  pathname,
                                  item.children!
                                );
                                return (
                                  <DropdownMenu.Item key={child.id} asChild>
                                    <Link
                                      href={child.href}
                                      onClick={onNavigate}
                                      aria-current={childActive ? "page" : undefined}
                                      className={cn(
                                        "flex h-8 items-center rounded-[var(--radius-sm)] px-2 text-[13px] outline-none transition-colors",
                                        childActive
                                          ? "bg-[var(--accent)] font-semibold text-[var(--fg)]"
                                          : "text-[var(--fg-2)] hover:bg-[var(--accent)] focus:bg-[var(--accent)]"
                                      )}
                                    >
                                      {child.label}
                                    </Link>
                                  </DropdownMenu.Item>
                                );
                              })}
                            </DropdownMenu.Content>
                          </DropdownMenu.Portal>
                        </DropdownMenu.Root>
                      </li>
                    );
                  }

                  const href = item.href ?? "/";
                  return (
                    <li key={item.id} className="flex justify-center">
                      {item.external ? (
                        <a
                          href={href}
                          target="_blank"
                          rel="noopener noreferrer"
                          title={item.label}
                          aria-label={item.label}
                          className="inline-flex h-9 w-9 items-center justify-center rounded-[var(--radius-md)] text-[var(--fg-2)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--fg)]"
                        >
                          <Icon size={17} aria-hidden="true" />
                        </a>
                      ) : (
                        <Link
                          href={href}
                          onClick={onNavigate}
                          title={item.label}
                          aria-label={item.label}
                          aria-current={active ? "page" : undefined}
                          className={cn(
                            "inline-flex h-9 w-9 items-center justify-center rounded-[var(--radius-md)] transition-colors",
                            active
                              ? "border border-[var(--border)] bg-[var(--bg)] text-[var(--primary)] shadow-[var(--shadow-xs)]"
                              : "text-[var(--fg-2)] hover:bg-[var(--accent)] hover:text-[var(--fg)]"
                          )}
                        >
                          <Icon size={17} aria-hidden="true" />
                          <span className="sr-only">{item.label}</span>
                        </Link>
                      )}
                    </li>
                  );
                }

                // Expanded sidebar item with children
                if (item.children && item.children.length > 0) {
                  const open = isGroupOpen(item);
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        aria-expanded={open}
                        onClick={() => toggleGroup(item)}
                        className={cn(
                          "flex h-8 w-full items-center gap-2 rounded-[var(--radius-md)] px-2 text-left text-[14px] transition-colors",
                          active
                            ? "font-semibold text-[var(--fg)] hover:bg-[var(--accent)]"
                            : "font-normal text-[var(--fg-2)] hover:bg-[var(--accent)] hover:text-[var(--fg)]"
                        )}
                      >
                        <Icon
                          size={16}
                          aria-hidden="true"
                          className={cn(
                            "shrink-0",
                            active ? "text-[var(--fg)]" : "text-[var(--fg-2)]"
                          )}
                        />
                        <span className="min-w-0 flex-1 truncate">{item.label}</span>
                        <ChevronRight
                          size={15}
                          aria-hidden="true"
                          className={cn(
                            "shrink-0 text-[var(--faint)] transition-transform duration-150",
                            open && "rotate-90"
                          )}
                        />
                      </button>

                      {open && (
                        <div className="pl-[15px] pr-1 pt-0.5">
                          <ul className="m-0 list-none space-y-0.5 border-l border-[var(--border)] py-1 pl-2.5">
                            {item.children.map((child) => {
                              const childActive = isChildActive(
                                child,
                                pathname,
                                item.children!
                              );
                              return (
                                <li key={child.id}>
                                  <Link
                                    href={child.href}
                                    onClick={onNavigate}
                                    aria-current={childActive ? "page" : undefined}
                                    className={cn(
                                      "group relative flex h-8 items-center rounded-[var(--radius-md)] px-2.5 text-[13.5px] transition-colors",
                                      childActive
                                        ? "border border-[var(--border)] bg-[var(--bg)] font-semibold text-[var(--fg)] shadow-[var(--shadow-xs)]"
                                        : "font-normal text-[var(--muted)] hover:bg-[var(--accent)] hover:text-[var(--fg)]"
                                    )}
                                  >
                                    {/* Left rail highlight: hover darkens rail, active renders #1F4437 bar */}
                                    <span
                                      aria-hidden="true"
                                      className={cn(
                                        "pointer-events-none absolute -left-[11.5px] top-0.5 bottom-0.5 w-[2px] rounded-full transition-colors",
                                        childActive
                                          ? "bg-[var(--primary-active-bar)]"
                                          : "bg-transparent group-hover:bg-[var(--muted)]"
                                      )}
                                    />
                                    <span className="truncate">{child.label}</span>
                                  </Link>
                                </li>
                              );
                            })}
                          </ul>
                        </div>
                      )}
                    </li>
                  );
                }

                // Expanded leaf link
                const href = item.href ?? "/";
                if (item.external) {
                  return (
                    <li key={item.id}>
                      <a
                        href={href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex h-8 items-center gap-2 rounded-[var(--radius-md)] px-2 text-[14px] text-[var(--fg-2)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--fg)]"
                      >
                        <Icon size={16} aria-hidden="true" className="shrink-0 text-[var(--fg-2)]" />
                        <span className="min-w-0 flex-1 truncate">{item.label}</span>
                        <ArrowUpRight size={14} aria-hidden="true" className="shrink-0 text-[var(--faint)]" />
                      </a>
                    </li>
                  );
                }

                return (
                  <li key={item.id}>
                    <Link
                      href={href}
                      onClick={onNavigate}
                      aria-current={active ? "page" : undefined}
                      className={cn(
                        "flex h-8 items-center gap-2 rounded-[var(--radius-md)] px-2 text-[14px] transition-colors",
                        active
                          ? "border border-[var(--border)] bg-[var(--bg)] font-semibold text-[var(--fg)] shadow-[var(--shadow-xs)]"
                          : "font-normal text-[var(--fg-2)] hover:bg-[var(--accent)] hover:text-[var(--fg)]"
                      )}
                    >
                      <Icon
                        size={16}
                        aria-hidden="true"
                        className={cn(
                          "shrink-0",
                          active ? "text-[var(--primary)]" : "text-[var(--fg-2)]"
                        )}
                      />
                      <span className="min-w-0 flex-1 truncate">{item.label}</span>
                      {item.statusTag && (
                        <span className="rounded-md bg-[var(--warn-bg)] px-1.5 py-0.5 text-[11px] font-semibold text-[var(--warn-fg)]">
                          {item.statusTag}
                        </span>
                      )}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      {/* Footer User Account Menu */}
      <div className="shrink-0 border-t border-[var(--border-soft)] p-2">
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <button
              type="button"
              title={effectiveCollapsed ? `Tài khoản ${auth.user.displayName}` : undefined}
              className={cn(
                "flex w-full items-center rounded-[var(--radius-md)] transition-colors hover:bg-[var(--accent)]",
                effectiveCollapsed ? "h-10 justify-center p-1" : "h-12 gap-2.5 px-2 text-left"
              )}
            >
              <span
                aria-hidden="true"
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[var(--radius)] bg-[var(--primary-soft)] text-xs font-bold text-[var(--primary-ink)]"
              >
                {initials}
              </span>
              {effectiveCollapsed ? (
                <span className="sr-only">Tài khoản {auth.user.displayName}</span>
              ) : (
                <>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-semibold leading-4 text-[var(--fg-2)]">
                      <span className="sr-only">Tài khoản </span>
                      {auth.user.displayName}
                    </span>
                    <span className="mt-0.5 block truncate text-[11px] leading-tight text-[var(--muted)]">
                      {roleLabel}
                    </span>
                  </span>
                  <MoreVertical size={15} aria-hidden="true" className="shrink-0 text-[var(--muted)]" />
                </>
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
