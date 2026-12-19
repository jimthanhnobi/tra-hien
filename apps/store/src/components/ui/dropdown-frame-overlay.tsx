const DD_CORNERS = [
  "top-[2px] left-[2px]",
  "top-[2px] right-[2px] -scale-x-100",
  "bottom-[2px] left-[2px] -scale-y-100",
  "bottom-[2px] right-[2px] -scale-x-100 -scale-y-100"
] as const;

export function DropdownFrameOverlay() {
  return (
    <span
      aria-hidden="true"
      className="th-dd-ornament pointer-events-none absolute inset-0 z-[5] overflow-hidden"
    >
      <span className="th-dd-border-outer pointer-events-none absolute inset-[3px]" />
      <span className="th-dd-border-inner pointer-events-none absolute inset-[6px]" />

      {DD_CORNERS.map((positionClass) => (
        <svg
          key={positionClass}
          viewBox="0 0 64 64"
          fill="none"
          focusable="false"
          className={`th-dd-corner pointer-events-none absolute h-[24px] w-[24px] ${positionClass}`}
        >
          <use className="th-dd-motif th-dd-motif-dragon" href="#th-corner-dragon" />
          <use className="th-dd-motif th-dd-motif-phoenix" href="#th-corner-phoenix" />
          <use className="th-dd-motif th-dd-motif-meander" href="#th-corner-meander" />
          <use className="th-dd-motif th-dd-motif-lacquer" href="#th-corner-lacquer" />
        </svg>
      ))}

      <svg
        viewBox="0 0 96 20"
        fill="none"
        focusable="false"
        className="th-dd-crest pointer-events-none absolute left-1/2 top-[1px] h-[13px] w-[66px] -translate-x-1/2"
      >
        <use href="#th-crest-royal" />
      </svg>

      <svg
        viewBox="0 0 96 20"
        fill="none"
        focusable="false"
        className="th-dd-crest pointer-events-none absolute bottom-[1px] left-1/2 h-[13px] w-[66px] -translate-x-1/2 -scale-y-100"
      >
        <use href="#th-crest-royal" />
      </svg>
    </span>
  );
}
