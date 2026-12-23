import { getImageProps } from "next/image";
import Link from "next/link";

const HERO_OVERLAY =
  "linear-gradient(180deg, rgba(32,24,18,0.08) 0%, rgba(32,24,18,0) 24%, rgba(32,24,18,0.16) 56%, rgba(24,17,12,0.62) 100%)";

export interface HeroSectionProps {
  brandName: string;
}

export function HeroSection({ brandName }: HeroSectionProps) {
  const heroAlt = `${brandName} — Chén khải men tro trên bàn trà`;
  const { props: heroImgProps } = getImageProps({
    src: "/images/hero-gaiwan-ash.png",
    alt: heroAlt,
    width: 1440,
    height: 810,
    sizes: "100vw",
    priority: true
  });

  return (
    <section
      aria-label="Không gian thưởng trà và gốm thủ công"
      className="bg-[var(--s-paper)] transition-colors duration-300"
    >
      <h1 className="sr-only">
        {brandName} — Ấm tử sa &amp; trà cụ thủ công tuyển chọn
      </h1>

      <div className="store-hero-outer">
        <div
          data-testid="home-hero-frame"
          className="store-hero-frame bg-[#8F8E8A]"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            {...heroImgProps}
            alt={heroAlt}
            style={{ objectPosition: "50% 46%" }}
            className="absolute inset-0 h-full w-full object-cover"
          />
          <div
            aria-hidden="true"
            style={{ background: HERO_OVERLAY }}
            className="pointer-events-none absolute inset-0"
          />

          <div className="store-hero-caption-wrap relative z-10 mx-auto flex h-full w-full max-w-[1440px] items-end">
            <div className="max-w-[668px]">
              <p className="store-hero-title font-serif-store font-normal tracking-[-0.01em] text-[#FAF9F6]">
                {brandName} - Trà là tri kỷ
                <br />
                Kết bạn tâm giao
              </p>

              <div className="mt-5">
                <Link
                  href="/tim-kiem"
                  className="inline-flex items-center border-b border-[#FAF9F6]/85 pb-1.5 text-[14.5px] font-medium text-[#FAF9F6] transition-opacity hover:opacity-80 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#FAF9F6]"
                >
                  Xem tất cả
                </Link>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
