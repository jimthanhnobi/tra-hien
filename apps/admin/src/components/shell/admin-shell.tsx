"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import * as Dialog from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import type { Auth } from "../../lib/api";
import { CommandSearch } from "../ui/command-search";
import { resolveBreadcrumbs } from "./nav-config";
import { Sidebar } from "./sidebar";
import { Topbar } from "./topbar";

const ScanDialog = dynamic(() => import("./scan-dialog").then(module => module.ScanDialog), { ssr: false });

const COMPACT_MEDIA_QUERY = "(max-width: 1023px)";

function subscribeCompactViewport(onChange: () => void) {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return () => {};
  }
  const mql = window.matchMedia(COMPACT_MEDIA_QUERY);
  mql.addEventListener("change", onChange);
  return () => mql.removeEventListener("change", onChange);
}

function getCompactViewportSnapshot(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia(COMPACT_MEDIA_QUERY).matches;
}

export interface AdminShellProps {
  auth: Auth;
  path: string;
  navigating?: boolean;
  children: ReactNode;
}

export function AdminShell({ auth, path, navigating = false, children }: AdminShellProps) {
  const rawPathname = usePathname();
  const pathname = rawPathname || path;

  // Auto-collapse sidebar below 1024px (tablet), strictly in React memory (never localStorage).
  const isCompactViewport = useSyncExternalStore(
    subscribeCompactViewport,
    getCompactViewportSnapshot,
    () => false
  );
  const [manualToggle, setManualToggle] = useState<{
    viewportCompact: boolean;
    collapsed: boolean;
  } | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const [scanOpen, setScanOpen] = useState(false);
  const mobileDrawerTriggerRef = useRef<HTMLButtonElement>(null);

  const collapsed =
    manualToggle && manualToggle.viewportCompact === isCompactViewport
      ? manualToggle.collapsed
      : isCompactViewport;

  const breadcrumbs = useMemo(
    () => resolveBreadcrumbs(pathname, path),
    [pathname, path]
  );

  // Global Ctrl/Cmd + K shortcut for quick search
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setCommandOpen((prev) => !prev);
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  return (
    <div className="flex min-h-dvh w-full bg-[var(--canvas)] text-[var(--fg)]">
      <a
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-3 focus:z-[60] focus:rounded-[var(--radius-md)] focus:bg-[var(--bg)] focus:px-4 focus:py-2.5 focus:text-sm focus:font-semibold focus:text-[var(--primary)] focus:shadow-[var(--shadow-popover)] focus:outline-none focus:ring-2 focus:ring-[var(--primary)]"
        href="#main-content"
      >
        Đi đến nội dung chính
      </a>

      {/* Desktop & Tablet Sidebar (>= 768px) */}
      <aside className="sticky top-0 z-30 hidden h-dvh shrink-0 md:flex">
        <Sidebar
          auth={auth}
          pathname={pathname}
          collapsed={collapsed}
          onOpenCommandSearch={() => setCommandOpen(true)}
        />
      </aside>

      {/* Mobile Navigation Drawer (< 768px) */}
      <Dialog.Root open={drawerOpen} onOpenChange={setDrawerOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="ui-overlay fixed inset-0 z-40 bg-[#15271e]/45 md:hidden" />
          <Dialog.Content
            onCloseAutoFocus={(event) => {
              if (mobileDrawerTriggerRef.current) {
                event.preventDefault();
                mobileDrawerTriggerRef.current.focus();
              }
            }}
            className="ui-drawer fixed inset-y-0 left-0 z-50 flex w-[min(272px,calc(100vw-40px))] flex-col bg-[var(--sidebar)] shadow-[var(--shadow-dialog)] focus:outline-none md:hidden"
          >
            <Dialog.Title className="sr-only">Điều hướng quản trị Trà Tâm Giao</Dialog.Title>
            <Dialog.Description className="sr-only">
              Điều hướng các khu vực quản trị được cấp quyền.
            </Dialog.Description>
            <Sidebar
              auth={auth}
              pathname={pathname}
              collapsed={false}
              inDrawer
              onNavigate={() => setDrawerOpen(false)}
              onOpenCommandSearch={() => {
                setDrawerOpen(false);
                setCommandOpen(true);
              }}
            />
            <Dialog.Close
              aria-label="Đóng điều hướng"
              className="absolute right-2.5 top-3 inline-flex h-8 w-8 items-center justify-center rounded-[var(--radius-md)] text-[var(--muted)] hover:bg-[var(--accent)] hover:text-[var(--fg)]"
            >
              <X size={18} aria-hidden="true" />
            </Dialog.Close>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      {/* Workspace Column */}
      <div className="flex min-h-dvh min-w-0 flex-1 flex-col">
        <Topbar
          breadcrumbs={breadcrumbs}
          collapsed={collapsed}
          permissions={auth.user.permissions}
          navigating={navigating}
          onToggleCollapse={() =>
            setManualToggle({
              viewportCompact: isCompactViewport,
              collapsed: !collapsed
            })
          }
          onOpenMobileDrawer={() => setDrawerOpen(true)}
          mobileDrawerTriggerRef={mobileDrawerTriggerRef}
          onOpenCommandSearch={() => setCommandOpen(true)}
          onOpenScan={() => setScanOpen(true)}
        />

        <main
          id="main-content"
          tabIndex={-1}
          className="mx-auto w-full max-w-[var(--page-max-width)] min-w-0 flex-1 px-4 py-5 md:px-6 md:py-6"
        >
          {children}
        </main>

        <footer className="mx-auto w-full max-w-[var(--page-max-width)] px-4 pb-4 text-xs text-[var(--muted)] md:px-6">
          Trà Tâm Giao Admin · Không gian quản trị nội bộ · Chăm chút từ những điều tỉ mỉ.
        </footer>
      </div>

      {/* Global Quick Search Modal (⌘K) */}
      <CommandSearch
        open={commandOpen}
        onOpenChange={setCommandOpen}
        permissions={auth.user.permissions}
      />

      {scanOpen && <ScanDialog permissions={auth.user.permissions} onClose={() => setScanOpen(false)} />}
    </div>
  );
}
