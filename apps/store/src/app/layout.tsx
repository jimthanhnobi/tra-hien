import type { Metadata } from "next";
import { API_BASE_PATH } from "@teapremium/api-client";
import "./globals.css";
import { fontSans, fontSerif } from "@/app/fonts";
import { getPublicSettings, getStoreNavigation } from "@/lib/server-api";
import { resolveGa4MeasurementId } from "@/lib/analytics/ga4";
import { resolveSiteUrl } from "@/lib/seo/config";
import { AnalyticsConsentProvider } from "@/components/analytics-consent-provider";
import { StoreCartProvider } from "@/components/store-cart-context";
import { SiteHeader } from "@/components/site-header";
import { SiteFooter } from "@/components/site-footer";
import { WebVitalsReporter } from "@/components/web-vitals-reporter";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  metadataBase: new URL(resolveSiteUrl()),
  title: {
    default: "Trà Hiên — Trà cụ thủ công tuyển chọn",
    template: "%s | Trà Hiên"
  },
  description:
    "Trà Hiên chuyên ấm tử sa, trà cụ thủ công tuyển chọn theo chất liệu và nghệ nhân chế tác.",
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "48x48", type: "image/x-icon" },
      { url: "/icon-96.png", sizes: "96x96", type: "image/png" },
      { url: "/icon-192.png", sizes: "192x192", type: "image/png" }
    ],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }]
  }
};

export default async function RootLayout({
  children
}: Readonly<{ children: React.ReactNode }>) {
  const [navigation, settings] = await Promise.all([
    getStoreNavigation(),
    getPublicSettings()
  ]);
  const ga4MeasurementId = resolveGa4MeasurementId(settings);
  const attributionRequiresCookieConsent =
    settings?.marketing?.attributionRequiresCookieConsent === true;

  return (
    <html lang="vi" className={`${fontSans.variable} ${fontSerif.variable}`}>
      <body data-api-base-path={API_BASE_PATH} className="flex min-h-screen flex-col">
        <WebVitalsReporter />
        <AnalyticsConsentProvider
          ga4MeasurementId={ga4MeasurementId}
          attributionRequiresCookieConsent={attributionRequiresCookieConsent}
        >
          <StoreCartProvider>
            <SiteHeader navigation={navigation} settings={settings} />
            <main id="main-content" className="mx-auto w-full max-w-7xl flex-1 px-4 py-8 sm:px-6">
              {children}
            </main>
            <SiteFooter navigation={navigation} settings={settings} />
          </StoreCartProvider>
        </AnalyticsConsentProvider>
      </body>
    </html>
  );
}
