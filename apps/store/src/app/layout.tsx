import type { Metadata } from "next";
import { API_BASE_PATH } from "@teapremium/api-client";
import "./globals.css";
import { getPublicSettings, getStoreNavigation } from "@/lib/server-api";
import { resolveSiteUrl } from "@/lib/seo/config";
import { StoreCartProvider } from "@/components/store-cart-context";
import { SiteHeader } from "@/components/site-header";
import { SiteFooter } from "@/components/site-footer";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  metadataBase: new URL(resolveSiteUrl()),
  title: {
    default: "Trà Hiên — Trà cụ thủ công tuyển chọn",
    template: "%s | Trà Hiên"
  },
  description:
    "Trà Hiên chuyên ấm tử sa, trà cụ thủ công tuyển chọn theo chất liệu và nghệ nhân chế tác."
};

export default async function RootLayout({
  children
}: Readonly<{ children: React.ReactNode }>) {
  const [navigation, settings] = await Promise.all([
    getStoreNavigation(),
    getPublicSettings()
  ]);

  return (
    <html lang="vi">
      <body data-api-base-path={API_BASE_PATH} className="flex min-h-screen flex-col">
        <StoreCartProvider>
          <SiteHeader navigation={navigation} settings={settings} />
          <main id="main-content" className="mx-auto w-full max-w-7xl flex-1 px-4 py-8 sm:px-6">
            {children}
          </main>
          <SiteFooter navigation={navigation} settings={settings} />
        </StoreCartProvider>
      </body>
    </html>
  );
}
