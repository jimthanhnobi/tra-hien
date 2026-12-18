import Link from "next/link";
import { StoreImage } from "@/components/store-image";
import { Container, SectionHeading } from "@/components/ui";
import { ImperialFrameOverlay } from "@/components/ui/imperial-frame-overlay";
import { toNumber } from "@/lib/format";
import type { StoreTaxonomySummary } from "@/lib/server-api";

export interface MaterialsSectionProps {
  materials: ReadonlyArray<StoreTaxonomySummary>;
}

export function MaterialsSection({ materials }: MaterialsSectionProps) {
  const items = materials.slice(0, 4);
  if (items.length === 0) return null;

  return (
    <section aria-labelledby="home-materials-heading" className="bg-[var(--s-paper)] py-7 transition-colors duration-300 lg:py-8">
      <Container>
        <SectionHeading
          id="home-materials-heading"
          title="Chất liệu"
          actionHref="/chat-lieu"
          align="center"
        />

        <div className="mt-6 grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
          {items.map((material) => (
            <Link
              key={material.slug}
              href={`/chat-lieu/${material.slug}`}
              className="store-hover-card group flex flex-col rounded-none border border-[var(--s-line)] bg-white transition-colors duration-200 hover:border-[var(--s-line-strong)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tea-btn)]"
            >
              <div className="store-card-shine relative aspect-square w-full overflow-hidden bg-[#F4F2EC]">
                {material.image?.url ? (
                  <StoreImage
                    src={material.image.url}
                    alt={material.image.alt || material.name}
                    width={toNumber(material.image.width) || 480}
                    height={toNumber(material.image.height) || 480}
                    sizes="(max-width: 640px) 50vw, 25vw"
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <div
                    aria-hidden="true"
                    className="flex h-full w-full items-center justify-center bg-[#F4F2EC] text-lg font-bold text-[#3B1F11]/40"
                  >
                    {material.name.slice(0, 1).toUpperCase()}
                  </div>
                )}
                <ImperialFrameOverlay />
              </div>

              <div className="px-3 py-3.5 text-center">
                <h3 className="line-clamp-2 text-[14px] font-semibold text-[#232220] transition-colors group-hover:text-[var(--primary)]">
                  {material.name}
                </h3>
              </div>
            </Link>
          ))}
        </div>
      </Container>
    </section>
  );
}
