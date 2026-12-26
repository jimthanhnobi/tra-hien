"use client";

import type { RefObject } from "react";
import Link from "next/link";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { cn } from "../../lib/cn";
import { isChildActive, type ShellNavItem } from "./nav-config";

export interface NavFlyoutProps {
  item: ShellNavItem;
  pathname: string;
  open: boolean;
  /** Opened by the mouse passing over: never take focus away from the page. */
  byHover: boolean;
  labelledBy: string;
  triggerRef: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
  onPointerEnter: () => void;
  onPointerLeave: () => void;
  onNavigate?: () => void;
}

/** Sub-menu shown next to the icon while the sidebar is collapsed. */
export function NavFlyout({
  item,
  pathname,
  open,
  byHover,
  labelledBy,
  triggerRef,
  onClose,
  onPointerEnter,
  onPointerLeave,
  onNavigate
}: NavFlyoutProps) {
  const children = item.children ?? [];
  // Radix forwards this handler at runtime but leaves it out of the public type.
  const focusProps = {
    onOpenAutoFocus: (event: Event) => {
      if (byHover) event.preventDefault();
    }
  };

  return (
    <DropdownMenu.Root
      open={open}
      modal={false}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DropdownMenu.Trigger asChild>
        <span aria-hidden="true" tabIndex={-1} className="pointer-events-none absolute inset-0" />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          {...focusProps}
          side="right"
          align="start"
          sideOffset={10}
          aria-labelledby={labelledBy}
          onPointerEnter={onPointerEnter}
          onPointerLeave={onPointerLeave}
          onInteractOutside={(event) => {
            if (event.target instanceof Node && triggerRef.current?.contains(event.target)) {
              event.preventDefault();
            }
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (!byHover) triggerRef.current?.focus();
          }}
          className="ui-nav-flyout z-40 w-[220px] rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg)] p-1.5 shadow-[var(--shadow-popover)]"
        >
          <DropdownMenu.Label className="px-2 py-1 text-[11px] font-semibold text-[var(--muted)]">
            {item.label}
          </DropdownMenu.Label>
          {children.map((child) => {
            const childActive = isChildActive(child, pathname, children);
            return (
              <DropdownMenu.Item key={child.id} asChild>
                <Link
                  prefetch
                  href={child.href}
                  onClick={onNavigate}
                  aria-current={childActive ? "page" : undefined}
                  className={cn(
                    "flex h-8 items-center rounded-[var(--radius-sm)] px-2 text-[13px] outline-none transition-colors duration-150",
                    childActive
                      ? "bg-[var(--accent)] font-semibold text-[var(--fg)]"
                      : "text-[var(--fg-2)] hover:bg-[var(--accent)] hover:text-[var(--fg)] focus:bg-[var(--accent)]"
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
  );
}
