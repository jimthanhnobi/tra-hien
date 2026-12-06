"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore
} from "react";
import Link from "next/link";
import Script from "next/script";
import { usePathname } from "next/navigation";
import {
  isAnalyticsGranted,
  readConsentStateFromDocument,
  writeConsentStateToDocument,
  type ConsentDecision,
  type ConsentState
} from "@/lib/analytics/consent";
import { captureFirstTouchUtmInBrowser } from "@/lib/analytics/utm";
import {
  buildConsentModeV2Payload,
  buildGtagScriptUrl,
  sanitizeGa4MeasurementId,
  type Ga4EcommerceEventName,
  type Ga4EventPayloadMap
} from "@/lib/analytics/ga4";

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

const NOOP_CONTEXT: AnalyticsConsentContextValue = {
  hydrated: false,
  consentState: "unknown",
  analyticsGranted: false,
  ga4MeasurementId: null,
  openPreferences: () => {},
  closePreferences: () => {},
  setDecision: () => {},
  trackEvent: () => false
};

const AnalyticsConsentContext = createContext<AnalyticsConsentContextValue>(NOOP_CONTEXT);

// Lightweight external store for tp_consent cookie so React 19 stays hydration-safe without setState in useEffect.
const consentListeners = new Set<() => void>();

function subscribeConsentStore(listener: () => void): () => void {
  consentListeners.add(listener);
  return () => {
    consentListeners.delete(listener);
  };
}

function emitConsentStoreChange(): void {
  for (const listener of consentListeners) {
    listener();
  }
}

function getClientConsentSnapshot(): ConsentState {
  return readConsentStateFromDocument();
}

function getServerConsentSnapshot(): ConsentState {
  return "unknown";
}

function subscribeHydration(): () => void {
  return () => {};
}

function getClientHydratedSnapshot(): boolean {
  return true;
}

function getServerHydratedSnapshot(): boolean {
  return false;
}

function ensureGtagStub(): ((...args: unknown[]) => void) | null {
  if (typeof window === "undefined") return null;
  if (!Array.isArray(window.dataLayer)) {
    window.dataLayer = [];
  }
  if (typeof window.gtag !== "function") {
    // Official Google gtag stub pushes the `arguments` object into window.dataLayer.
    window.gtag = function gtag() {
      // eslint-disable-next-line prefer-rest-params
      window.dataLayer?.push(arguments);
    };
  }
  return window.gtag;
}

export function AnalyticsConsentProvider({
  ga4MeasurementId,
  children
}: {
  ga4MeasurementId: string | null;
  children: React.ReactNode;
}) {
  const safeMeasurementId = useMemo(
    () => sanitizeGa4MeasurementId(ga4MeasurementId),
    [ga4MeasurementId]
  );
  const gtagScriptUrl = useMemo(
    () => (safeMeasurementId ? buildGtagScriptUrl(safeMeasurementId) : null),
    [safeMeasurementId]
  );

  const hydrated = useSyncExternalStore(
    subscribeHydration,
    getClientHydratedSnapshot,
    getServerHydratedSnapshot
  );
  const consentState = useSyncExternalStore(
    subscribeConsentStore,
    getClientConsentSnapshot,
    getServerConsentSnapshot
  );
  const analyticsGranted = hydrated && isAnalyticsGranted(consentState);

  const [preferencesOpen, setPreferencesOpen] = useState(false);
  const pathname = usePathname();
  const configuredMeasurementIdRef = useRef<string | null>(null);
  const lastAppliedConsentRef = useRef<ConsentDecision | null>(null);
  const revokedInSessionRef = useRef(false);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  const restoreFocusToTrigger = useCallback(() => {
    const previous = previousFocusRef.current;
    previousFocusRef.current = null;
    if (previous && previous.isConnected && typeof previous.focus === "function") {
      previous.focus();
    }
  }, []);

  // Initialize Consent Mode v2 + GA4 config strictly AFTER consent is granted (idempotent via lastAppliedConsentRef).
  const ensureGa4Configured = useCallback((measurementId: string) => {
    if (typeof window === "undefined") return;
    window[`ga-disable-${measurementId}`] = false;
    const gtag = ensureGtagStub();
    if (!gtag) return;

    if (configuredMeasurementIdRef.current !== measurementId) {
      configuredMeasurementIdRef.current = measurementId;
      gtag("consent", "default", buildConsentModeV2Payload(false));
      gtag("consent", "update", buildConsentModeV2Payload(true));
      gtag("js", new Date());
      gtag("config", measurementId, {
        anonymize_ip: true,
        allow_google_signals: false,
        allow_ad_personalization_signals: false
      });
      lastAppliedConsentRef.current = "granted";
    } else if (lastAppliedConsentRef.current !== "granted") {
      gtag("consent", "update", buildConsentModeV2Payload(true));
      lastAppliedConsentRef.current = "granted";
    }
  }, []);

  // Capture first-touch `tp_utm` cookie independently of GA4 consent (BR-MKT-09 & BR-SEO-95).
  useEffect(() => {
    captureFirstTouchUtmInBrowser();
  }, [pathname]);

  useEffect(() => {
    if (!hydrated || !safeMeasurementId) return;
    if (analyticsGranted && !revokedInSessionRef.current) {
      ensureGa4Configured(safeMeasurementId);
    }
  }, [hydrated, analyticsGranted, safeMeasurementId, ensureGa4Configured]);

  useEffect(() => {
    if (!preferencesOpen) return;
    dialogRef.current?.focus();
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setPreferencesOpen(false);
        restoreFocusToTrigger();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [preferencesOpen, restoreFocusToTrigger]);

  const setDecision = useCallback(
    (decision: ConsentDecision) => {
      writeConsentStateToDocument(decision);
      const granted = decision === "granted";
      revokedInSessionRef.current = !granted;

      if (safeMeasurementId && typeof window !== "undefined") {
        if (granted) {
          ensureGa4Configured(safeMeasurementId);
        } else {
          // Immediately revoke Consent Mode v2 and activate GA4 runtime kill switch.
          window[`ga-disable-${safeMeasurementId}`] = true;
          if (typeof window.gtag === "function" && lastAppliedConsentRef.current !== "denied") {
            window.gtag("consent", "update", buildConsentModeV2Payload(false));
            lastAppliedConsentRef.current = "denied";
          }
        }
      }

      emitConsentStoreChange();
      setPreferencesOpen(false);
      restoreFocusToTrigger();
    },
    [safeMeasurementId, ensureGa4Configured, restoreFocusToTrigger]
  );

  const openPreferences = useCallback(() => {
    if (typeof document !== "undefined" && document.activeElement instanceof HTMLElement) {
      previousFocusRef.current = document.activeElement;
    }
    setPreferencesOpen(true);
  }, []);

  const closePreferences = useCallback(() => {
    setPreferencesOpen(false);
    restoreFocusToTrigger();
  }, [restoreFocusToTrigger]);

  const trackEvent = useCallback(
    <K extends Ga4EcommerceEventName>(name: K, params: Ga4EventPayloadMap[K]): boolean => {
      if (typeof window === "undefined") return false;
      if (!safeMeasurementId) return false;
      if (revokedInSessionRef.current || !isAnalyticsGranted(readConsentStateFromDocument())) {
        return false;
      }
      ensureGa4Configured(safeMeasurementId);
      if (typeof window.gtag !== "function") return false;
      window.gtag("event", name, params);
      return true;
    },
    [safeMeasurementId, ensureGa4Configured]
  );

  const contextValue = useMemo<AnalyticsConsentContextValue>(
    () => ({
      hydrated,
      consentState,
      analyticsGranted,
      ga4MeasurementId: safeMeasurementId,
      openPreferences,
      closePreferences,
      setDecision,
      trackEvent
    }),
    [
      hydrated,
      consentState,
      analyticsGranted,
      safeMeasurementId,
      openPreferences,
      closePreferences,
      setDecision,
      trackEvent
    ]
  );

  const showBanner = hydrated && consentState === "unknown" && !preferencesOpen;

  return (
    <AnalyticsConsentContext.Provider value={contextValue}>
      {children}

      {/* Hard-gate BR-SEO-87 & BR-SEO-94: strictly ZERO Google Script tags before explicit consent */}
      {analyticsGranted && gtagScriptUrl ? (
        <Script id="tp-ga4-gtag" src={gtagScriptUrl} strategy="afterInteractive" />
      ) : null}

      {showBanner ? (
        <aside
          role="region"
          aria-labelledby="tp-cookie-banner-title"
          data-testid="cookie-consent-banner"
          className="fixed bottom-4 left-4 right-4 z-40 rounded-2xl border border-[#DFD6C8] bg-white p-5 text-[#1C1917] shadow-xl sm:right-auto sm:max-w-lg"
        >
          <h2 id="tp-cookie-banner-title" className="text-base font-bold text-[#1C1917]">
            Tùy chọn cookie phân tích
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-[#57534E]">
            Trà Hiên chỉ tải Google Analytics 4 sau khi bạn đồng ý để đo lường trải nghiệm mua sắm
            (không thu thập tên, SĐT, email hay địa chỉ). Bạn có thể thay đổi hoặc rút lại bất cứ
            lúc nào tại mục{" "}
            <strong className="font-semibold text-[#1C1917]">Cài đặt cookie</strong> ở chân trang
            hoặc xem{" "}
            <Link
              href="/trang/chinh-sach-bao-mat"
              className="font-medium text-[#7C2D12] underline hover:text-[#62220D]"
            >
              Chính sách bảo mật
            </Link>
            .
          </p>
          <div className="mt-4 flex flex-col gap-2.5 sm:flex-row">
            <button
              type="button"
              onClick={() => setDecision("denied")}
              data-testid="cookie-banner-reject"
              className="flex-1 rounded-lg border-2 border-[#7C2D12] bg-white px-4 py-2.5 text-sm font-semibold text-[#7C2D12] transition-colors hover:bg-[#FAF7F2] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7C2D12]"
            >
              Từ chối
            </button>
            <button
              type="button"
              onClick={() => setDecision("granted")}
              data-testid="cookie-banner-accept"
              className="flex-1 rounded-lg border-2 border-[#7C2D12] bg-[#7C2D12] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#62220D] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7C2D12]"
            >
              Đồng ý
            </button>
          </div>
        </aside>
      ) : null}

      {preferencesOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#1C1917]/50 p-4"
          onClick={(event) => {
            if (event.target === event.currentTarget) {
              closePreferences();
            }
          }}
        >
          <div
            ref={dialogRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-labelledby="tp-cookie-dialog-title"
            data-testid="cookie-preferences-dialog"
            className="w-full max-w-lg rounded-2xl border border-[#DFD6C8] bg-white p-6 text-[#1C1917] shadow-2xl focus:outline-none"
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 id="tp-cookie-dialog-title" className="text-lg font-bold text-[#1C1917]">
                  Cài đặt cookie
                </h2>
                <p className="mt-1 text-xs font-medium text-[#57534E]" data-testid="cookie-current-status">
                  Trạng thái hiện tại:{" "}
                  <span className="font-semibold text-[#1C1917]">
                    {consentState === "granted"
                      ? "Đang đồng ý cookie phân tích"
                      : consentState === "denied"
                        ? "Đang từ chối cookie phân tích"
                        : "Chưa chọn"}
                  </span>
                </p>
              </div>
              <button
                type="button"
                onClick={closePreferences}
                data-testid="cookie-dialog-close"
                aria-label="Đóng cài đặt cookie"
                className="rounded-lg border border-[#DFD6C8] px-2.5 py-1 text-sm font-medium text-[#1C1917] hover:border-[#7C2D12] hover:text-[#7C2D12]"
              >
                Đóng
              </button>
            </div>

            <div className="mt-4 space-y-3 text-sm text-[#57534E]">
              <div className="rounded-xl border border-[#EFE7DB] bg-[#FAF7F2] p-3.5">
                <p className="font-semibold text-[#1C1917]">Cookie thiết yếu (luôn bật)</p>
                <p className="mt-1 text-xs leading-relaxed">
                  Dùng cho giỏ hàng, bảo vệ CSRF, phiên đăng nhập và ghi nhận nguồn truy cập lần
                  đầu không chứa thông tin cá nhân (<code className="font-mono">tp_utm</code>).
                </p>
              </div>
              <div className="rounded-xl border border-[#EFE7DB] bg-[#FAF7F2] p-3.5">
                <p className="font-semibold text-[#1C1917]">Cookie phân tích (Google Analytics 4)</p>
                <p className="mt-1 text-xs leading-relaxed">
                  Lưu lựa chọn trong cookie <code className="font-mono">tp_consent</code> (180 ngày,
                  không chứa PII). Chỉ khi bạn bấm <strong>Đồng ý</strong>, trình duyệt mới tải
                  GA4 với Consent Mode v2 (chỉ bật <code className="font-mono">analytics_storage</code>
                  , tắt toàn bộ tín hiệu quảng cáo).
                </p>
              </div>
              <p className="text-xs">
                Tìm hiểu thêm tại{" "}
                <Link
                  href="/trang/chinh-sach-bao-mat"
                  onClick={closePreferences}
                  className="font-medium text-[#7C2D12] underline hover:text-[#62220D]"
                >
                  Chính sách bảo mật thông tin
                </Link>
                .
              </p>
            </div>

            <div className="mt-5 flex flex-col gap-2.5 sm:flex-row">
              <button
                type="button"
                onClick={() => setDecision("denied")}
                data-testid="cookie-dialog-reject"
                className="flex-1 rounded-lg border-2 border-[#7C2D12] bg-white px-4 py-2.5 text-sm font-semibold text-[#7C2D12] transition-colors hover:bg-[#FAF7F2] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7C2D12]"
              >
                Từ chối
              </button>
              <button
                type="button"
                onClick={() => setDecision("granted")}
                data-testid="cookie-dialog-accept"
                className="flex-1 rounded-lg border-2 border-[#7C2D12] bg-[#7C2D12] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#62220D] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7C2D12]"
              >
                Đồng ý
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </AnalyticsConsentContext.Provider>
  );
}

export function useAnalyticsConsent(): AnalyticsConsentContextValue {
  return useContext(AnalyticsConsentContext);
}
