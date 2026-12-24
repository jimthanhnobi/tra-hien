"use client";

import {
  Suspense,
  createContext,
  lazy,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore
} from "react";
import { usePathname } from "next/navigation";
import {
  isAnalyticsGranted,
  readConsentStateFromDocument,
  writeConsentStateToDocument,
  type ConsentDecision,
  type ConsentState
} from "@/lib/analytics/consent";
import { captureFirstTouchUtmInBrowser } from "@/lib/analytics/utm";
import type { Ga4EcommerceEventName, Ga4EventPayloadMap } from "@/lib/analytics/ga4";

const CookiePreferencesDialog = lazy(() => import("@/components/cookie-preferences-dialog"));

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
    [key: `ga-disable-${string}`]: boolean | undefined;
  }
}

type AnalyticsConsentContextValue = {
  hydrated: boolean;
  consentState: ConsentState;
  analyticsGranted: boolean;
  ga4MeasurementId: string | null;
  openPreferences: () => void;
  closePreferences: () => void;
  setDecision: (decision: ConsentDecision) => void;
  trackEvent: <K extends Ga4EcommerceEventName>(name: K, params: Ga4EventPayloadMap[K]) => boolean;
};

const GA4_RE = /^G-[A-Z0-9]{4,20}$/;
const consentPayload = (g: boolean) => ({
  analytics_storage: g ? "granted" : "denied",
  ad_storage: "denied",
  ad_user_data: "denied",
  ad_personalization: "denied"
});

const noop = () => {};
const Ctx = createContext<AnalyticsConsentContextValue>({
  hydrated: false,
  consentState: "unknown",
  analyticsGranted: false,
  ga4MeasurementId: null,
  openPreferences: noop,
  closePreferences: noop,
  setDecision: noop,
  trackEvent: () => false
});

const listeners = new Set<() => void>();
const subConsent = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
const subNoop = () => noop;
const srvUnknown = (): ConsentState => "unknown";
const cliTrue = () => true;
const srvFalse = () => false;

function ensureGtag() {
  window.dataLayer ??= [];
  return (window.gtag ??= function gtag() {
    // eslint-disable-next-line prefer-rest-params
    window.dataLayer?.push(arguments);
  });
}

export function AnalyticsConsentProvider({
  ga4MeasurementId,
  attributionRequiresCookieConsent = false,
  bannerBody,
  children
}: {
  ga4MeasurementId: string | null;
  attributionRequiresCookieConsent?: boolean;
  /** Heading and text of the banner; rendered on the server so that fixed text is not shipped as script. */
  bannerBody: React.ReactNode;
  children: React.ReactNode;
}) {
  const mid = typeof ga4MeasurementId === "string" && GA4_RE.test(ga4MeasurementId.trim()) ? ga4MeasurementId.trim() : null;
  const hydrated = useSyncExternalStore(subNoop, cliTrue, srvFalse);
  const consentState = useSyncExternalStore(subConsent, readConsentStateFromDocument, srvUnknown);
  const analyticsGranted = hydrated && isAnalyticsGranted(consentState);

  const [prefsOpen, setPrefsOpen] = useState(false);
  const pathname = usePathname();
  const cfgIdRef = useRef<string | null>(null);
  const lastRef = useRef<ConsentDecision | null>(null);
  const revokedRef = useRef(false);
  const prevFocusRef = useRef<HTMLElement | null>(null);

  const restoreFocus = useCallback(() => {
    const p = prevFocusRef.current;
    prevFocusRef.current = null;
    if (p?.isConnected) p.focus();
  }, []);

  const ensureGa4 = useCallback((id: string) => {
    window[`ga-disable-${id}`] = false;
    const gtag = ensureGtag();
    const first = cfgIdRef.current !== id;
    if (first) gtag("consent", "default", consentPayload(false));
    if (first || lastRef.current !== "granted") gtag("consent", "update", consentPayload(true));
    if (first) {
      gtag("js", new Date());
      gtag("config", id, { anonymize_ip: true, allow_google_signals: false, allow_ad_personalization_signals: false });
    }
    cfgIdRef.current = id;
    lastRef.current = "granted";
  }, []);

  useEffect(() => {
    if (!attributionRequiresCookieConsent || analyticsGranted) captureFirstTouchUtmInBrowser();
  }, [pathname, attributionRequiresCookieConsent, analyticsGranted]);

  useEffect(() => {
    if (!hydrated || !mid || !analyticsGranted || revokedRef.current) return;
    ensureGa4(mid);
    if (!document.getElementById("tp-ga4-gtag")) {
      const s = document.createElement("script");
      s.id = "tp-ga4-gtag";
      s.async = true;
      s.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(mid)}`;
      document.head.appendChild(s);
    }
  }, [hydrated, analyticsGranted, mid, ensureGa4]);

  const setDecision = useCallback((decision: ConsentDecision) => {
    writeConsentStateToDocument(decision);
    const granted = decision === "granted";
    revokedRef.current = !granted;
    if (mid) {
      if (granted) {
        ensureGa4(mid);
      } else {
        window[`ga-disable-${mid}`] = true;
        if (typeof window.gtag === "function" && lastRef.current !== "denied") {
          window.gtag("consent", "update", consentPayload(false));
          lastRef.current = "denied";
        }
      }
    }
    listeners.forEach((fn) => fn());
    setPrefsOpen(false);
    restoreFocus();
  }, [mid, ensureGa4, restoreFocus]);

  const openPreferences = useCallback(() => {
    if (document.activeElement instanceof HTMLElement) {
      prevFocusRef.current = document.activeElement;
    }
    setPrefsOpen(true);
  }, []);

  const closePreferences = useCallback(() => { setPrefsOpen(false); restoreFocus(); }, [restoreFocus]);

  const trackEvent = useCallback(<K extends Ga4EcommerceEventName>(name: K, params: Ga4EventPayloadMap[K]): boolean => {
    if (!mid || revokedRef.current || !isAnalyticsGranted(readConsentStateFromDocument())) return false;
    ensureGa4(mid);
    ensureGtag()("event", name, params);
    return true;
  }, [mid, ensureGa4]);

  const value = useMemo<AnalyticsConsentContextValue>(
    () => ({ hydrated, consentState, analyticsGranted, ga4MeasurementId: mid, openPreferences, closePreferences, setDecision, trackEvent }),
    [hydrated, consentState, analyticsGranted, mid, openPreferences, closePreferences, setDecision, trackEvent]
  );

  return (
    <Ctx.Provider value={value}>
      {children}
      {hydrated && consentState === "unknown" && !prefsOpen ? (
        <aside role="region" aria-labelledby="tp-cookie-banner-title" data-testid="cookie-consent-banner" className="th-cookie-banner">
          {bannerBody}
          <div className="mt-4 flex flex-col gap-2.5 sm:flex-row">
            <button type="button" onClick={() => setDecision("denied")} data-testid="cookie-banner-reject" className="th-cookie-btn th-cookie-btn-reject">Từ chối</button>
            <button type="button" onClick={() => setDecision("granted")} data-testid="cookie-banner-accept" className="th-cookie-btn th-cookie-btn-accept">Đồng ý</button>
          </div>
        </aside>
      ) : null}
      {prefsOpen ? (
        <Suspense fallback={null}>
          <CookiePreferencesDialog consentState={consentState} onClose={closePreferences} onSelectDecision={setDecision} />
        </Suspense>
      ) : null}
    </Ctx.Provider>
  );
}

export const useAnalyticsConsent = () => useContext(Ctx);
