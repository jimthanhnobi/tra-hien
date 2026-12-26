"use client";

import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";

/** Full-screen shell of the phone menus. The browser's dialog keeps focus inside, handles Esc and gives focus back. */
export function ModalShell({
  id,
  label,
  testId,
  overlayClassName,
  onClose,
  children
}: {
  id?: string;
  label: string;
  testId?: string;
  overlayClassName: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement | null>(null);

  // Layout effect: close() must run while the dialog is still in the page, or focus is not given back.
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previousOverflow;
      dialog?.close();
    };
  }, []);

  // Hidden from 1024px up, where an open dialog would still block the page behind it.
  useEffect(() => {
    const desktop = window.matchMedia("(min-width: 1024px)");
    const onChange = () => {
      if (desktop.matches) onClose();
    };
    desktop.addEventListener("change", onChange);
    return () => desktop.removeEventListener("change", onChange);
  }, [onClose]);

  if (typeof document === "undefined") return null;

  return createPortal(
    <dialog
      ref={ref}
      id={id}
      aria-label={label}
      data-testid={testId}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      className="fixed inset-0 m-0 flex h-full max-h-none w-full max-w-none overflow-hidden bg-transparent text-inherit backdrop:bg-transparent lg:hidden"
    >
      <div className={`fixed inset-0 ${overlayClassName}`} onClick={onClose} aria-hidden="true" />
      {children}
    </dialog>,
    document.body
  );
}
