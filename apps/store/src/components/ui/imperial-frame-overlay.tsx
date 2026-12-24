const CORNER_POSITIONS = [
  "top-[5px] left-[5px]",
  "top-[5px] right-[5px] -scale-x-100",
  "bottom-[5px] left-[5px] -scale-y-100",
  "bottom-[5px] right-[5px] -scale-x-100 -scale-y-100"
] as const;

// One shared element: the page data sent to the browser then holds it once, not once per use.
const FRAME = (
  <span
    aria-hidden="true"
    className="store-imperial-frame pointer-events-none absolute inset-0 z-[5]"
  >
    <span className="store-imperial-border-outer pointer-events-none absolute inset-[7px]" />
    <span className="store-imperial-border-inner pointer-events-none absolute inset-[11px]" />

    {CORNER_POSITIONS.map((positionClass) => (
      <svg
        key={positionClass}
        viewBox="0 0 64 64"
        fill="none"
        focusable="false"
        className={`pointer-events-none absolute h-12 w-12 sm:h-14 sm:w-14 ${positionClass}`}
      >
        <use href="#th-corner-phoenix" />
      </svg>
    ))}

    <svg
      viewBox="0 0 96 20"
      fill="none"
      focusable="false"
      className="store-imperial-crest pointer-events-none absolute left-1/2 top-[3px] h-4 w-20 -translate-x-1/2 sm:h-5 sm:w-24"
    >
      <use href="#th-crest-royal" />
    </svg>

    <svg
      viewBox="0 0 96 20"
      fill="none"
      focusable="false"
      className="store-imperial-crest pointer-events-none absolute bottom-[3px] left-1/2 h-4 w-20 -translate-x-1/2 -scale-y-100 sm:h-5 sm:w-24"
    >
      <use href="#th-crest-royal" />
    </svg>
  </span>
);

export function ImperialFrameOverlay() {
  return FRAME;
}
