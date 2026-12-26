export function OosCrestOverlay({
  isSold,
  testId
}: {
  isSold: boolean;
  testId: string;
}) {
  return (
    <div data-testid={testId} className="th-stock-overlay" aria-hidden="true">
      <div className="th-oos-round-seal relative flex h-[92px] w-[92px] flex-col items-center justify-center rounded-full text-center">
        <svg
          viewBox="0 0 100 100"
          fill="none"
          focusable="false"
          className="th-seal-svg pointer-events-none absolute inset-0 h-full w-full"
        >
          {/* Lotus: double rings + 4 cardinal lotus petals + 4 diagonal pearl dots */}
          <g>
            <circle cx="50" cy="50" r="47" stroke="currentColor" strokeWidth="1.2" />
            <circle
              cx="50"
              cy="50"
              r="41"
              stroke="currentColor"
              strokeWidth="0.85"
              strokeOpacity="0.85"
            />
            <path d="M 50 3.4 Q 52.6 6 50 8.8 Q 47.4 6 50 3.4 Z" fill="currentColor" />
            <path
              d="M 44.8 6.8 Q 47.4 4.8 49.3 6.5 M 55.2 6.8 Q 52.6 4.8 50.7 6.5"
              stroke="currentColor"
              strokeWidth="0.85"
              strokeLinecap="round"
            />
            <path d="M 96.6 50 Q 94 52.6 91.2 50 Q 94 47.4 96.6 50 Z" fill="currentColor" />
            <path
              d="M 93.2 44.8 Q 95.2 47.4 93.5 49.3 M 93.2 55.2 Q 95.2 52.6 93.5 50.7"
              stroke="currentColor"
              strokeWidth="0.85"
              strokeLinecap="round"
            />
            <path d="M 50 96.6 Q 52.6 94 50 91.2 Q 47.4 94 50 96.6 Z" fill="currentColor" />
            <path
              d="M 44.8 93.2 Q 47.4 95.2 49.3 93.5 M 55.2 93.2 Q 52.6 95.2 50.7 93.5"
              stroke="currentColor"
              strokeWidth="0.85"
              strokeLinecap="round"
            />
            <path d="M 3.4 50 Q 6 52.6 8.8 50 Q 6 47.4 3.4 50 Z" fill="currentColor" />
            <path
              d="M 6.8 44.8 Q 4.8 47.4 6.5 49.3 M 6.8 55.2 Q 4.8 52.6 6.5 50.7"
              stroke="currentColor"
              strokeWidth="0.85"
              strokeLinecap="round"
            />
            <circle cx="81.11" cy="18.89" r="1.35" fill="currentColor" />
            <circle cx="81.11" cy="81.11" r="1.35" fill="currentColor" />
            <circle cx="18.89" cy="81.11" r="1.35" fill="currentColor" />
            <circle cx="18.89" cy="18.89" r="1.35" fill="currentColor" />
          </g>
        </svg>

        <span className="font-serif-store relative z-[1] text-[10.5px] font-bold uppercase leading-tight tracking-[0.14em]">
          {isSold ? "ĐÃ BÁN" : "HẾT HÀNG"}
        </span>
        <span className="relative z-[1] my-1 h-px w-10 bg-current opacity-55" />
        <span className="relative z-[1] text-[6.5px] font-semibold uppercase tracking-[0.16em] opacity-90">
          TRÀ TÂM GIAO
        </span>
      </div>
    </div>
  );
}
