import localFont from "next/font/local";

// BR-SEO-87: two self-hosted SIL OFL families, Merriweather (body) and Noto Serif (headings).
// Each family is split into a latin and a vietnamese file. next/font has no unicode-range per `src`
// entry, so every file is its own call and tokens.css joins the pair in --font-ui-sans / --font-ui-serif.
// No preload: on throttled mobile every preload set delayed first paint of the product page, because
// the files compete with the main photo.
const merriweatherLatin = localFont({
  src: "./fonts/merriweather-latin.woff2",
  weight: "400 700",
  style: "normal",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  variable: "--font-merriweather-latin",
  declarations: [
    {
      prop: "unicode-range",
      value:
        "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD"
    }
  ]
});

const merriweatherVietnamese = localFont({
  src: "./fonts/merriweather-vietnamese.woff2",
  weight: "400 700",
  style: "normal",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  variable: "--font-merriweather-vietnamese",
  declarations: [
    {
      prop: "unicode-range",
      value:
        "U+0102-0103, U+0110-0111, U+0128-0129, U+0168-0169, U+01A0-01A1, U+01AF-01B0, U+0300-0301, U+0303-0304, U+0308-0309, U+0323, U+0329, U+1EA0-1EF9, U+20AB"
    }
  ]
});

const notoSerifLatin = localFont({
  src: "./fonts/noto-serif-latin.woff2",
  weight: "600 700",
  style: "normal",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  variable: "--font-noto-serif-latin",
  declarations: [
    {
      prop: "unicode-range",
      value:
        "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD"
    }
  ]
});

const notoSerifVietnamese = localFont({
  src: "./fonts/noto-serif-vietnamese.woff2",
  weight: "600 700",
  style: "normal",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  variable: "--font-noto-serif-vietnamese",
  declarations: [
    {
      prop: "unicode-range",
      value:
        "U+0102-0103, U+0110-0111, U+0128-0129, U+0168-0169, U+01A0-01A1, U+01AF-01B0, U+0300-0301, U+0303-0304, U+0308-0309, U+0323, U+0329, U+1EA0-1EF9, U+20AB"
    }
  ]
});

export const fontVariables = [
  merriweatherLatin.variable,
  merriweatherVietnamese.variable,
  notoSerifLatin.variable,
  notoSerifVietnamese.variable
].join(" ");
