"use client";

import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode
} from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { Copy, MoreHorizontal } from "lucide-react";
import { copyTextToClipboard } from "../../lib/clipboard";
import { cn } from "../../lib/cn";
import { Button } from "./button";
import { useToast } from "./toast";

export function hasActiveTextSelection(): boolean {
  if (typeof window === "undefined") return false;
  const selectedText = window.getSelection?.()?.toString().trim() ?? "";
  return selectedText.length > 0;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Node)) return false;
  const element = target instanceof Element ? target : target.parentElement;
  if (!element) return false;
  const tagName = element.tagName.toUpperCase();
  if (tagName === "INPUT" || tagName === "TEXTAREA" || tagName === "SELECT") {
    return true;
  }
  if (element instanceof HTMLElement && element.isContentEditable) {
    return true;
  }
  return Boolean(element.closest('[contenteditable="true"]'));
}

export interface RowContextMenuItem {
  readonly id: string;
  readonly label: string;
  readonly hint?: string;
  readonly copyValue?: string;
  readonly copyLabel?: string;
  readonly href?: string;
  readonly onSelect?: () => void;
  readonly icon?: ReactNode;
  readonly tone?: "default" | "danger";
  readonly disabled?: boolean;
  readonly dividerBefore?: boolean;
}

export interface RowContextMenuProps {
  open: boolean;
  position: { x: number; y: number } | null;
  title?: string;
  items: readonly RowContextMenuItem[];
  onClose: () => void;
}

const MENU_MARGIN = 8;
const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;

export function RowContextMenu({
  open,
  position,
  title,
  items,
  onClose
}: RowContextMenuProps) {
  const toast = useToast();
  const menuRef = useRef<HTMLDivElement | null>(null);

  const isVisible = open && position !== null && items.length > 0;

  useIsomorphicLayoutEffect(() => {
    if (!isVisible || !position) return;
    const menuEl = menuRef.current;
    if (!menuEl) return;

    const rect = menuEl.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    let left = position.x;
    if (left + rect.width > vw - MENU_MARGIN) {
      left = position.x - rect.width;
    }
    left = Math.max(
      MENU_MARGIN,
      Math.min(left, Math.max(MENU_MARGIN, vw - rect.width - MENU_MARGIN))
    );

    let top = position.y;
    if (top + rect.height > vh - MENU_MARGIN) {
      top = position.y - rect.height;
    }
    top = Math.max(
      MENU_MARGIN,
      Math.min(top, Math.max(MENU_MARGIN, vh - rect.height - MENU_MARGIN))
    );

    menuEl.style.left = `${left}px`;
    menuEl.style.top = `${top}px`;
    menuEl.style.visibility = "visible";
    menuEl.focus({ preventScroll: true });
  }, [isVisible, items.length, position]);

  useEffect(() => {
    if (!isVisible) return;

    function handleOutsidePointerDown(event: PointerEvent) {
      const target = event.target;
      if (target instanceof Node && menuRef.current?.contains(target)) {
        return;
      }
      onClose();
    }

    function handleOutsideContextMenu(event: MouseEvent) {
      const target = event.target;
      if (target instanceof Node && menuRef.current?.contains(target)) {
        return;
      }
      onClose();
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      onClose();
    }

    function handleScroll(event: Event) {
      const target = event.target;
      if (target instanceof Node && menuRef.current?.contains(target)) {
        return;
      }
      onClose();
    }

    function handleResize() {
      onClose();
    }

    document.addEventListener("pointerdown", handleOutsidePointerDown, true);
    document.addEventListener("contextmenu", handleOutsideContextMenu, true);
    document.addEventListener("keydown", handleKeyDown, true);
    window.addEventListener("scroll", handleScroll, true);
    window.addEventListener("resize", handleResize);

    return () => {
      document.removeEventListener("pointerdown", handleOutsidePointerDown, true);
      document.removeEventListener("contextmenu", handleOutsideContextMenu, true);
      document.removeEventListener("keydown", handleKeyDown, true);
      window.removeEventListener("scroll", handleScroll, true);
      window.removeEventListener("resize", handleResize);
    };
  }, [isVisible, onClose]);

  const handleMenuKeyDown = useCallback((event: ReactKeyboardEvent<HTMLDivElement>) => {
    const keys = ["ArrowDown", "ArrowUp", "Home", "End"];
    if (!keys.includes(event.key)) return;

    const menuEl = menuRef.current;
    if (!menuEl) return;

    const menuItems = Array.from(
      menuEl.querySelectorAll<HTMLElement>(
        '[role="menuitem"]:not([aria-disabled="true"]):not(:disabled)'
      )
    );
    if (menuItems.length === 0) return;

    event.preventDefault();
    const currentIndex = menuItems.findIndex((el) => el === document.activeElement);

    if (event.key === "Home") {
      menuItems[0].focus();
      return;
    }
    if (event.key === "End") {
      menuItems[menuItems.length - 1].focus();
      return;
    }
    if (event.key === "ArrowDown") {
      const nextIndex = currentIndex < 0 ? 0 : (currentIndex + 1) % menuItems.length;
      menuItems[nextIndex].focus();
      return;
    }
    if (event.key === "ArrowUp") {
      const prevIndex =
        currentIndex <= 0 ? menuItems.length - 1 : currentIndex - 1;
      menuItems[prevIndex].focus();
    }
  }, []);

  const handleCopyItem = useCallback(
    async (item: RowContextMenuItem) => {
      if (item.disabled) return;
      if (!item.copyValue) {
        onClose();
        return;
      }
      const ok = await copyTextToClipboard(item.copyValue);
      if (ok) {
        toast.success(`Đã sao chép ${item.copyLabel ?? item.label}`, item.copyValue);
      } else {
        toast.error(
          `Không thể sao chép ${item.copyLabel ?? item.label}`,
          "Trình duyệt chặn truy cập bộ nhớ tạm."
        );
      }
      onClose();
      if (ok) {
        item.onSelect?.();
      }
    },
    [onClose, toast]
  );

  if (!isVisible || typeof document === "undefined") {
    return null;
  }

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      tabIndex={-1}
      data-ui-context-menu="true"
      onKeyDown={handleMenuKeyDown}
      onContextMenu={(event) => event.preventDefault()}
      style={{ left: -9999, top: -9999, visibility: "hidden" }}
      className="pointer-events-auto fixed z-[70] max-h-[calc(100dvh-16px)] min-w-[210px] max-w-[min(300px,calc(100vw-16px))] overflow-y-auto rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg)] p-1 shadow-[var(--shadow-popover)] outline-none"
    >
      {title && (
        <>
          <div className="truncate px-2.5 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-[var(--faint)]">
            {title}
          </div>
          <div role="separator" className="my-1 h-px bg-[var(--border-soft)]" />
        </>
      )}

      {items.map((item, index) => {
        const toneClass =
          item.tone === "danger"
            ? "text-[var(--bad-fg)] hover:bg-[var(--bad-bg)] focus:bg-[var(--bad-bg)]"
            : "text-[var(--fg)] hover:bg-[var(--accent)] focus:bg-[var(--accent)]";
        const itemClass = cn(
          "flex w-full items-center gap-2 rounded-[var(--radius-sm)] px-2.5 py-1.5 text-left text-[13px] leading-5 outline-none transition-colors",
          item.disabled
            ? "cursor-not-allowed opacity-50"
            : cn("cursor-pointer", toneClass)
        );
        const iconNode =
          item.icon ??
          (item.copyValue !== undefined ? (
            <Copy size={14} aria-hidden="true" className="shrink-0 opacity-70" />
          ) : null);

        const content = (
          <>
            {iconNode && (
              <span aria-hidden="true" className="flex h-4 w-4 shrink-0 items-center justify-center">
                {iconNode}
              </span>
            )}
            <span className="min-w-0 flex-1 truncate">{item.label}</span>
            {item.hint && (
              <span className="ml-2 max-w-[110px] shrink-0 truncate font-mono text-[11px] text-[var(--faint)]">
                {item.hint}
              </span>
            )}
          </>
        );

        return (
          <Fragment key={item.id}>
            {item.dividerBefore && index > 0 && (
              <div role="separator" className="my-1 h-px bg-[var(--border-soft)]" />
            )}
            {item.href && !item.disabled ? (
              <Link
                role="menuitem"
                href={item.href}
                onClick={onClose}
                className={itemClass}
              >
                {content}
              </Link>
            ) : (
              <button
                type="button"
                role="menuitem"
                disabled={item.disabled}
                aria-disabled={item.disabled ? "true" : undefined}
                onClick={() => {
                  if (item.disabled) return;
                  if (item.copyValue !== undefined) {
                    void handleCopyItem(item);
                    return;
                  }
                  onClose();
                  item.onSelect?.();
                }}
                className={itemClass}
              >
                {content}
              </button>
            )}
          </Fragment>
        );
      })}
    </div>,
    document.body
  );
}

export interface RowContextMenuState<T> {
  readonly payload: T;
  readonly position: { x: number; y: number };
}

export function useRowContextMenu<T>() {
  const [state, setState] = useState<RowContextMenuState<T> | null>(null);

  const handleContextMenu = useCallback(
    (event: ReactMouseEvent, payload: T) => {
      if (hasActiveTextSelection() || isEditableTarget(event.target)) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      setState({
        payload,
        position: { x: event.clientX, y: event.clientY }
      });
    },
    []
  );

  const openAtElement = useCallback((anchor: HTMLElement, payload: T) => {
    const rect = anchor.getBoundingClientRect();
    setState({
      payload,
      position: { x: rect.right, y: rect.bottom + 4 }
    });
  }, []);

  const close = useCallback(() => {
    setState(null);
  }, []);

  return {
    state,
    handleContextMenu,
    openAtElement,
    close
  };
}

export interface RowContextMenuButtonProps {
  ariaLabel?: string;
  onOpen: (anchor: HTMLElement) => void;
  className?: string;
}

export function RowContextMenuButton({
  ariaLabel,
  onOpen,
  className
}: RowContextMenuButtonProps) {
  return (
    <span className={cn("shrink-0", className)}>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={ariaLabel ?? "Tùy chọn sao chép và thao tác"}
        aria-haspopup="menu"
        onClick={(event) => {
          event.stopPropagation();
          onOpen(event.currentTarget);
        }}
      >
        <MoreHorizontal size={16} aria-hidden="true" />
      </Button>
    </span>
  );
}
