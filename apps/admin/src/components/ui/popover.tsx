"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode
} from "react";
import { cn } from "../../lib/cn";

export interface PopoverProps {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  trigger: ReactNode;
  align?: "start" | "end";
  className?: string;
  children: ReactNode;
  ariaLabel?: string;
}

export function Popover({
  open: controlledOpen,
  onOpenChange,
  trigger,
  align = "start",
  className,
  children,
  ariaLabel
}: PopoverProps) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const isControlled = controlledOpen !== undefined;
  const open = isControlled ? controlledOpen : uncontrolledOpen;
  const containerRef = useRef<HTMLDivElement | null>(null);

  const setOpen = useCallback(
    (next: boolean) => {
      if (!isControlled) {
        setUncontrolledOpen(next);
      }
      onOpenChange?.(next);
    },
    [isControlled, onOpenChange]
  );

  const handleTriggerClick = useCallback(
    (event: MouseEvent<HTMLDivElement>) => {
      if (event.defaultPrevented) return;
      setOpen(!open);
    },
    [open, setOpen]
  );

  useEffect(() => {
    if (!open) return;

    function handlePointerDown(event: PointerEvent) {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (containerRef.current?.contains(target)) return;
      const element =
        target instanceof Element ? target : target.parentElement;
      if (
        element?.closest("[data-ui-select-content], [data-ui-picker-content]")
      ) {
        return;
      }
      setOpen(false);
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      if (
        document.querySelector(
          "[data-ui-select-content], [data-ui-picker-content]"
        )
      ) {
        return;
      }
      event.stopPropagation();
      setOpen(false);
    }

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [open, setOpen]);

  return (
    <div ref={containerRef} className="relative inline-flex">
      <div className="inline-flex" onClick={handleTriggerClick}>
        {trigger}
      </div>

      {open && (
        <div
          role="dialog"
          aria-label={ariaLabel}
          className={cn(
            "absolute top-full z-40 mt-1.5 rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--bg)] shadow-[var(--shadow-popover)]",
            align === "end" ? "right-0" : "left-0",
            className
          )}
        >
          {children}
        </div>
      )}
    </div>
  );
}
