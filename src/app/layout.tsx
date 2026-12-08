import type { Metadata, Viewport } from "next";
import { APP_KIND } from "@/lib/app";
import "./globals.css";

export const metadata: Metadata = {
  title: APP_KIND === "admin" ? { default: "ADV Admin", template: "%s | ADV Admin" } : { default: "ADV DMS", template: "%s | ADV DMS" },
  description: "Automotive Dealer Vantage Management - Dealership Management System",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  themeColor: "#0b2545",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en-IN">
      <body>{children}</body>
    </html>
  );
}
