"use client";

import { useCallback, useEffect, useState } from "react";
import type { ProductTab } from "../../lib/product-forms";

const SECTION_IDS = [
  "section-info",
  "section-attributes",
  "section-media",
  "section-variants",
  "section-seo"
] as const;

type SectionId = (typeof SECTION_IDS)[number];

const TAB_TO_SECTION: Record<ProductTab, SectionId> = {
  information: "section-info",
  attributes: "section-attributes",
  images: "section-media",
  variants: "section-variants",
  seo: "section-seo"
};

/** Section bar of the product detail and create pages: which section is in view, and jumping to one. */
export function useProductSections(ready: boolean) {
  const [activeSection, setActiveSection] = useState<SectionId>("section-info");

  useEffect(() => {
    if (!ready || typeof IntersectionObserver === "undefined") return;
    const elements = SECTION_IDS.map((sectionId) => document.getElementById(sectionId)).filter(
      (el): el is HTMLElement => el !== null
    );
    if (elements.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        const top = visible[0]?.target.id as SectionId | undefined;
        if (top && SECTION_IDS.includes(top)) setActiveSection(top);
      },
      { rootMargin: "-112px 0px -60% 0px", threshold: 0 }
    );
    for (const el of elements) observer.observe(el);
    return () => observer.disconnect();
  }, [ready]);

  const scrollToSection = useCallback((sectionId: string, targetElementId?: string) => {
    if (SECTION_IDS.includes(sectionId as SectionId)) setActiveSection(sectionId as SectionId);
    const target =
      (targetElementId ? document.getElementById(targetElementId) : null) ??
      document.getElementById(sectionId);
    if (!target) return;
    target.scrollIntoView({ behavior: "smooth", block: "center" });
    if (!target.matches(":disabled")) {
      window.setTimeout(() => target.focus({ preventScroll: true }), 220);
    }
  }, []);

  // The page loads after the address changed, so the browser itself cannot jump to `#section-seo`.
  useEffect(() => {
    const wanted = window.location.hash.slice(1);
    if (!ready || !SECTION_IDS.includes(wanted as SectionId)) return;
    const frame = requestAnimationFrame(() => scrollToSection(wanted));
    return () => cancelAnimationFrame(frame);
  }, [ready, scrollToSection]);

  const inspectTab = useCallback(
    (tab: ProductTab, target?: string) => scrollToSection(TAB_TO_SECTION[tab], target),
    [scrollToSection]
  );

  return { activeSection, scrollToSection, inspectTab };
}
