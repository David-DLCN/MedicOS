import type { Metadata } from "next";
import { Inter } from "next/font/google";
import { APP_CONFIG, INDEXABLE, SITE_URL } from "@/lib/config";
import "./globals.css";

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: {
    default: "MedicOS",
    template: "%s · MedicOS",
  },
  description: "Agenda médica en línea para el norte de México: precios claros y citas sin llamadas.",
  metadataBase: new URL(SITE_URL),
  applicationName: APP_CONFIG.productName,
  openGraph: {
    type: "website",
    locale: "es_MX",
    siteName: APP_CONFIG.productName,
  },
  twitter: { card: "summary_large_image" },
  // The demo (fictional doctors) and local addresses are never indexed.
  robots: INDEXABLE ? undefined : { index: false, follow: false },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="es">
      <body className={`${inter.variable} font-sans antialiased`}>{children}</body>
    </html>
  );
}
