import type { Metadata, Viewport } from "next";
import OfflineServiceWorker from "@/components/OfflineServiceWorker";
import SignOutPending from "@/components/SignOutPending";
import { ToastProvider } from "@/components/Toast";
import "./globals.css";
import { THEME_BOOT } from "@/lib/theme-boot";
import { Alexandria, IBM_Plex_Sans_Arabic } from "next/font/google";

// downloaded at build time and served from this site, so the Arabic font also works with no connection
const plex = IBM_Plex_Sans_Arabic({ subsets: ["arabic", "latin"], weight: ["300", "400", "500", "600", "700"], display: "swap", variable: "--font-plex" });
const alexandria = Alexandria({ subsets: ["arabic", "latin"], weight: ["400", "600", "700", "800"], display: "swap", variable: "--font-alexandria" });


export const metadata: Metadata = {
  title: "eliteSkin — منصّة إدارة المبيعات والعلاقات الطبية",
  description: "eliteSkin CRM: إدارة الزيارات الميدانية والعلاقات مع الأطباء والعيادات والمبيعات",
  applicationName: "eliteSkin",
  manifest: "/manifest.webmanifest",
  // "Add to Home Screen" on iPhone / iPad opens it full-screen like an app
  appleWebApp: { capable: true, title: "eliteSkin", statusBarStyle: "black-translucent" },
  icons: { icon: [{ url: "/icons/favicon-32.png", sizes: "32x32" }, { url: "/icons/icon-192.png", sizes: "192x192" }], apple: "/icons/apple-touch-icon.png" },
  formatDetection: { telephone: false },
};
export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover", themeColor: "#10484f" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ar" dir="rtl" suppressHydrationWarning className={`${plex.variable} ${alexandria.variable}`}>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT }} />
      </head>
      <body style={{ fontFamily: "var(--font-plex), system-ui, -apple-system, sans-serif" }} className="min-h-screen antialiased"><OfflineServiceWorker /><SignOutPending />
        <ToastProvider>{children}</ToastProvider>
      </body>
    </html>
  );
}
