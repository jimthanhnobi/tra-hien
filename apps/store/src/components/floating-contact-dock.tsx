import type { PublicSettings } from "@/lib/server-api";

const NON_PAGE_FB_SEGMENTS = new Set([
  "profile.php",
  "groups",
  "share",
  "pages",
  "watch"
]);

const TOOLTIP_CLASS =
  "pointer-events-none absolute right-full top-1/2 z-20 mr-2.5 hidden -translate-y-1/2 whitespace-nowrap rounded-[2px] bg-[var(--primary)] px-2.5 py-1 text-xs font-medium text-white opacity-0 shadow-md transition-opacity peer-hover:opacity-100 peer-focus-visible:opacity-100 md:inline-flex";

const BUTTON_BASE_CLASS =
  "peer relative z-10 inline-flex h-11 w-11 items-center justify-center rounded-full shadow-[0_2px_6px_rgba(0,0,0,0.45)] transition-transform duration-200 hover:scale-105 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)] md:h-[50px] md:w-[50px]";

export function toSafeHttpsUrl(raw: string | null | undefined): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function toSafeTelHref(raw: string | null | undefined): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  const digits = trimmed.replace(/\D/g, "");
  if (digits.length < 8) return null;
  const normalized = trimmed.startsWith("+") ? `+${digits}` : digits;
  return `tel:${normalized}`;
}

export function deriveMessengerUrl(safeFacebookUrl: string): string {
  try {
    const parsed = new URL(safeFacebookUrl);
    const host = parsed.hostname.toLowerCase();
    if (host !== "facebook.com" && host !== "www.facebook.com" && host !== "fb.com") {
      return safeFacebookUrl;
    }
    const segments = parsed.pathname.split("/").filter(Boolean);
    if (segments.length !== 1) {
      return safeFacebookUrl;
    }
    const slug = segments[0];
    if (
      NON_PAGE_FB_SEGMENTS.has(slug.toLowerCase()) ||
      !/^[A-Za-z0-9._-]+$/.test(slug)
    ) {
      return safeFacebookUrl;
    }
    return `https://m.me/${slug}`;
  } catch {
    return safeFacebookUrl;
  }
}

export function FloatingContactDock({
  settings
}: {
  settings: PublicSettings | null;
}) {
  const site = settings?.site;
  const safeFacebookUrl = toSafeHttpsUrl(site?.facebookUrl);
  const messengerUrl = safeFacebookUrl ? deriveMessengerUrl(safeFacebookUrl) : null;
  const safeZaloUrl = toSafeHttpsUrl(site?.zaloUrl);
  const hotline = site?.hotline?.trim() || null;
  const safeTelHref = toSafeTelHref(hotline);

  if (!safeFacebookUrl && !safeZaloUrl && !safeTelHref) {
    return null;
  }

  return (
    <aside
      aria-label="Kênh liên hệ nhanh"
      className="fixed bottom-5 right-[21px] z-[55] md:bottom-7 md:right-[31px]"
    >
      <details open className="group/dock relative">
        <summary
          data-testid="floating-contact-toggle"
          aria-label="Bật hoặc thu gọn kênh liên hệ nhanh"
          className="peer relative z-10 inline-flex h-[34px] w-[34px] cursor-pointer list-none items-center justify-center rounded-full border-0 bg-[#3B1F11]/90 text-[#F7DDC5] shadow-[0_2px_6px_rgba(0,0,0,0.35)] transition-colors duration-200 hover:bg-[#3B1F11] hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)] md:h-9 md:w-9 [&::-webkit-details-marker]:hidden"
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="hidden h-[17px] w-[17px] group-open/dock:block"
            aria-hidden="true"
          >
            <path d="m6 9 6 6 6-6" />
          </svg>
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="block h-[17px] w-[17px] group-open/dock:hidden"
            aria-hidden="true"
          >
            <path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z" />
          </svg>
        </summary>

        <div
          id="floating-contact-channels"
          className="absolute bottom-full left-1/2 mb-4 flex -translate-x-1/2 flex-col items-center gap-4 md:mb-5 md:gap-5"
        >
          {messengerUrl ? (
            <div className="relative flex items-center justify-center">
              <span aria-hidden="true" className="store-vr-halo text-[#A334FA]" />
              <a
                href={messengerUrl}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Nhắn Messenger tư vấn"
                className={`${BUTTON_BASE_CLASS} bg-[linear-gradient(205deg,#FF6968_0%,#A334FA_50%,#0084FF_100%)] text-white`}
              >
                <svg
                  className="store-vr-wiggle h-[26px] w-[26px] md:h-[29px] md:w-[29px]"
                  viewBox="0 0 24 24"
                  fill="#FFFFFF"
                  aria-hidden="true"
                >
                  <path d="M12 2C6.36 2 2 6.13 2 11.7c0 2.91 1.19 5.44 3.14 7.17.16.14.26.35.27.57l.05 1.78c.02.57.61.94 1.13.71l1.98-.87c.17-.08.36-.09.54-.04.9.25 1.87.38 2.89.38 5.64 0 10-4.13 10-9.7C22 6.13 17.64 2 12 2Zm6.01 7.45-2.94 4.66a1.5 1.5 0 0 1-2.17.4l-2.34-1.75a.6.6 0 0 0-.72 0l-3.16 2.4c-.42.32-.97-.18-.69-.63l2.94-4.66a1.5 1.5 0 0 1 2.17-.4l2.34 1.75a.6.6 0 0 0 .72 0l3.16-2.4c.42-.32.97.18.69.63Z" />
                </svg>
              </a>
              <span aria-hidden="true" className={TOOLTIP_CLASS}>
                Messenger
              </span>
            </div>
          ) : null}

          {safeFacebookUrl ? (
            <div className="relative flex items-center justify-center">
              <span aria-hidden="true" className="store-vr-halo text-[#1877F2]" />
              <a
                href={safeFacebookUrl}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Fanpage Facebook"
                className={`${BUTTON_BASE_CLASS} bg-[linear-gradient(180deg,#1877F2_0%,#0E5CC6_100%)] text-white`}
              >
                <svg
                  className="store-vr-wiggle h-[24px] w-[24px] md:h-[26px] md:w-[26px]"
                  viewBox="0 0 24 24"
                  fill="#FFFFFF"
                  aria-hidden="true"
                >
                  <path d="M15.12 5.32H17V2.14A26.11 26.11 0 0 0 14.26 2c-2.72 0-4.58 1.66-4.58 4.7v2.62H6.61v3.56h3.07V22h3.68v-9.12h3.06l.46-3.56h-3.52V6.65c0-1.05.29-1.73 1.76-1.73Z" />
                </svg>
              </a>
              <span aria-hidden="true" className={TOOLTIP_CLASS}>
                Facebook
              </span>
            </div>
          ) : null}

          {safeZaloUrl ? (
            <div className="relative flex items-center justify-center">
              <span aria-hidden="true" className="store-vr-halo text-[#0068FF]" />
              <a
                href={safeZaloUrl}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Nhắn Zalo tư vấn"
                className={`${BUTTON_BASE_CLASS} bg-[#0068FF] text-white`}
              >
                <svg
                  className="store-vr-wiggle h-7 w-7 md:h-8 md:w-8"
                  viewBox="0 0 40 40"
                  aria-hidden="true"
                >
                  <path
                    d="M10 6h20a6 6 0 0 1 6 6v14a6 6 0 0 1-6 6H15.5L9 36.5c-.6.4-1.3-.1-1.1-.8l1.2-4.1A6 6 0 0 1 4 26V12a6 6 0 0 1 6-6Z"
                    fill="#FFFFFF"
                  />
                  <text
                    x="20"
                    y="23.2"
                    textAnchor="middle"
                    fill="#0068FF"
                    fontFamily="var(--font-sans), Arial, Helvetica, sans-serif"
                    fontSize="11.5"
                    fontWeight="800"
                    letterSpacing="-0.3"
                  >
                    Zalo
                  </text>
                </svg>
              </a>
              <span aria-hidden="true" className={TOOLTIP_CLASS}>
                Zalo tư vấn
              </span>
            </div>
          ) : null}

          {safeTelHref && hotline ? (
            <div className="relative flex items-center justify-center">
              <span aria-hidden="true" className="store-vr-halo text-[#E53935]" />
              <a
                href={safeTelHref}
                aria-label={`Gọi hotline ${hotline}`}
                className={`${BUTTON_BASE_CLASS} bg-[linear-gradient(180deg,#F44336_0%,#D32F2F_100%)] text-white`}
              >
                <svg
                  className="store-vr-wiggle h-[23px] w-[23px] md:h-[25px] md:w-[25px]"
                  viewBox="0 0 24 24"
                  fill="#FFFFFF"
                  aria-hidden="true"
                >
                  <path d="M20.01 15.38c-1.23 0-2.42-.2-3.53-.56a.977.977 0 0 0-1.01.24l-1.57 1.97c-2.83-1.35-5.48-3.9-6.89-6.83l1.95-1.66c.27-.28.35-.67.24-1.02-.37-1.11-.56-2.3-.56-3.53 0-.54-.45-.99-.99-.99H4.19C3.65 3 3 3.24 3 3.99 3 13.28 10.73 21 20.01 21c.71 0 .99-.63.99-1.18v-3.45c0-.54-.45-.99-.99-.99Z" />
                </svg>
              </a>
              <span aria-hidden="true" className={TOOLTIP_CLASS}>
                {hotline}
              </span>
            </div>
          ) : null}
        </div>
      </details>
    </aside>
  );
}
