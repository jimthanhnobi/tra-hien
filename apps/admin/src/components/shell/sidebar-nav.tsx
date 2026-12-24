"use client";

import { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowUpRight,
  ChartColumn,
  ChartPie,
  ChevronRight,
  Coffee,
  Megaphone,
  Monitor,
  Newspaper,
  ShoppingCart,
  SlidersHorizontal,
  Store,
  Users,
  Warehouse
} from "lucide-react";
import { cn } from "../../lib/cn";
import { NavCollapse } from "./nav-collapse";
import { NavFlyout } from "./nav-flyout";
import {
  isChildActive,
  isNavItemActive,
  type ShellIconName,
  type ShellNavGroup,
  type ShellNavItem
} from "./nav-config";

const SHELL_ICONS: Record<ShellIconName, typeof ChartPie> = {
  dashboard: ChartPie,
  sales: ShoppingCart,
  products: Coffee,
  inventory: Warehouse,
  customers: Users,
  content: Newspaper,
  marketing: Megaphone,
  reports: ChartColumn,
  settings: SlidersHorizontal,
  globe: Monitor,
  store: Store
};

const HOVER_OPEN_MS = 70;
const HOVER_CLOSE_MS = 180;

/** Text that fades while the sidebar width moves, so nothing wraps or jumps. */
export function sidebarTextClass(collapsed: boolean): string {
  return cn(
    "overflow-hidden whitespace-nowrap transition-opacity",
    collapsed ? "opacity-0 duration-100" : "opacity-100 delay-75 duration-200"
  );
}

function rowClass(collapsed: boolean, highlighted: boolean): string {
  return cn(
    "flex h-[34px] w-full items-center gap-2.5 overflow-hidden rounded-[var(--radius-md)] pr-2 text-left text-[14px] transition-[padding,background-color,color] duration-200",
    collapsed ? "pl-[13.5px]" : "pl-2",
    highlighted
      ? "bg-[var(--accent)] font-semibold text-[var(--fg)]"
      : "font-normal text-[var(--fg-2)] hover:bg-[var(--accent)] hover:text-[var(--fg)]"
  );
}

interface FlyoutState {
  id: string;
  byHover: boolean;
}

export interface SidebarNavProps {
  groups: readonly ShellNavGroup[];
  pathname: string;
  collapsed: boolean;
  onNavigate?: () => void;
}

export function SidebarNav({ groups, pathname, collapsed, onNavigate }: SidebarNavProps) {
  const [groupOverrides, setGroupOverrides] = useState<Record<string, boolean>>({});
  const [flyout, setFlyout] = useState<FlyoutState | null>(null);
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  function clearHoverTimer() {
    if (hoverTimer.current !== null) clearTimeout(hoverTimer.current);
    hoverTimer.current = null;
  }

  useEffect(() => clearHoverTimer, []);

  function hoverOpen(id: string) {
    clearHoverTimer();
    hoverTimer.current = setTimeout(() => {
      setFlyout((current) => (current?.id === id ? current : { id, byHover: true }));
    }, HOVER_OPEN_MS);
  }

  function hoverClose() {
    clearHoverTimer();
    hoverTimer.current = setTimeout(() => {
      setFlyout((current) => (current?.byHover ? null : current));
    }, HOVER_CLOSE_MS);
  }

  function isGroupOpen(item: ShellNavItem): boolean {
    return groupOverrides[item.id] ?? isNavItemActive(item, pathname);
  }

  return (
    <nav
      aria-label="Điều hướng chính"
      className={cn(
        "flex-1 overflow-y-auto overflow-x-hidden px-2 py-1",
        collapsed ? "[scrollbar-width:none]" : "[scrollbar-width:thin]"
      )}
    >
      {groups.map((group, groupIndex) => (
        <div key={group.id} className={groupIndex > 0 ? "mt-2" : undefined}>
          <p
            aria-hidden={collapsed || undefined}
            className={cn(
              "flex items-center overflow-hidden whitespace-nowrap px-2 text-xs font-medium text-[var(--muted)] transition-[height,opacity] duration-200",
              collapsed ? "h-0 opacity-0" : "h-8 opacity-100"
            )}
          >
            {group.label}
          </p>
          <ul className="m-0 list-none space-y-0.5 p-0">
            {group.items.map((item) =>
              item.children && item.children.length > 0 ? (
                <NavBranch
                  key={item.id}
                  item={item}
                  pathname={pathname}
                  collapsed={collapsed}
                  open={isGroupOpen(item)}
                  flyout={collapsed && flyout?.id === item.id ? flyout : null}
                  onToggle={() => {
                    const next = !isGroupOpen(item);
                    setGroupOverrides((prev) => ({ ...prev, [item.id]: next }));
                  }}
                  onFlyoutPress={() => {
                    clearHoverTimer();
                    setFlyout((current) =>
                      current?.id === item.id && !current.byHover
                        ? null
                        : { id: item.id, byHover: false }
                    );
                  }}
                  onFlyoutClose={() => {
                    clearHoverTimer();
                    setFlyout((current) => (current?.id === item.id ? null : current));
                  }}
                  onHoverOpen={() => hoverOpen(item.id)}
                  onHoverKeep={clearHoverTimer}
                  onHoverClose={hoverClose}
                  onNavigate={onNavigate}
                />
              ) : (
                <NavLeaf
                  key={item.id}
                  item={item}
                  active={isNavItemActive(item, pathname)}
                  collapsed={collapsed}
                  onNavigate={onNavigate}
                />
              )
            )}
          </ul>
        </div>
      ))}
    </nav>
  );
}

function NavLeaf({
  item,
  active,
  collapsed,
  onNavigate
}: {
  item: ShellNavItem;
  active: boolean;
  collapsed: boolean;
  onNavigate?: () => void;
}) {
  const Icon = SHELL_ICONS[item.icon];
  const href = item.href ?? "/";
  const label = <span className={cn("min-w-0 flex-1", sidebarTextClass(collapsed))}>{item.label}</span>;

  if (item.external) {
    return (
      <li>
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          title={collapsed ? item.label : undefined}
          className={rowClass(collapsed, false)}
        >
          <Icon size={17} aria-hidden="true" className="shrink-0" />
          {label}
          {!collapsed && (
            <ArrowUpRight size={14} aria-hidden="true" className="shrink-0 text-[var(--faint)]" />
          )}
        </a>
      </li>
    );
  }

  return (
    <li>
      <Link
        prefetch
        href={href}
        onClick={onNavigate}
        title={collapsed ? item.label : undefined}
        aria-current={active ? "page" : undefined}
        className={rowClass(collapsed, active)}
      >
        <Icon size={17} aria-hidden="true" className="shrink-0" />
        {label}
        {item.statusTag && !collapsed && (
          <span className="rounded-md bg-[var(--warn-bg)] px-1.5 py-0.5 text-[11px] font-semibold text-[var(--warn-fg)]">
            {item.statusTag}
          </span>
        )}
      </Link>
    </li>
  );
}

interface NavBranchProps {
  item: ShellNavItem;
  pathname: string;
  collapsed: boolean;
  open: boolean;
  flyout: FlyoutState | null;
  onToggle: () => void;
  onFlyoutPress: () => void;
  onFlyoutClose: () => void;
  onHoverOpen: () => void;
  onHoverKeep: () => void;
  onHoverClose: () => void;
  onNavigate?: () => void;
}

function NavBranch({
  item,
  pathname,
  collapsed,
  open,
  flyout,
  onToggle,
  onFlyoutPress,
  onFlyoutClose,
  onHoverOpen,
  onHoverKeep,
  onHoverClose,
  onNavigate
}: NavBranchProps) {
  const Icon = SHELL_ICONS[item.icon];
  const buttonId = useId();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const active = isNavItemActive(item, pathname);
  const children = item.children ?? [];

  return (
    <li className="relative">
      <div className="relative">
        <button
          ref={buttonRef}
          id={buttonId}
          type="button"
          title={collapsed && !flyout ? item.label : undefined}
          aria-haspopup={collapsed ? "menu" : undefined}
          aria-expanded={collapsed ? flyout !== null : open}
          onClick={collapsed ? onFlyoutPress : onToggle}
          onPointerEnter={(event) => {
            if (collapsed && event.pointerType === "mouse") onHoverOpen();
          }}
          onPointerLeave={(event) => {
            if (collapsed && event.pointerType === "mouse") onHoverClose();
          }}
          className={cn(
            rowClass(collapsed, collapsed && (active || flyout !== null)),
            active && "font-semibold text-[var(--fg)]"
          )}
        >
          <Icon size={17} aria-hidden="true" className="shrink-0" />
          <span className={cn("min-w-0 flex-1", sidebarTextClass(collapsed))}>{item.label}</span>
          {!collapsed && (
            <ChevronRight
              size={15}
              aria-hidden="true"
              className={cn(
                "shrink-0 text-[var(--faint)] transition-transform duration-200",
                open && "rotate-90"
              )}
            />
          )}
        </button>
        {collapsed && (
          <NavFlyout
            item={item}
            pathname={pathname}
            open={flyout !== null}
            byHover={flyout?.byHover ?? true}
            labelledBy={buttonId}
            triggerRef={buttonRef}
            onClose={onFlyoutClose}
            onPointerEnter={onHoverKeep}
            onPointerLeave={onHoverClose}
            onNavigate={onNavigate}
          />
        )}
      </div>

      <NavCollapse open={open && !collapsed}>
        <div className="pl-4 pt-0.5">
          <ul className="relative m-0 list-none space-y-0.5 py-1 pl-5">
            {/* Rail that bends softly into the last item */}
            <li
              aria-hidden="true"
              role="presentation"
              className="pointer-events-none absolute bottom-[19px] left-0 top-1 w-4 rounded-bl-[10px] border-b-2 border-l-2 border-[var(--rail)]"
            />
            {children.map((child, index) => {
              const childActive = isChildActive(child, pathname, children);
              return (
                <li key={child.id} className="relative">
                  <Link
                    prefetch
                    href={child.href}
                    onClick={onNavigate}
                    aria-current={childActive ? "page" : undefined}
                    className={cn(
                      "group relative flex h-8 items-center whitespace-nowrap rounded-[var(--radius-md)] px-2.5 text-[13.5px] transition-colors duration-150",
                      childActive
                        ? "bg-[var(--accent)] font-semibold text-[var(--fg)]"
                        : "font-normal text-[var(--muted)] hover:bg-[var(--accent)] hover:text-[var(--fg)]"
                    )}
                  >
                    {/* Tree dash ("| -") with a small gap on both sides; the last item has the rail's own bend */}
                    {index < children.length - 1 && (
                      <span
                        aria-hidden="true"
                        className={cn(
                          "pointer-events-none absolute -left-[15px] top-1/2 h-0.5 w-[11px] origin-left -translate-y-1/2 rounded-full bg-[var(--rail)] transition-transform duration-200",
                          childActive ? "scale-x-100" : "scale-x-0 group-hover:scale-x-100"
                        )}
                      />
                    )}
                    <span className="truncate">{child.label}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      </NavCollapse>
    </li>
  );
}
