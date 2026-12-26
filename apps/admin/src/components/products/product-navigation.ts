"use client";

import { createElement, useEffect, useEffectEvent, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ConfirmDialog } from "../ui/index";

type NavigationApi = EventTarget & {
  traverseTo?: (key: string) => unknown;
};

type NavigateEventLike = Event & {
  navigationType?: string;
  destination?: { url?: string; key?: string };
};

// Links and document navigation keep the current form available until the user decides via ConfirmDialog (z-[80]).
/** @param notice What else would be lost, said first in the question. */
export function useProductNavigationGuard(dirty: boolean, pending: boolean, notice?: string) {
  const bypassRef = useRef(false);
  const describeLoss = useEffectEvent(() =>
    `${notice ? `${notice} ` : ""}Các thay đổi chưa lưu sẽ bị mất nếu bạn rời khỏi trang này.`);

  useEffect(() => {
    if (!dirty && !pending) return;

    let activeContainer: HTMLDivElement | null = null;
    let activeRoot: Root | null = null;

    const cleanupDialog = () => {
      const rootToUnmount = activeRoot;
      const containerToRemove = activeContainer;
      activeRoot = null;
      activeContainer = null;
      if (!rootToUnmount && !containerToRemove) return;
      queueMicrotask(() => {
        rootToUnmount?.unmount();
        containerToRemove?.remove();
      });
    };

    const openLeaveDialog = (onConfirmLeave: () => void) => {
      if (pending || activeRoot || typeof document === "undefined") return;
      const container = document.createElement("div");
      container.setAttribute("data-navigation-guard-dialog", "true");
      document.body.appendChild(container);
      const root = createRoot(container);
      activeContainer = container;
      activeRoot = root;

      const close = () => {
        cleanupDialog();
      };

      root.render(
        createElement(ConfirmDialog, {
          open: true,
          onOpenChange: (nextOpen: boolean) => {
            if (!nextOpen) close();
          },
          title: "Rời trang và bỏ thay đổi chưa lưu?",
          description: describeLoss(),
          confirmLabel: "Rời trang",
          cancelLabel: "Ở lại",
          tone: "danger",
          onConfirm: () => {
            close();
            bypassRef.current = true;
            onConfirmLeave();
          }
        })
      );
    };

    const leave = (event: BeforeUnloadEvent) => {
      if (bypassRef.current) return;
      event.preventDefault();
      event.returnValue = "";
    };

    const click = (event: MouseEvent) => {
      if (bypassRef.current) {
        bypassRef.current = false;
        return;
      }
      const link =
        event.target instanceof Element
          ? event.target.closest<HTMLAnchorElement>("a[href]")
          : null;
      if (
        !link ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        event.shiftKey ||
        link.target === "_blank"
      ) {
        return;
      }
      const url = new URL(link.href);
      if (
        url.origin === window.location.origin &&
        url.pathname === window.location.pathname &&
        url.search === window.location.search
      ) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      if (pending) return;
      openLeaveDialog(() => {
        if (link.isConnected) {
          link.click();
        } else {
          window.location.assign(url.href);
        }
      });
    };

    const navigation = (window as Window & { navigation?: NavigationApi })
      .navigation;

    const traverse = (event: Event) => {
      if (bypassRef.current) {
        bypassRef.current = false;
        return;
      }
      const navigationEvent = event as NavigateEventLike;
      if (
        event.cancelable &&
        navigationEvent.navigationType === "traverse" &&
        navigationEvent.destination?.url !== window.location.href
      ) {
        event.preventDefault();
        if (pending) return;
        const destinationKey = navigationEvent.destination?.key;
        const destinationUrl = navigationEvent.destination?.url;
        openLeaveDialog(() => {
          if (destinationKey && typeof navigation?.traverseTo === "function") {
            navigation.traverseTo(destinationKey);
          } else if (destinationUrl) {
            window.location.assign(destinationUrl);
          }
        });
      }
    };

    window.addEventListener("beforeunload", leave);
    document.addEventListener("click", click, true);
    navigation?.addEventListener("navigate", traverse);
    return () => {
      window.removeEventListener("beforeunload", leave);
      document.removeEventListener("click", click, true);
      navigation?.removeEventListener("navigate", traverse);
      cleanupDialog();
    };
  }, [dirty, pending]);
}
