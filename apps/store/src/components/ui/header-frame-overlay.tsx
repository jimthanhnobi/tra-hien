const HDR_CORNERS = [
  { key: "tl", cls: "th-hdr-c-tl left-[4px] top-[3px]" },
  { key: "tr", cls: "th-hdr-c-tr right-[4px] top-[3px] -scale-x-100" },
  { key: "bl", cls: "th-hdr-c-bl bottom-[3px] left-[4px] -scale-y-100" },
  { key: "br", cls: "th-hdr-c-br bottom-[3px] right-[4px] -scale-x-100 -scale-y-100" }
] as const;

export function HeaderFrameOverlay() {
  return (
    <span
      aria-hidden="true"
      className="th-hdr-ornament pointer-events-none absolute inset-0 z-[2] overflow-visible"
    >
      {/* Subtle gilded top hairline */}
      <span className="th-hdr-line-top pointer-events-none absolute inset-x-0 top-0" />

      {/* Gilded bottom double hairline */}
      <span className="th-hdr-line-bottom pointer-events-none absolute inset-x-0 bottom-0" />

      {/* 4-edge stepped double box frame (lacquer-box / full-wrap) */}
      <span className="th-hdr-box-outer pointer-events-none absolute inset-[2px]" />
      <span className="th-hdr-box-inner pointer-events-none absolute inset-[5px]" />

      {/* 4 individually toggleable corner motifs (dragon / phoenix / meander / lacquer) */}
      <span className="th-hdr-corners pointer-events-none absolute inset-0 hidden sm:block">
        {HDR_CORNERS.map((corner) => (
          <svg
            key={corner.key}
            viewBox="0 0 64 64"
            fill="none"
            focusable="false"
            className={`th-hdr-corner-svg pointer-events-none absolute h-[24px] w-[24px] ${corner.cls}`}
          >
            <use className="th-hdr-motif th-hdr-motif-dragon" href="#th-corner-dragon" />
            <use className="th-hdr-motif th-hdr-motif-phoenix" href="#th-corner-phoenix" />
            <use className="th-hdr-motif th-hdr-motif-meander" href="#th-corner-meander" />
            <use className="th-hdr-motif th-hdr-motif-lacquer" href="#th-corner-lacquer" />
          </svg>
        ))}
      </span>

      {/* Repeating Yixing key-fret meander frieze on all 4 edges */}
      <svg
        aria-hidden="true"
        focusable="false"
        className="th-hdr-frieze-bottom pointer-events-none absolute inset-x-0 bottom-0 h-[7px] w-full"
        preserveAspectRatio="none"
      >
        <rect width="100%" height="7" fill="url(#th-pattern-meander)" />
      </svg>

      <svg
        aria-hidden="true"
        focusable="false"
        className="th-hdr-frieze-top pointer-events-none absolute inset-x-0 top-0 h-[7px] w-full"
        preserveAspectRatio="none"
      >
        <rect width="100%" height="7" fill="url(#th-pattern-meander)" />
      </svg>

      <svg
        aria-hidden="true"
        focusable="false"
        className="th-hdr-frieze-left pointer-events-none absolute inset-y-0 left-0 h-full w-[7px]"
        preserveAspectRatio="none"
      >
        <rect width="7" height="100%" fill="url(#th-pattern-meander-v)" />
      </svg>

      <svg
        aria-hidden="true"
        focusable="false"
        className="th-hdr-frieze-right pointer-events-none absolute inset-y-0 right-0 h-full w-[7px]"
        preserveAspectRatio="none"
      >
        <rect width="7" height="100%" fill="url(#th-pattern-meander-v)" />
      </svg>

      {/* Centered Vân Khánh Như Ý royal finial crowning bottom edge */}
      <svg
        viewBox="0 0 96 20"
        fill="none"
        focusable="false"
        className="th-hdr-crest pointer-events-none absolute bottom-[-8px] left-1/2 h-[16px] w-[82px] -translate-x-1/2 drop-shadow-[0_1px_2px_rgba(20,10,4,0.55)]"
      >
        <use href="#th-crest-royal" />
      </svg>

      {/* Cinnabar red artisan stamp seals (bamboo-seal) */}
      <span className="th-hdr-seal-left pointer-events-none absolute left-[8px] top-1/2 hidden h-[16px] w-[6px] -translate-y-1/2 border border-[#F5B332]/70 bg-[#A6261E] sm:block" />
      <span className="th-hdr-seal-right pointer-events-none absolute right-[8px] top-1/2 hidden h-[16px] w-[6px] -translate-y-1/2 border border-[#F5B332]/70 bg-[#A6261E] sm:block" />
    </span>
  );
}
