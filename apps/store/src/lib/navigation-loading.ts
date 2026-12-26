export type LoadingKind = "listing" | "product" | "page" | "grid";

export const NAVIGATE_EVENT = "store:navigate";

const LISTING = /^\/(cua-hang|tim-kiem|danh-muc|bo-suu-tap|chat-lieu|nghe-nhan|chu-de)(\/|$)/;

/** Which placeholder fits the page being opened; null when the address leads to no new page. */
export function loadingKind(from: string, to: string): LoadingKind | null {
  const a = new URL(from);
  const b = new URL(to, from);
  if (a.origin !== b.origin || /\.[a-z0-9]+$/i.test(b.pathname)) return null;
  const listing = LISTING.test(b.pathname);
  if (a.pathname === b.pathname) {
    if (a.search === b.search) return null;
    return listing ? "grid" : "page";
  }
  if (listing) return "listing";
  return /^\/san-pham\/[^/]+$/.test(b.pathname) ? "product" : "page";
}

/** For pages opened by code (router.push): shows the same waiting state as a clicked link. */
export function announceNavigation(href: string): void {
  window.dispatchEvent(new CustomEvent(NAVIGATE_EVENT, { detail: href }));
}
