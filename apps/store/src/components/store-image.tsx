import { getImageProps } from "next/image";

/**
 * BR-SEO-84 & BR-SEO-86:
 * Server-rendered Next Image wrapper using official `getImageProps` from `next/image`.
 * Emits `/_next/image` AVIF/WebP `src` + responsive `srcSet` + `sizes` + explicit `width`/`height`
 * + `fetchPriority="high"` (when `priority`) or `loading="lazy"` with zero client-side JS overhead.
 */
export function StoreImage({
  src,
  alt,
  width,
  height,
  sizes,
  priority = false,
  loading,
  className
}: {
  src: string;
  alt: string;
  width: number;
  height: number;
  sizes: string;
  priority?: boolean;
  loading?: "eager" | "lazy";
  className?: string;
}) {
  const { props } = getImageProps({
    src,
    alt,
    width,
    height,
    sizes,
    priority,
    ...(loading ? { loading } : {}),
    className
  });

  // eslint-disable-next-line @next/next/no-img-element
  return <img {...props} alt={alt} />;
}
