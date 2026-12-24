import { Suspense } from "react";
import type { Metadata } from "next";
import { API_BASE_PATH } from "@teapremium/api-client";
import "./globals.css";
import { fontVariables } from "./fonts";
import {
  getPublicSettings,
  getStoreArtisans,
  getStoreMaterials,
  getStoreNavigation
} from "@/lib/server-api";
import { resolveGa4MeasurementId } from "@/lib/analytics/ga4";
import { resolveSiteUrl } from "@/lib/seo/config";
import { AnalyticsConsentProvider } from "@/components/analytics-consent-provider";
import { CookieBannerBody } from "@/components/cookie-banner-body";
import { StoreCartProvider } from "@/components/store-cart-context";
import { SiteHeader } from "@/components/site-header";
import { SiteFooter } from "@/components/site-footer";
import { FloatingContactDock } from "@/components/floating-contact-dock";
import { NavigationLoading } from "@/components/navigation-loading";
import { NAVIGATION_SKELETONS } from "@/components/navigation-skeletons";
import { ImperialFrameDefs } from "@/components/ui/imperial-frame-defs";
import { WebVitalsReporter } from "@/components/web-vitals-reporter";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  metadataBase: new URL(resolveSiteUrl()),
  title: {
    default: "Trà Tâm Giao — Trà cụ thủ công tuyển chọn",
    template: "%s | Trà Tâm Giao"
  },
  description:
    "Trà Tâm Giao chuyên ấm tử sa, trà cụ thủ công tuyển chọn theo chất liệu và nghệ nhân chế tác.",
  icons: {
    icon: [
      { url: "/favicon.ico?v=2", sizes: "48x48", type: "image/x-icon" },
      { url: "/icon-96.png?v=2", sizes: "96x96", type: "image/png" },
      { url: "/icon-192.png?v=2", sizes: "192x192", type: "image/png" }
    ],
    apple: [{ url: "/apple-touch-icon.png?v=2", sizes: "180x180", type: "image/png" }]
  }
};

export default async function RootLayout({
  children
}: Readonly<{ children: React.ReactNode }>) {
  const [navigation, settings, materialsRes, artisansRes] = await Promise.all([
    getStoreNavigation(),
    getPublicSettings(),
    getStoreMaterials(),
    getStoreArtisans()
  ]);
  const navMaterials = (materialsRes.data ?? []).map((item) => ({
    slug: item.slug,
    name: item.name
  }));
  const navArtisans = (artisansRes.data ?? []).map((item) => ({
    slug: item.slug,
    name: item.name
  }));
  const ga4MeasurementId = resolveGa4MeasurementId(settings);
  const attributionRequiresCookieConsent =
    settings?.marketing?.attributionRequiresCookieConsent === true;

  return (
    <html lang="vi" className={fontVariables}>
      <body data-api-base-path={API_BASE_PATH} className="flex min-h-screen flex-col">
        <ImperialFrameDefs />
        <WebVitalsReporter />
        <AnalyticsConsentProvider
          ga4MeasurementId={ga4MeasurementId}
          attributionRequiresCookieConsent={attributionRequiresCookieConsent}
          bannerBody={<CookieBannerBody />}
        >
          <StoreCartProvider>
            <SiteHeader
              navigation={navigation}
              settings={settings}
              materials={navMaterials}
              artisans={navArtisans}
            />
            <Suspense fallback={null}>
              <NavigationLoading skeletons={NAVIGATION_SKELETONS} />
            </Suspense>
            <main
              id="main-content"
              className="flex-1 [&:not(:has(>[data-store-fullbleed]))]:mx-auto [&:not(:has(>[data-store-fullbleed]))]:w-full [&:not(:has(>[data-store-fullbleed]))]:max-w-[1170px] [&:not(:has(>[data-store-fullbleed]))]:px-4 [&:not(:has(>[data-store-fullbleed]))]:py-8 sm:[&:not(:has(>[data-store-fullbleed]))]:px-6"
            >
              {children}
            </main>
            <SiteFooter navigation={navigation} settings={settings} />
            <FloatingContactDock settings={settings} />
          </StoreCartProvider>
        </AnalyticsConsentProvider>
      </body>
    </html>
  );
}
