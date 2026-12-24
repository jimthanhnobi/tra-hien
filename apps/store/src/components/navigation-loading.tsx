"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { loadingKind, NAVIGATE_EVENT, type LoadingKind } from "@/lib/navigation-loading";

/** Pages that answer faster than this show no waiting state, so nothing flickers. */
const SHOW_AFTER_MS = 180;
/** If the page never arrives, give the old one back instead of waiting for ever. */
const GIVE_UP_MS = 15_000;

function CardsSkeleton() {
  return (
    <div className="grid grid-cols-2 gap-2.5 sm:gap-4 md:grid-cols-3 lg:grid-cols-4">
      {Array.from({ length: 8 }, (_, index) => (
        <div key={index} className="border border-[#EAEAEA] bg-white">
          <Skeleton className="aspect-square w-full" />
          <div className="space-y-2.5 px-3 py-4">
            <Skeleton className="mx-auto h-3.5 w-4/5" />
            <Skeleton className="mx-auto h-4 w-2/5" />
          </div>
        </div>
      ))}
    </div>
  );
}

function PageSkeleton({ kind }: { kind: Exclude<LoadingKind, "grid"> }) {
  if (kind === "product") {
    return (
      <div className="grid gap-8 lg:grid-cols-2">
        <Skeleton className="aspect-square w-full" />
        <div className="space-y-4">
          <Skeleton className="h-8 w-4/5" />
          <Skeleton className="h-7 w-2/5" />
          {[0, 1, 2, 3].map((row) => (
            <Skeleton key={row} className="h-4 w-full" />
          ))}
          <Skeleton className="h-12 w-full" />
        </div>
      </div>
    );
  }
  return (
    <>
      <Skeleton className="h-8 w-72 max-w-full" />
      <Skeleton className="mb-8 mt-3 h-4 w-[28rem] max-w-full" />
      {kind === "listing" ? (
        <div className="grid gap-6 lg:grid-cols-[265px_minmax(0,1fr)]">
          <Skeleton className="hidden h-[30rem] lg:block" />
          <CardsSkeleton />
        </div>
      ) : (
        <div className="space-y-4">
          <Skeleton className="h-56 w-full" />
          {[0, 1, 2, 3, 4].map((row) => (
            <Skeleton key={row} className={`h-4 ${row === 4 ? "w-3/5" : "w-full"}`} />
          ))}
        </div>
      )}
    </>
  );
}

/**
 * One waiting state for the whole shop: a thin bar on top and grey blocks in the shape of the page being opened.
 * It runs in the browser on purpose. A `loading.tsx` would send status 200 before the page is known,
 * so missing pages (404) and moved pages (301) would reach Google with the wrong status.
 */
export function NavigationLoading() {
  const pathname = usePathname();
  const query = useSearchParams().toString();
  const here = `${pathname}?${query}`;
  const [waiting, setWaiting] = useState<{ from: string; kind: LoadingKind; top: number } | null>(null);

  useEffect(() => {
    let showTimer = 0;
    let giveUpTimer = 0;

    function stop() {
      window.clearTimeout(showTimer);
      window.clearTimeout(giveUpTimer);
      setWaiting(null);
    }
    function start(href: string) {
      const kind = loadingKind(window.location.href, href);
      if (!kind) return;
      window.clearTimeout(showTimer);
      window.clearTimeout(giveUpTimer);
      showTimer = window.setTimeout(() => {
        const header = document.querySelector("header")?.getBoundingClientRect().bottom ?? 0;
        setWaiting({ from: here, kind, top: Math.max(0, header) });
      }, SHOW_AFTER_MS);
      giveUpTimer = window.setTimeout(stop, GIVE_UP_MS);
    }
    function onClick(event: MouseEvent) {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const target = event.target instanceof Element ? event.target : null;
      const link = target?.closest<HTMLAnchorElement>("a[href]");
      if (!link || (link.target && link.target !== "_self") || link.hasAttribute("download")) return;
      const button = target?.closest("button");
      if (button && link.contains(button)) return;
      start(link.href);
    }
    function onSubmit(event: SubmitEvent) {
      const form = event.target;
      if (event.defaultPrevented || !(form instanceof HTMLFormElement) || form.method !== "get") return;
      const fields = [...new FormData(form)].filter((pair): pair is [string, string] => typeof pair[1] === "string");
      start(`${form.action.split("?")[0]}?${new URLSearchParams(fields)}`);
    }
    function onNavigate(event: Event) {
      start((event as CustomEvent<string>).detail);
    }

    window.addEventListener("click", onClick);
    window.addEventListener("submit", onSubmit);
    window.addEventListener(NAVIGATE_EVENT, onNavigate);
    window.addEventListener("popstate", stop);
    window.addEventListener("pageshow", stop);
    return () => {
      window.removeEventListener("click", onClick);
      window.removeEventListener("submit", onSubmit);
      window.removeEventListener(NAVIGATE_EVENT, onNavigate);
      window.removeEventListener("popstate", stop);
      window.removeEventListener("pageshow", stop);
      stop();
    };
  }, [here]);

  // Pictures still on their way pulse in grey; each one is marked as soon as it is there.
  useEffect(() => {
    const mark = (image: EventTarget | null) => {
      if (image instanceof HTMLImageElement) image.dataset.loaded = "";
    };
    const onDone = (event: Event) => mark(event.target);
    document.addEventListener("load", onDone, true);
    document.addEventListener("error", onDone, true);
    for (const image of document.images) if (image.complete) mark(image);
    document.documentElement.dataset.imageWait = "on";
    return () => {
      document.removeEventListener("load", onDone, true);
      document.removeEventListener("error", onDone, true);
    };
  }, []);

  // `from` no longer matches once the new page is on screen, so the blocks leave in the same frame.
  if (!waiting || waiting.from !== here) return null;

  return (
    <>
      <div className="store-nav-bar" aria-hidden="true">
        <span />
      </div>
      <div
        role="status"
        aria-busy="true"
        data-nav-loading={waiting.kind}
        style={waiting.kind === "grid" ? undefined : { paddingTop: waiting.top }}
        className={waiting.kind === "grid" ? "sr-only" : "store-nav-cover"}
      >
        <span className="sr-only">Đang tải trang…</span>
        {waiting.kind === "grid" ? null : (
          <div className="mx-auto w-full max-w-[1170px] px-4 py-8 sm:px-6">
            <PageSkeleton kind={waiting.kind} />
          </div>
        )}
      </div>
    </>
  );
}
