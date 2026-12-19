const SUNBURST_TICKS = Array.from({ length: 24 }, (_, i) => {
  const rad = ((i * 15 - 90) * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return {
    key: i,
    x1: (50 + 43 * cos).toFixed(2),
    y1: (50 + 43 * sin).toFixed(2),
    x2: (50 + 48 * cos).toFixed(2),
    y2: (50 + 48 * sin).toFixed(2),
    major: i % 2 === 0
  };
});

const BURGUNDY_HALO = Array.from({ length: 8 }, (_, i) => {
  const petalRad = ((i * 45 - 90) * Math.PI) / 180;
  const leftRad = ((i * 45 - 94.8) * Math.PI) / 180;
  const rightRad = ((i * 45 - 85.2) * Math.PI) / 180;
  const beadRad = ((i * 45 + 22.5 - 90) * Math.PI) / 180;

  const tipX = (50 + 46.6 * Math.cos(petalRad)).toFixed(2);
  const tipY = (50 + 46.6 * Math.sin(petalRad)).toFixed(2);
  const baseX = (50 + 40.4 * Math.cos(petalRad)).toFixed(2);
  const baseY = (50 + 40.4 * Math.sin(petalRad)).toFixed(2);
  const leftX = (50 + 43.5 * Math.cos(leftRad)).toFixed(2);
  const leftY = (50 + 43.5 * Math.sin(leftRad)).toFixed(2);
  const rightX = (50 + 43.5 * Math.cos(rightRad)).toFixed(2);
  const rightY = (50 + 43.5 * Math.sin(rightRad)).toFixed(2);

  return {
    key: i,
    petalPath: `M ${tipX} ${tipY} Q ${rightX} ${rightY} ${baseX} ${baseY} Q ${leftX} ${leftY} ${tipX} ${tipY} Z`,
    beadX: (50 + 43.5 * Math.cos(beadRad)).toFixed(2),
    beadY: (50 + 43.5 * Math.sin(beadRad)).toFixed(2)
  };
});

export function OosCrestOverlay({
  isSold,
  testId
}: {
  isSold: boolean;
  testId: string;
}) {
  return (
    <div data-testid={testId} className="th-stock-overlay" aria-hidden="true">
      <div className="th-oos-crest-emblem relative flex min-w-[136px] max-w-[82%] flex-col items-center justify-center bg-[#1A100A]/88 px-5 py-3.5 text-center backdrop-blur-md shadow-[0_10px_28px_rgba(12,7,4,0.45)]">
        <svg
          viewBox="0 0 180 96"
          preserveAspectRatio="none"
          fill="none"
          focusable="false"
          className="pointer-events-none absolute inset-0 h-full w-full"
        >
          {/* Outer stepped metallic-gold hairline frame */}
          <path
            d="M 10 2 H 170 L 178 10 V 86 L 170 94 H 10 L 2 86 V 10 Z"
            stroke="url(#th-gold-grad)"
            strokeWidth="1.25"
            vectorEffect="non-scaling-stroke"
          />
          {/* Inner fine gold inset frame */}
          <path
            d="M 14 6 H 166 L 174 14 V 82 L 166 90 H 14 L 6 82 V 14 Z"
            stroke="url(#th-gold-grad)"
            strokeWidth="0.9"
            strokeOpacity="0.8"
            vectorEffect="non-scaling-stroke"
          />
          {/* 4 corner key-fret / stepped L-brackets */}
          <path
            d="M 4 20 V 4 H 20 M 8 15 V 8 H 15"
            stroke="url(#th-gold-grad)"
            strokeWidth="1.15"
            strokeLinecap="square"
            strokeLinejoin="miter"
            vectorEffect="non-scaling-stroke"
          />
          <path
            d="M 160 4 H 176 V 20 M 165 8 H 172 V 15"
            stroke="url(#th-gold-grad)"
            strokeWidth="1.15"
            strokeLinecap="square"
            strokeLinejoin="miter"
            vectorEffect="non-scaling-stroke"
          />
          <path
            d="M 4 76 V 92 H 20 M 8 81 V 88 H 15"
            stroke="url(#th-gold-grad)"
            strokeWidth="1.15"
            strokeLinecap="square"
            strokeLinejoin="miter"
            vectorEffect="non-scaling-stroke"
          />
          <path
            d="M 160 92 H 176 V 76 M 165 88 H 172 V 81"
            stroke="url(#th-gold-grad)"
            strokeWidth="1.15"
            strokeLinecap="square"
            strokeLinejoin="miter"
            vectorEffect="non-scaling-stroke"
          />
          {/* 4 gold pearl corner dots */}
          <circle cx="11.5" cy="11.5" r="1.4" fill="url(#th-gold-grad)" />
          <circle cx="168.5" cy="11.5" r="1.4" fill="url(#th-gold-grad)" />
          <circle cx="11.5" cy="84.5" r="1.4" fill="url(#th-gold-grad)" />
          <circle cx="168.5" cy="84.5" r="1.4" fill="url(#th-gold-grad)" />
        </svg>

        <svg
          viewBox="0 0 96 20"
          fill="none"
          focusable="false"
          className="relative z-[1] h-3 w-14"
        >
          <use href="#th-crest-royal" />
        </svg>

        <span className="font-serif-store relative z-[1] mt-0.5 text-[12.5px] font-bold uppercase tracking-[0.2em] text-[#FCE9BE]">
          {isSold ? "ĐÃ BÁN" : "HẾT HÀNG"}
        </span>

        <span className="relative z-[1] mt-1 h-px w-12 bg-gradient-to-r from-transparent via-[#D8B46A]/80 to-transparent" />

        <span className="relative z-[1] mt-1 text-[8.5px] font-semibold uppercase tracking-[0.28em] text-[#D8B46A]/90">
          TRÀ TÂM GIAO
        </span>

        <svg
          viewBox="0 0 96 20"
          fill="none"
          focusable="false"
          className="relative z-[1] mt-0.5 h-3 w-14 -scale-y-100"
        >
          <use href="#th-crest-royal" />
        </svg>
      </div>

      <div className="th-oos-round-seal relative flex h-[92px] w-[92px] flex-col items-center justify-center rounded-full text-center">
        <svg
          viewBox="0 0 100 100"
          fill="none"
          focusable="false"
          className="th-seal-svg pointer-events-none absolute inset-0 h-full w-full"
        >
          {/* 1. Lotus: double rings + 4 cardinal lotus petals + 4 diagonal pearl dots */}
          <g className="th-seal-motif th-seal-motif-lotus">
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

          {/* 2. Cinnabar: bold carved stamp ring + dashed inner ring + 4 cardinal lozenges */}
          <g className="th-seal-motif th-seal-motif-cinnabar">
            <circle cx="50" cy="50" r="46" stroke="currentColor" strokeWidth="2.4" />
            <circle
              cx="50"
              cy="50"
              r="40"
              stroke="currentColor"
              strokeWidth="1.1"
              strokeDasharray="3.2 2.4"
            />
            <path d="M 50 4.6 L 52.4 7 L 50 9.4 L 47.6 7 Z" fill="currentColor" />
            <path d="M 95.4 50 L 93 52.4 L 90.6 50 L 93 47.6 Z" fill="currentColor" />
            <path d="M 50 95.4 L 52.4 93 L 50 90.6 L 47.6 93 Z" fill="currentColor" />
            <path d="M 4.6 50 L 7 52.4 L 9.4 50 L 7 47.6 Z" fill="currentColor" />
          </g>

          {/* 3. Meander: outer ring + segmented key-fret ring + fine inner ring + 4 corner notches */}
          <g className="th-seal-motif th-seal-motif-meander">
            <circle cx="50" cy="50" r="47.5" stroke="currentColor" strokeWidth="1.3" />
            <circle
              cx="50"
              cy="50"
              r="42.5"
              stroke="currentColor"
              strokeWidth="2.1"
              strokeDasharray="5.5 2.5 2 2.5"
            />
            <circle cx="50" cy="50" r="37.5" stroke="currentColor" strokeWidth="0.9" />
            <rect x="78.55" y="18.45" width="3" height="3" fill="currentColor" />
            <rect x="78.55" y="78.55" width="3" height="3" fill="currentColor" />
            <rect x="18.45" y="78.55" width="3" height="3" fill="currentColor" />
            <rect x="18.45" y="18.45" width="3" height="3" fill="currentColor" />
          </g>

          {/* 4. Bamboo: double fine rings + paired bamboo-leaf crown arcs + twin side pearl clusters */}
          <g className="th-seal-motif th-seal-motif-bamboo">
            <circle cx="50" cy="50" r="47" stroke="currentColor" strokeWidth="1.05" />
            <circle
              cx="50"
              cy="50"
              r="42"
              stroke="currentColor"
              strokeWidth="0.85"
              strokeOpacity="0.8"
            />
            <path
              d="M 35 12 Q 43 6.5 50 11.5 Q 57 6.5 65 12"
              stroke="currentColor"
              strokeWidth="1.15"
              strokeLinecap="round"
            />
            <path
              d="M 39 11.4 Q 44.5 9.2 50 11.5 Q 55.5 9.2 61 11.4"
              stroke="currentColor"
              strokeWidth="0.75"
              strokeOpacity="0.7"
              strokeLinecap="round"
            />
            <path
              d="M 35 88 Q 43 93.5 50 88.5 Q 57 93.5 65 88"
              stroke="currentColor"
              strokeWidth="1.15"
              strokeLinecap="round"
            />
            <path
              d="M 39 88.6 Q 44.5 90.8 50 88.5 Q 55.5 90.8 61 88.6"
              stroke="currentColor"
              strokeWidth="0.75"
              strokeOpacity="0.7"
              strokeLinecap="round"
            />
            <circle cx="5.5" cy="50" r="1.45" fill="currentColor" />
            <circle cx="6.2" cy="44.8" r="0.95" fill="currentColor" opacity="0.85" />
            <circle cx="6.2" cy="55.2" r="0.95" fill="currentColor" opacity="0.85" />
            <circle cx="94.5" cy="50" r="1.45" fill="currentColor" />
            <circle cx="93.8" cy="44.8" r="0.95" fill="currentColor" opacity="0.85" />
            <circle cx="93.8" cy="55.2" r="0.95" fill="currentColor" opacity="0.85" />
          </g>

          {/* 5. Sunburst: 24-tick radial guilloché ring + outer & inner rings */}
          <g className="th-seal-motif th-seal-motif-sunburst">
            <circle
              cx="50"
              cy="50"
              r="48"
              stroke="currentColor"
              strokeWidth="0.85"
              strokeOpacity="0.45"
            />
            <circle cx="50" cy="50" r="39.5" stroke="currentColor" strokeWidth="1.0" />
            {SUNBURST_TICKS.map((tick) => (
              <line
                key={tick.key}
                x1={tick.x1}
                y1={tick.y1}
                x2={tick.x2}
                y2={tick.y2}
                stroke="currentColor"
                strokeWidth={tick.major ? "1.15" : "0.75"}
                strokeOpacity={tick.major ? "0.95" : "0.7"}
                strokeLinecap="round"
              />
            ))}
          </g>

          {/* 6. Burgundy: ornate 8-petal floral lotus halo + 8 beads */}
          <g className="th-seal-motif th-seal-motif-burgundy">
            <circle cx="50" cy="50" r="47.5" stroke="currentColor" strokeWidth="1.1" />
            <circle
              cx="50"
              cy="50"
              r="38.5"
              stroke="currentColor"
              strokeWidth="0.9"
              strokeOpacity="0.85"
            />
            {BURGUNDY_HALO.map((item) => (
              <g key={item.key}>
                <path d={item.petalPath} fill="currentColor" />
                <circle cx={item.beadX} cy={item.beadY} r="1.15" fill="currentColor" />
              </g>
            ))}
          </g>
        </svg>

        <span className="th-seal-title font-serif-store relative z-[1] text-[10.5px] font-bold uppercase leading-tight tracking-[0.14em]">
          {isSold ? "ĐÃ BÁN" : "HẾT HÀNG"}
        </span>
        <span className="th-seal-rule relative z-[1] my-1 h-px w-10 bg-current opacity-55" />
        <span className="th-seal-brand relative z-[1] text-[6.5px] font-semibold uppercase tracking-[0.16em] opacity-90">
          TRÀ TÂM GIAO
        </span>
      </div>

      <span className="th-stock-overlay-label">
        {isSold ? "Đã bán" : "Tạm hết hàng"}
      </span>
    </div>
  );
}
