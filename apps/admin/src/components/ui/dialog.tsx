"use client";

import { useEffect, type ReactNode } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Loader2, X } from "lucide-react";
import { cn } from "../../lib/cn";
import { Button } from "./button";

export type ModalSize = "sm" | "md" | "lg" | "xl" | "2xl";

const MODAL_SIZE_CLASSES: Record<ModalSize, string> = {
  sm: "max-w-sm",
  md: "max-w-md",
  lg: "max-w-xl",
  xl: "max-w-2xl",
  "2xl": "max-w-3xl"
};

export type ModalLayer = "base" | "nested";

const MODAL_LAYER_CLASSES: Record<ModalLayer, string> = {
  base: "z-50",
  nested: "z-[65]"
};

export interface ModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  subtitle?: string;
  badge?: ReactNode;
  size?: ModalSize;
  layer?: ModalLayer;
  footer?: ReactNode;
  children: ReactNode;
  className?: string;
}

export function Modal({
  open,
  onOpenChange,
  title,
  description,
  subtitle,
  badge,
  size = "md",
  layer = "base",
  footer,
  children,
  className
}: ModalProps) {
  const subtitleText = subtitle ?? description;
  const layerClass = MODAL_LAYER_CLASSES[layer];

  function handleOpenChange(nextOpen: boolean) {
    if (!nextOpen) {
      if (document.querySelector('[data-ui-confirm-dialog="true"]')) {
        return;
      }
      if (
        layer === "base" &&
        document.querySelector('[data-ui-modal-layer="nested"]')
      ) {
        return;
      }
    }
    onOpenChange(nextOpen);
  }

  return (
    <Dialog.Root open={open} onOpenChange={handleOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay
          className={cn(
            "fixed inset-0 bg-[#15271e]/40 backdrop-blur-[1px]",
            layerClass
          )}
        />
        <Dialog.Content
          data-ui-modal-layer={layer}
          className={cn(
            "fixed left-1/2 top-1/2 flex max-h-[min(82dvh,720px)] w-[calc(100vw-32px)] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-[16px] border border-[var(--border)] bg-[var(--bg)] shadow-[var(--shadow-dialog)] focus:outline-none",
            layerClass,
            MODAL_SIZE_CLASSES[size],
            className
          )}
        >
          <div className="flex shrink-0 items-start justify-between gap-3 border-b border-[var(--border)] bg-[var(--bg)] px-5 py-3.5">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <Dialog.Title className="text-[16px] font-semibold leading-6 text-[var(--fg)]">
                  {title}
                </Dialog.Title>
                {badge}
              </div>
              {subtitleText ? (
                <Dialog.Description className="mt-1 text-[13px] leading-5 text-[var(--muted)]">
                  {subtitleText}
                </Dialog.Description>
              ) : (
                <Dialog.Description className="sr-only">
                  {title}
                </Dialog.Description>
              )}
            </div>

            <Dialog.Close asChild>
              <button
                type="button"
                aria-label="Đóng hộp thoại"
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[var(--radius-md)] text-[var(--muted)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--fg)]"
              >
                <X size={17} aria-hidden="true" />
              </button>
            </Dialog.Close>
          </div>

          <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>

          {footer && (
            <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-[var(--border)] bg-[var(--canvas)] px-5 py-3">
              {footer}
            </div>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export type DrawerSize = "md" | "lg" | "xl";

export interface DrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  subtitle?: string;
  badge?: ReactNode;
  size?: DrawerSize;
  layer?: ModalLayer;
  footer?: ReactNode;
  children: ReactNode;
  className?: string;
}

export function Drawer({
  open,
  onOpenChange,
  title,
  subtitle,
  badge,
  size = "lg",
  layer,
  footer,
  children,
  className
}: DrawerProps) {
  const modalSize: ModalSize =
    size === "md" ? "lg" : size === "lg" ? "xl" : "2xl";

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      subtitle={subtitle}
      badge={badge}
      size={modalSize}
      layer={layer}
      footer={footer}
      className={className}
    >
      {children}
    </Modal>
  );
}

export type ConfirmTone = "primary" | "danger";

export interface ConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  tone?: ConfirmTone;
  busy?: boolean;
  onConfirm: () => void;
}

export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  cancelLabel = "Hủy",
  tone = "primary",
  busy = false,
  onConfirm
}: ConfirmDialogProps) {
  function handleOpenChange(nextOpen: boolean) {
    if (busy) return;
    onOpenChange(nextOpen);
  }

  useEffect(() => {
    if (!open) return;
    function handleEscape(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!busy) {
        onOpenChange(false);
      }
    }
    document.addEventListener("keydown", handleEscape, { capture: true });
    return () => {
      document.removeEventListener("keydown", handleEscape, { capture: true });
    };
  }, [busy, onOpenChange, open]);

  return (
    <Dialog.Root open={open} onOpenChange={handleOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[80] bg-[#15271e]/40 backdrop-blur-[1px]" />
        <Dialog.Content
          data-ui-confirm-dialog="true"
          className="fixed left-1/2 top-1/2 z-[80] flex max-h-[calc(100dvh-48px)] w-[calc(100vw-32px)] max-w-md -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-[16px] border border-[var(--border)] bg-[var(--bg)] shadow-[var(--shadow-dialog)] focus:outline-none"
        >
          <div className="flex shrink-0 items-start justify-between gap-3 border-b border-[var(--border)] px-5 py-4">
            <Dialog.Title className="text-[16px] font-semibold leading-6 text-[var(--fg)]">
              {title}
            </Dialog.Title>
            <Dialog.Close asChild>
              <button
                type="button"
                disabled={busy}
                aria-label="Đóng hộp thoại"
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[var(--radius-md)] text-[var(--muted)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--fg)] disabled:pointer-events-none disabled:opacity-50"
              >
                <X size={17} aria-hidden="true" />
              </button>
            </Dialog.Close>
          </div>

          <div className="flex-1 overflow-y-auto px-5 py-4">
            <Dialog.Description asChild>
              <div className="text-[13.5px] leading-relaxed text-[var(--muted)]">
                {description}
              </div>
            </Dialog.Description>
          </div>

          <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-[var(--border)] bg-[var(--canvas)] px-5 py-3.5">
            <Dialog.Close asChild>
              <Button variant="outline" size="md" disabled={busy}>
                {cancelLabel}
              </Button>
            </Dialog.Close>
            <Button
              variant={tone === "danger" ? "danger" : "primary"}
              size="md"
              disabled={busy}
              aria-busy={busy || undefined}
              onClick={onConfirm}
            >
              {busy && (
                <Loader2
                  size={14}
                  aria-hidden="true"
                  className="animate-spin"
                />
              )}
              <span>{confirmLabel}</span>
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
