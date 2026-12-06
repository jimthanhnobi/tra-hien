import localFont from "next/font/local";

// BR-SEO-87 / GAP-P316-02: Self-hosted SIL OFL fonts (Be Vietnam Pro + Lora),
// combined vietnamese + latin subsets, display: swap, zero external build-time or runtime network calls.
export const fontSans = localFont({
  src: [
    { path: "./fonts/be-vietnam-pro-400.woff2", weight: "400", style: "normal" },
    { path: "./fonts/be-vietnam-pro-600.woff2", weight: "600", style: "normal" },
    { path: "./fonts/be-vietnam-pro-700.woff2", weight: "700", style: "normal" }
  ],
  variable: "--font-sans",
  display: "swap",
  preload: true,
  fallback: [
    "ui-sans-serif",
    "system-ui",
    "-apple-system",
    "BlinkMacSystemFont",
    "Segoe UI",
    "Roboto",
    "sans-serif"
  ]
});

export const fontSerif = localFont({
  src: [
    { path: "./fonts/lora-600.woff2", weight: "600", style: "normal" },
    { path: "./fonts/lora-700.woff2", weight: "700", style: "normal" }
  ],
  variable: "--font-serif",
  display: "swap",
  preload: true,
  fallback: ["Georgia", "Cambria", "Times New Roman", "Times", "serif"]
});
