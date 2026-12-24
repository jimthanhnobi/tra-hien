"use client";

import { useEffect, useId, useRef, useState } from "react";
import { RichHtml } from "@/components/rich-html";

export interface CollapsibleRichContentProps {
  html: string | null | undefined;
  ariaLabel?: string;
  collapsedHeight?: number;
  className?: string;
  testId?: string;
}

export function CollapsibleRichContent({
  html,
  ariaLabel,
  collapsedHeight = 200,
  className = "",
  testId = "collapsible-rich-content"
}: CollapsibleRichContentProps) {
  const trimmed = html?.trim() ?? "";
  const id = useId();
  const sectionRef = useRef<HTMLElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [canCollapse, setCanCollapse] = useState(() => trimmed.length > 420);

  useEffect(() => {
    const el = contentRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const obs = new ResizeObserver(() => setCanCollapse(el.scrollHeight > collapsedHeight + 48));
    obs.observe(el);
    return () => obs.disconnect();
  }, [collapsedHeight, trimmed]);

  if (!trimmed) return null;
  const collapsed = canCollapse && !expanded;

  return (
    <section
      ref={sectionRef}
      aria-label={ariaLabel}
      data-testid={testId}
      className={`scroll-mt-36 rounded-none bg-white pb-6 sm:pb-7 ${className}`.trim()}
    >
      <div aria-hidden="true" data-testid="collapsible-divider" className="mx-auto mb-6 h-px w-[65%] bg-[#DDDDDD] sm:mb-7" />
      <div className="relative">
        <div id={id} ref={contentRef} style={collapsed ? { maxHeight: `${collapsedHeight}px` } : undefined} className={collapsed ? "overflow-hidden" : ""}>
          <RichHtml html={trimmed} imageCaptions />
        </div>
        {collapsed ? <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 h-28 bg-gradient-to-t from-white via-white/92 to-transparent" /> : null}
      </div>
      {canCollapse ? (
        <div className={collapsed ? "relative z-10 -mt-1 flex justify-center pt-1" : "mt-5 flex justify-center border-t border-[#F0ECE4] pt-4"}>
          <button
            type="button"
            onClick={() => {
              if (expanded && sectionRef.current && sectionRef.current.getBoundingClientRect().top < 144) {
                sectionRef.current.scrollIntoView({ behavior: "smooth", block: "start" });
              }
              setExpanded((v) => !v);
            }}
            aria-expanded={expanded}
            aria-controls={id}
            data-testid="collapsible-editorial-toggle"
            className="group inline-flex cursor-pointer items-center gap-1 bg-transparent px-2 py-1 text-[13.5px] font-bold tracking-wide text-[var(--primary)] transition-colors duration-200 hover:text-[#9E661F] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tea-btn)]"
          >
            <span className="border-b border-transparent pb-0.5 transition-colors duration-200 group-hover:border-[#9E661F]">
              {expanded ? "Thu gọn" : "Xem thêm"}
            </span>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round" className={`h-3.5 w-3.5 shrink-0 transition-transform duration-200 ${expanded ? "rotate-180" : ""}`} aria-hidden="true">
              <path d="m6 9 6 6 6-6" />
            </svg>
          </button>
        </div>
      ) : null}
    </section>
  );
}
