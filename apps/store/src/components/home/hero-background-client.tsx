"use client";

import { memo, useSyncExternalStore, type ImgHTMLAttributes } from "react";
import { rStudio, subStudio, type HeroBgId } from "@/lib/preview-runtime";

export interface HeroSlideEntry {
  imgProps: ImgHTMLAttributes<HTMLImageElement>;
  alt: string;
  objectPosition: string;
  overlayCss: string;
}

export type HeroSlideMap = Record<HeroBgId, HeroSlideEntry>;

const readHero = (): HeroBgId => rStudio("trahien_hero_bg_preset", "hero-gaiwan-ash");
const srvHero = (): HeroBgId => "hero-gaiwan-ash";

export const HeroBackgroundClient = memo(function HeroBackgroundClient({
  heroSlides
}: {
  heroSlides: HeroSlideMap;
}) {
  const heroId = useSyncExternalStore(subStudio, readHero, srvHero);
  const active = heroSlides[heroId] ?? heroSlides["hero-gaiwan-ash"];

  return (
    <>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        {...active.imgProps}
        alt={active.alt}
        style={{ objectPosition: active.objectPosition }}
        className="absolute inset-0 h-full w-full object-cover transition-opacity duration-300"
      />
      <div
        aria-hidden="true"
        style={{ background: active.overlayCss }}
        className="pointer-events-none absolute inset-0 transition-all duration-300"
      />
    </>
  );
});
