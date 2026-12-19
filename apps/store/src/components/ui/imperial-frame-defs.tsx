export function ImperialFrameDefs() {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      className="pointer-events-none fixed h-0 w-0 overflow-hidden"
    >
      <defs>
        <linearGradient id="th-gold-grad" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#FFF5BA" />
          <stop offset="22%" stopColor="#E9BF52" />
          <stop offset="48%" stopColor="#B67A1C" />
          <stop offset="74%" stopColor="#FCE186" />
          <stop offset="100%" stopColor="#9B6014" />
        </linearGradient>

        <linearGradient id="th-gold-horiz" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#B67A1C" />
          <stop offset="25%" stopColor="#FCE186" />
          <stop offset="50%" stopColor="#FFF6C4" />
          <stop offset="75%" stopColor="#E5B647" />
          <stop offset="100%" stopColor="#9E6316" />
        </linearGradient>

        {/* 1. Long Vân — Stylized Dragon-Cloud Corner Scroll */}
        <symbol id="th-corner-dragon" viewBox="0 0 64 64">
          <path
            d="M 58 2.5 H 2.5 V 58"
            stroke="url(#th-gold-grad)"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="miter"
          />
          <path
            d="M 54 6.5 H 14 C 9.5 6.5 6.5 9.5 6.5 14 V 54"
            stroke="url(#th-gold-grad)"
            strokeWidth="1.15"
            strokeOpacity="0.88"
            strokeLinecap="round"
          />
          {/* Top dragon-cloud filigree */}
          <path
            d="M 15.5 11.5 C 19.5 6 26.5 5.5 31.5 10.5 C 35.5 14.5 42 14 45.5 9.5 C 48 6.5 52.5 7 54.5 10 C 55.6 11.8 54 13.8 52 13.2 C 50.4 12.7 50.2 10.8 51.6 10.2"
            stroke="url(#th-gold-grad)"
            strokeWidth="1.55"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M 23.5 9.5 C 25.5 15 30.5 18 35.5 16.2 C 38.2 15.2 38.5 12.5 36.4 11.8 C 34.8 11.3 33.8 12.7 34.8 13.8"
            stroke="url(#th-gold-grad)"
            strokeWidth="1.25"
            strokeLinecap="round"
          />
          <path
            d="M 42 5.8 C 46.5 4.4 52 4.8 57 6.5"
            stroke="url(#th-gold-grad)"
            strokeWidth="1.1"
            strokeLinecap="round"
          />
          {/* Left mirrored dragon-cloud filigree */}
          <path
            d="M 11.5 15.5 C 6 19.5 5.5 26.5 10.5 31.5 C 14.5 35.5 14 42 9.5 45.5 C 6.5 48 7 52.5 10 54.5 C 11.8 55.6 13.8 54 13.2 52 C 12.7 50.4 10.8 50.2 10.2 51.6"
            stroke="url(#th-gold-grad)"
            strokeWidth="1.55"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M 9.5 23.5 C 15 25.5 18 30.5 16.2 35.5 C 15.2 38.2 12.5 38.5 11.8 36.4 C 11.3 34.8 12.7 33.8 13.8 34.8"
            stroke="url(#th-gold-grad)"
            strokeWidth="1.25"
            strokeLinecap="round"
          />
          <path
            d="M 5.8 42 C 4.4 46.5 4.8 52 6.5 57"
            stroke="url(#th-gold-grad)"
            strokeWidth="1.1"
            strokeLinecap="round"
          />
          {/* Corner ruyi collar & Châu Ngọc flame pearl */}
          <path
            d="M 9.5 18.5 C 12.2 18.5 18.5 12.2 18.5 9.5"
            stroke="url(#th-gold-grad)"
            strokeWidth="1.15"
            strokeLinecap="round"
          />
          <circle
            cx="14"
            cy="14"
            r="4.1"
            stroke="url(#th-gold-grad)"
            strokeWidth="1.15"
          />
          <circle cx="14" cy="14" r="2.1" fill="url(#th-gold-grad)" />
          <path
            d="M 17.2 17.2 C 19.5 17.6 21 19 21.6 21.6 C 19 21 17.6 19.5 17.2 17.2 Z"
            fill="url(#th-gold-grad)"
          />
          <circle cx="6.5" cy="6.5" r="1.35" fill="url(#th-gold-grad)" />
          <circle cx="27.5" cy="10.2" r="1.1" fill="url(#th-gold-grad)" />
          <circle cx="10.2" cy="27.5" r="1.1" fill="url(#th-gold-grad)" />
        </symbol>

        {/* 2. Phượng Vũ Liên Hoa — Phoenix Plume & Lotus Corner */}
        <symbol id="th-corner-phoenix" viewBox="0 0 64 64">
          <path
            d="M 58 2.5 H 2.5 V 58"
            stroke="url(#th-gold-grad)"
            strokeWidth="1.35"
            strokeLinecap="round"
            strokeLinejoin="miter"
          />
          {/* Lotus-petal corner medallion */}
          <path
            d="M 6.5 6.5 C 12.5 7 16.5 11 17 17 C 11 16.5 7 12.5 6.5 6.5 Z"
            stroke="url(#th-gold-grad)"
            strokeWidth="1.35"
            strokeLinejoin="round"
          />
          <path
            d="M 9 9 C 12.2 9.4 14 11.2 14.4 14.4 C 11.2 14 9.4 12.2 9 9 Z"
            fill="url(#th-gold-grad)"
          />
          <path
            d="M 10.5 7.5 C 14.5 5 19.5 6 22 9.5 C 18.2 11.2 14 10.6 10.5 7.5 Z"
            stroke="url(#th-gold-grad)"
            strokeWidth="1.2"
            strokeLinejoin="round"
          />
          <path
            d="M 7.5 10.5 C 5 14.5 6 19.5 9.5 22 C 11.2 18.2 10.6 14 7.5 10.5 Z"
            stroke="url(#th-gold-grad)"
            strokeWidth="1.2"
            strokeLinejoin="round"
          />
          {/* Top 3 sweeping Phoenix tail-feather plumes */}
          <path
            d="M 19 8.5 C 28 4.5 39 12 49 7.5 C 53 5.8 56.5 6.8 57.5 9 C 58.3 10.7 56.6 12.2 54.8 11.4"
            stroke="url(#th-gold-grad)"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
          <path
            d="M 18 12.5 C 25 11 32 17 40 14.5 C 43 13.5 45.2 14.6 45 16.6"
            stroke="url(#th-gold-grad)"
            strokeWidth="1.3"
            strokeLinecap="round"
          />
          <path
            d="M 16.5 16 C 21.5 16.2 26 20 31.5 18.8"
            stroke="url(#th-gold-grad)"
            strokeWidth="1.15"
            strokeLinecap="round"
          />
          <path
            d="M 45.5 11.5 C 47.4 10 49.5 10.2 50.8 11.5 C 49.5 12.8 47.4 13 45.5 11.5 Z"
            fill="url(#th-gold-grad)"
          />
          {/* Left 3 mirrored Phoenix tail-feather plumes */}
          <path
            d="M 8.5 19 C 4.5 28 12 39 7.5 49 C 5.8 53 6.8 56.5 9 57.5 C 10.7 58.3 12.2 56.6 11.4 54.8"
            stroke="url(#th-gold-grad)"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
          <path
            d="M 12.5 18 C 11 25 17 32 14.5 40 C 13.5 43 14.6 45.2 16.6 45"
            stroke="url(#th-gold-grad)"
            strokeWidth="1.3"
            strokeLinecap="round"
          />
          <path
            d="M 16 16.5 C 16.2 21.5 20 26 18.8 31.5"
            stroke="url(#th-gold-grad)"
            strokeWidth="1.15"
            strokeLinecap="round"
          />
          <path
            d="M 11.5 45.5 C 10 47.4 10.2 49.5 11.5 50.8 C 12.8 49.5 13 47.4 11.5 45.5 Z"
            fill="url(#th-gold-grad)"
          />
          {/* Shimmering gold-leaf dewdrop dots */}
          <circle cx="19.5" cy="19.5" r="1.35" fill="url(#th-gold-grad)" />
          <circle cx="27" cy="6.2" r="1.15" fill="url(#th-gold-grad)" />
          <circle cx="37.5" cy="11.2" r="1.25" fill="url(#th-gold-grad)" />
          <circle cx="59.5" cy="7" r="1.05" fill="url(#th-gold-grad)" />
          <circle cx="6.2" cy="27" r="1.15" fill="url(#th-gold-grad)" />
          <circle cx="11.2" cy="37.5" r="1.25" fill="url(#th-gold-grad)" />
          <circle cx="7" cy="59.5" r="1.05" fill="url(#th-gold-grad)" />
        </symbol>

        {/* 3. Hồi Văn Tử Sa — Authentic Yixing Key-Fret Corner */}
        <symbol id="th-corner-meander" viewBox="0 0 64 64">
          <path
            d="M 58 2.5 H 2.5 V 58"
            stroke="url(#th-gold-grad)"
            strokeWidth="1.5"
            strokeLinecap="square"
            strokeLinejoin="miter"
          />
          <path
            d="M 54 18.5 H 18.5 V 54"
            stroke="url(#th-gold-grad)"
            strokeWidth="1.2"
            strokeLinecap="square"
            strokeLinejoin="miter"
          />
          {/* Corner square bracket & central lozenge */}
          <path
            d="M 6.5 18.5 V 6.5 H 18.5"
            stroke="url(#th-gold-grad)"
            strokeWidth="1.45"
            strokeLinecap="square"
            strokeLinejoin="miter"
          />
          <path
            d="M 12.5 9 L 16 12.5 L 12.5 16 L 9 12.5 Z"
            fill="url(#th-gold-grad)"
          />
          {/* Top interlocking Hồi Văn key-fret */}
          <path
            d="M 22.5 14.5 V 6.5 H 34.5 V 14.5 H 26.5 V 10.5 H 30.5"
            stroke="url(#th-gold-grad)"
            strokeWidth="1.45"
            strokeLinecap="square"
            strokeLinejoin="miter"
          />
          <path
            d="M 38.5 14.5 V 6.5 H 48.5 V 14.5 H 42.5 V 10.5 H 45.5"
            stroke="url(#th-gold-grad)"
            strokeWidth="1.45"
            strokeLinecap="square"
            strokeLinejoin="miter"
          />
          {/* Left mirrored Hồi Văn key-fret */}
          <path
            d="M 14.5 22.5 H 6.5 V 34.5 H 14.5 V 26.5 H 10.5 V 30.5"
            stroke="url(#th-gold-grad)"
            strokeWidth="1.45"
            strokeLinecap="square"
            strokeLinejoin="miter"
          />
          <path
            d="M 14.5 38.5 H 6.5 V 48.5 H 14.5 V 42.5 H 10.5 V 45.5"
            stroke="url(#th-gold-grad)"
            strokeWidth="1.45"
            strokeLinecap="square"
            strokeLinejoin="miter"
          />
          {/* Inner miter lozenge diamond */}
          <path
            d="M 22.5 20.3 L 24.7 22.5 L 22.5 24.7 L 20.3 22.5 Z"
            fill="url(#th-gold-grad)"
          />
        </symbol>

        {/* 4. Khung Kép Sơn Mài — Minimalist Stepped Gold Corner */}
        <symbol id="th-corner-lacquer" viewBox="0 0 64 64">
          <path
            d="M 16 2.5 H 2.5 V 16"
            stroke="url(#th-gold-grad)"
            strokeWidth="1.15"
            strokeOpacity="0.82"
            strokeLinecap="square"
            strokeLinejoin="miter"
          />
          <path
            d="M 58 2.5 H 10.5 L 2.5 10.5 V 58"
            stroke="url(#th-gold-grad)"
            strokeWidth="1.55"
            strokeLinecap="square"
            strokeLinejoin="miter"
          />
          <path
            d="M 52 7.5 H 13 L 7.5 13 V 52"
            stroke="url(#th-gold-grad)"
            strokeWidth="1.25"
            strokeLinecap="square"
            strokeLinejoin="miter"
          />
          <path
            d="M 28 12.5 H 15 L 12.5 15 V 28"
            stroke="url(#th-gold-grad)"
            strokeWidth="1.05"
            strokeOpacity="0.8"
            strokeLinecap="square"
            strokeLinejoin="miter"
          />
          {/* 3 centered gold pearl dots */}
          <circle cx="8.4" cy="8.4" r="1.4" fill="url(#th-gold-grad)" />
          <circle cx="18" cy="5" r="1.1" fill="url(#th-gold-grad)" />
          <circle cx="5" cy="18" r="1.1" fill="url(#th-gold-grad)" />
        </symbol>

        {/* 5. Vân Khánh Như Ý — Centered Top/Bottom Imperial Cloud Crest */}
        <symbol id="th-crest-royal" viewBox="0 0 96 20">
          {/* Central diamond lotus jewel */}
          <path
            d="M 48 2.5 L 55.5 10 L 48 17.5 L 40.5 10 Z"
            stroke="url(#th-gold-horiz)"
            strokeWidth="1.4"
            strokeLinejoin="miter"
          />
          <path
            d="M 48 5.8 L 52.2 10 L 48 14.2 L 43.8 10 Z"
            fill="url(#th-gold-horiz)"
          />
          <path
            d="M 41.5 5.5 C 44.5 2 51.5 2 54.5 5.5"
            stroke="url(#th-gold-horiz)"
            strokeWidth="1.15"
            strokeLinecap="round"
          />
          {/* Twin symmetrical Vân Khánh S-curls */}
          <path
            d="M 40.5 10 C 36 4.5 29.5 4.2 25.5 9.5 C 22 14.2 15.5 14.8 11.5 10.5 C 9.2 8 6.5 8.5 5.8 10.8 C 5.2 12.6 7.2 13.8 8.8 12.8"
            stroke="url(#th-gold-horiz)"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
          <path
            d="M 55.5 10 C 60 4.5 66.5 4.2 70.5 9.5 C 74 14.2 80.5 14.8 84.5 10.5 C 86.8 8 89.5 8.5 90.2 10.8 C 90.8 12.6 88.8 13.8 87.2 12.8"
            stroke="url(#th-gold-horiz)"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
          {/* Lower ruyi cloud tendrils */}
          <path
            d="M 39.5 13 C 35.5 17 29.5 17.2 26 13.8 C 23.8 11.8 20.5 12 19 14.2"
            stroke="url(#th-gold-horiz)"
            strokeWidth="1.2"
            strokeLinecap="round"
          />
          <path
            d="M 56.5 13 C 60.5 17 66.5 17.2 70 13.8 C 72.2 11.8 75.5 12 77 14.2"
            stroke="url(#th-gold-horiz)"
            strokeWidth="1.2"
            strokeLinecap="round"
          />
          {/* Upper hairline cloud accents */}
          <path
            d="M 34 6.2 C 29 3 22 3.5 17 6.8"
            stroke="url(#th-gold-horiz)"
            strokeWidth="1.05"
            strokeLinecap="round"
          />
          <path
            d="M 62 6.2 C 67 3 74 3.5 79 6.8"
            stroke="url(#th-gold-horiz)"
            strokeWidth="1.05"
            strokeLinecap="round"
          />
          {/* Shimmering crest pearl accents */}
          <circle cx="30.5" cy="9.5" r="1.2" fill="url(#th-gold-horiz)" />
          <circle cx="65.5" cy="9.5" r="1.2" fill="url(#th-gold-horiz)" />
          <circle cx="3.2" cy="10" r="1.15" fill="url(#th-gold-horiz)" />
          <circle cx="92.8" cy="10" r="1.15" fill="url(#th-gold-horiz)" />
        </symbol>

        {/* 6. Triện Hồi Văn Liên Hoàn — Repeating Key-Fret Border Pattern for Header */}
        <pattern
          id="th-pattern-meander"
          width="24"
          height="8"
          patternUnits="userSpaceOnUse"
        >
          <path
            d="M 0 7.2 H 24 M 0 0.8 H 24"
            stroke="#C7922E"
            strokeOpacity="0.6"
            strokeWidth="0.7"
          />
          <path
            d="M 2 6.2 V 2 H 10 V 6.2 H 5 V 3.8 H 7.5 M 14 6.2 V 2 H 22 V 6.2 H 17 V 3.8 H 19.5"
            stroke="#E9BF52"
            strokeOpacity="0.9"
            strokeWidth="0.95"
            strokeLinecap="square"
            strokeLinejoin="miter"
            fill="none"
          />
        </pattern>

        {/* 7. Triện Hồi Văn Dọc — Vertical Key-Fret Pattern for 4-Edge Header Wrap */}
        <pattern
          id="th-pattern-meander-v"
          width="8"
          height="24"
          patternUnits="userSpaceOnUse"
        >
          <path
            d="M 0.8 0 V 24 M 7.2 0 V 24"
            stroke="#C7922E"
            strokeOpacity="0.6"
            strokeWidth="0.7"
          />
          <path
            d="M 6.2 2 H 2 V 10 H 6.2 V 5 H 3.8 V 7.5 M 6.2 14 H 2 V 22 H 6.2 V 17 H 3.8 V 19.5"
            stroke="#E9BF52"
            strokeOpacity="0.9"
            strokeWidth="0.95"
            strokeLinecap="square"
            strokeLinejoin="miter"
            fill="none"
          />
        </pattern>
      </defs>
    </svg>
  );
}
