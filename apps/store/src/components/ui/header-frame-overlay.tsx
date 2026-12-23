const HDR_CORNERS = [
  { key: "tl", cls: "left-[4px] top-[3px]" },
  { key: "tr", cls: "right-[4px] top-[3px] -scale-x-100" },
  { key: "bl", cls: "bottom-[3px] left-[4px] -scale-y-100" },
  { key: "br", cls: "bottom-[3px] right-[4px] -scale-x-100 -scale-y-100" }
] as const;

export function HeaderFrameOverlay() {
  return (
    <span
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-[2] overflow-visible"
    >
      {/* Subtle gilded top hairline */}
      <span className="th-hdr-line-top pointer-events-none absolute inset-x-0 top-0" />

      {/* Gilded bottom double hairline */}
      <span className="th-hdr-line-bottom pointer-events-none absolute inset-x-0 bottom-0" />

      {/* Phoenix & lotus corner motifs */}
      <span className="th-hdr-corners pointer-events-none absolute inset-0">
        {HDR_CORNERS.map((corner) => (
          <svg
            key={corner.key}
            viewBox="0 0 64 64"
            fill="none"
            focusable="false"
            className={`pointer-events-none absolute h-[24px] w-[24px] ${corner.cls}`}
          >
            <use href="#th-corner-phoenix" />
          </svg>
        ))}
      </span>
    </span>
  );
}
