import type { Metadata, Viewport } from "next";
import { IBM_Plex_Mono, IBM_Plex_Sans } from "next/font/google";
import { GlobalLoader } from "@/components/loader/GlobalLoader";
import { APP_KIND } from "@/lib/app";
import "./globals.css";

const plexSans = IBM_Plex_Sans({ subsets: ["latin"], weight: ["400", "500", "600", "700"], variable: "--font-plex-sans", display: "swap" });
const plexMono = IBM_Plex_Mono({ subsets: ["latin"], weight: ["400", "500", "600"], variable: "--font-plex-mono", display: "swap" });

export const metadata: Metadata = {
  title: APP_KIND === "admin" ? { default: "ADV Admin", template: "%s | ADV Admin" } : { default: "ADV DMS", template: "%s | ADV DMS" },
  description: "Automotive Dealer Vantage Management - Dealership Management System",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  themeColor: "#0e1e33",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en-IN" className={`${plexSans.variable} ${plexMono.variable}`}>
      <body>
        <GlobalLoader />
        {children}
      </body>
    </html>
  );
}
