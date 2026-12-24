import { getImageProps } from "next/image";
import Link from "next/link";
import { toNumber } from "@/lib/format";
import { STOCK_TEA_HERO_PRESETS, TEAPOT_HERO_PRESETS } from "@/lib/hero-teapot-presets";
import type { HeroBgId } from "@/lib/preview-runtime";
import { HeroBackgroundClient, type HeroSlideMap } from "@/components/home/hero-background-client";
import type {
  PublicSettings,
  StoreCategoryNode,
  StoreProductCard,
  StoreReference,
  StoreTaxonomySummary
} from "@/lib/server-api";

const HERO_PRESETS: ReadonlyArray<{
  id: HeroBgId;
  label: string;
  src: string;
  objectPosition: string;
  overlayCss: string;
}> = [
  {
    id: "hero-minimal-ceramic",
    label: "1. Gốm Tối Giản",
    src: "/images/minimal-hero-ceramic.png",
    objectPosition: "50% 50%",
    overlayCss:
      "linear-gradient(180deg, rgba(30,29,27,0.08) 0%, rgba(30,29,27,0) 24%, rgba(30,29,27,0.08) 58%, rgba(30,29,27,0.52) 100%)"
  },
  {
    id: "hero-artisan-garden",
    label: "2. Nghệ Nhân Rót Trà",
    src: "/images/hero-artisan-garden.png",
    objectPosition: "52% 45%",
    overlayCss:
      "linear-gradient(180deg, rgba(24,20,16,0.12) 0%, rgba(24,20,16,0) 26%, rgba(24,20,16,0.16) 58%, rgba(20,16,12,0.62) 100%)"
  },
  {
    id: "hero-zisha-sunlight",
    label: "3. Ấm Chu Nê Nắng Mai",
    src: "/images/article-side-chune.png",
    objectPosition: "50% 48%",
    overlayCss:
      "linear-gradient(180deg, rgba(36,24,16,0.10) 0%, rgba(36,24,16,0) 24%, rgba(36,24,16,0.18) 58%, rgba(28,18,11,0.64) 100%)"
  },
  {
    id: "hero-celadon-walnut",
    label: "4. Ấm Men Ngọc Óc Chó",
    src: "/images/hero-celadon-walnut.png",
    objectPosition: "54% 48%",
    overlayCss:
      "linear-gradient(180deg, rgba(24,26,24,0.08) 0%, rgba(24,26,24,0) 24%, rgba(24,26,24,0.16) 56%, rgba(18,22,20,0.62) 100%)"
  },
  {
    id: "hero-gaiwan-ash",
    label: "5. Chén Khải Men Tro",
    src: "/images/hero-gaiwan-ash.png",
    objectPosition: "50% 46%",
    overlayCss:
      "linear-gradient(180deg, rgba(32,24,18,0.08) 0%, rgba(32,24,18,0) 24%, rgba(32,24,18,0.16) 56%, rgba(24,17,12,0.62) 100%)"
  },
  {
    id: "hero-gongfu-classic",
    label: "6. Bàn Trà Công Phu",
    src: "/images/article-featured-gongfu.jpg",
    objectPosition: "50% 45%",
    overlayCss:
      "linear-gradient(180deg, rgba(28,16,10,0.14) 0%, rgba(28,16,10,0.04) 26%, rgba(28,16,10,0.22) 56%, rgba(20,11,6,0.70) 100%)"
  },
  {
    id: "hero-dark-pavilion",
    label: "7. Trà Thất Đèn Trầm",
    src: "/images/hero-dark-pavilion.jpg",
    objectPosition: "55% 48%",
    overlayCss:
      "linear-gradient(180deg, rgba(16,12,10,0.16) 0%, rgba(16,12,10,0) 24%, rgba(16,12,10,0.12) 58%, rgba(12,9,7,0.56) 100%)"
  },
  {
    id: "hero-shan-mist",
    label: "8. Hiên Trà Rừng Trúc",
    src: "/images/hero-shan-mist.jpg",
    objectPosition: "54% 48%",
    overlayCss:
      "linear-gradient(180deg, rgba(16,28,22,0.14) 0%, rgba(16,28,22,0) 24%, rgba(16,28,22,0.14) 58%, rgba(12,22,17,0.60) 100%)"
  },
  ...TEAPOT_HERO_PRESETS,
  ...STOCK_TEA_HERO_PRESETS
];

export interface ResolvedHeroImage {
  url: string;
  alt: string;
  width: number;
  height: number;
}

export function resolveHeroImage(
  featuredProduct: StoreProductCard | null,
  materials: ReadonlyArray<StoreTaxonomySummary>,
  settings: PublicSettings | null,
  brandName: string
): ResolvedHeroImage | null {
  const defaultOgUrl = settings?.site?.defaultOgUrl?.trim();
  if (defaultOgUrl) {
    return {
      url: defaultOgUrl,
      alt: `${brandName} — Không gian thưởng trà và ấm tử sa`,
      width: 1200,
      height: 640
    };
  }

  if (featuredProduct?.cover?.url) {
    return {
      url: featuredProduct.cover.url,
      alt: featuredProduct.cover.alt || featuredProduct.name,
      width: toNumber(featuredProduct.cover.width) || 1200,
      height: toNumber(featuredProduct.cover.height) || 640
    };
  }

  const firstMaterialWithImage = materials.find((m) => Boolean(m.image?.url));
  if (firstMaterialWithImage?.image?.url) {
    return {
      url: firstMaterialWithImage.image.url,
      alt: firstMaterialWithImage.image.alt || firstMaterialWithImage.name,
      width: toNumber(firstMaterialWithImage.image.width) || 1200,
      height: toNumber(firstMaterialWithImage.image.height) || 640
    };
  }

  return null;
}

export interface HeroSectionProps {
  brandName: string;
  categories?: ReadonlyArray<StoreCategoryNode>;
  collections?: ReadonlyArray<StoreReference>;
  featuredProduct?: StoreProductCard | null;
  materials?: ReadonlyArray<StoreTaxonomySummary>;
  settings?: PublicSettings | null;
}

export function HeroSection({ brandName }: HeroSectionProps) {
  const heroSlides = Object.fromEntries(
    HERO_PRESETS.map((preset) => {
      const { props } = getImageProps({
        src: preset.src,
        alt: `${brandName} — ${preset.label}`,
        width: 1440,
        height: 810,
        sizes: "100vw",
        priority: true
      });
      return [
        preset.id,
        {
          imgProps: props,
          alt: `${brandName} — ${preset.label}`,
          objectPosition: preset.objectPosition,
          overlayCss: preset.overlayCss
        }
      ];
    })
  ) as HeroSlideMap;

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
          <HeroBackgroundClient heroSlides={heroSlides} />

          <div className="store-hero-caption-wrap relative z-10 mx-auto flex h-full w-full max-w-[1440px] items-end">
            <div className="max-w-[668px]">
              <p className="store-hero-title font-serif-store font-normal tracking-[-0.01em] text-[#FAF9F6]">
                {brandName} - Trà là tri kỷ
                <br />
                Kết bạn tâm giao
              </p>

              <div className="mt-5">
                <Link
                  href="/cua-hang"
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
