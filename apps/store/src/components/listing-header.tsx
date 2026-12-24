import { RichHtml } from "@/components/rich-html";
import { StoreImage } from "@/components/store-image";
import { toNumber } from "@/lib/format";
import { stripHtmlToText } from "@/lib/seo/metadata";

interface ListingCover {
  url: string;
  alt: string | null;
  width: number | string | null;
  height: number | string | null;
}

/** Title block of a category or collection page; without a picture it is plain text over a rule. */
export function ListingHeader({
  name,
  summary,
  descriptionHtml,
  image
}: {
  name: string;
  summary?: string | null;
  descriptionHtml?: string | null;
  image?: ListingCover | null;
}) {
  const cover = image?.url ? image : null;
  const showDescription =
    descriptionHtml && stripHtmlToText(descriptionHtml).trim() !== (summary ?? "").trim();
  return (
    <div
      className={
        cover
          ? "grid grid-cols-[minmax(0,1fr)_104px] items-center gap-4 border border-[#EAEAEA] bg-white p-4 sm:grid-cols-[minmax(0,1fr)_220px] sm:gap-8 sm:p-0 sm:pl-8 lg:grid-cols-[minmax(0,1fr)_270px]"
          : "border-b border-[#EAEAEA] pb-5"
      }
    >
      <div className={cover ? "sm:py-6" : undefined}>
        <h1 className="text-2xl font-bold text-[#3B1F11] sm:text-3xl">{name}</h1>
        {summary ? (
          <p className="mt-2 max-w-3xl text-[15px] leading-relaxed text-[#474747]">{summary}</p>
        ) : null}
        {showDescription ? (
          <div className="mt-4 max-w-3xl">
            <RichHtml html={descriptionHtml} />
          </div>
        ) : null}
      </div>
      {cover ? (
        // Beside the text on phones too, so the products stay near the top of the screen.
        <StoreImage
          src={cover.url}
          alt={cover.alt || name}
          width={toNumber(cover.width) || 800}
          height={toNumber(cover.height) || 800}
          sizes="(max-width: 639px) 104px, (max-width: 1023px) 220px, 270px"
          priority
          className="aspect-square w-full object-cover"
        />
      ) : null}
    </div>
  );
}
