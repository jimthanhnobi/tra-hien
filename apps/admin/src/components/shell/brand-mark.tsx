export const BRAND_MARK_URL = "/icon.png";

/** Shop logo, served from the app icon so the sidebar, sign-in page and browser tab stay the same. */
export function BrandMark({ size = 32 }: { size?: number }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={BRAND_MARK_URL}
      alt=""
      aria-hidden="true"
      width={size}
      height={size}
      className="shrink-0"
    />
  );
}
