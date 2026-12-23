import type { Metadata } from "next";
import { Be_Vietnam_Pro, Cormorant_Garamond } from "next/font/google";
import "./globals.css";
import { AdminProvider } from "../components/providers";
import { AdminWorkspaceShell } from "../components/shell/admin-workspace-shell";

const beVietnamPro = Be_Vietnam_Pro({
  subsets: ["latin", "vietnamese"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-sans",
  display: "swap"
});

const cormorantGaramond = Cormorant_Garamond({
  subsets: ["latin", "vietnamese"],
  weight: ["500", "600", "700"],
  variable: "--font-serif",
  display: "swap"
});

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Trà Tâm Giao Admin",
  description: "Không gian quản trị nội bộ Trà Tâm Giao",
  appleWebApp: { title: "Trà Tâm Giao Admin", statusBarStyle: "default" },
  robots: { index: false, follow: false }
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="vi" className={`${beVietnamPro.variable} ${cormorantGaramond.variable}`}>
      <body>
        <AdminProvider>
          <AdminWorkspaceShell>{children}</AdminWorkspaceShell>
        </AdminProvider>
      </body>
    </html>
  );
}
