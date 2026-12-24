const DD_CORNERS = [
  "top-[2px] left-[2px]",
  "top-[2px] right-[2px] -scale-x-100",
  "bottom-[2px] left-[2px] -scale-y-100",
  "bottom-[2px] right-[2px] -scale-x-100 -scale-y-100"
] as const;

// One shared element: the page data sent to the browser then holds it once, not once per use.
const FRAME = (
  <span
    aria-hidden="true"
    className="pointer-events-none absolute inset-0 z-[5] overflow-hidden"
  >
    <span className="th-dd-border-outer pointer-events-none absolute inset-[3px]" />
    <span className="th-dd-border-inner pointer-events-none absolute inset-[6px]" />

    {DD_CORNERS.map((positionClass) => (
      <svg
        key={positionClass}
        viewBox="0 0 64 64"
        fill="none"
        focusable="false"
        className={`pointer-events-none absolute h-[24px] w-[24px] ${positionClass}`}
      >
        <use href="#th-corner-dragon" />
      </svg>
    ))}
  </span>
);

export function DropdownFrameOverlay() {
  return FRAME;
}
