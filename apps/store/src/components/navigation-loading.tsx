"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { loadingKind, NAVIGATE_EVENT, type LoadingKind } from "@/lib/navigation-loading";

/** Pages that answer faster than this show no waiting state, so nothing flickers. */
const SHOW_AFTER_MS = 180;
/** If the page never arrives, give the old one back instead of waiting for ever. */
const GIVE_UP_MS = 15_000;

/**
 * One waiting state for the whole shop: a thin bar on top and grey blocks in the shape of the page being opened.
 * It runs in the browser on purpose. A `loading.tsx` would send status 200 before the page is known,
 * so missing pages (404) and moved pages (301) would reach Google with the wrong status.
 * The blocks are drawn on the server (navigation-skeletons.tsx), so they are not shipped as script on every page.
 */
export function NavigationLoading({ skeletons }: { skeletons: Record<Exclude<LoadingKind, "grid">, ReactNode> }) {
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
    document.body.dataset.imageWait = "on";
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
            {skeletons[waiting.kind]}
          </div>
        )}
      </div>
    </>
  );
}
