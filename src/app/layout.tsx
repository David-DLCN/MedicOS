import type { Metadata } from "next";
import { Inter } from "next/font/google";
import { connection } from "next/server";
import { APP_CONFIG, INDEXABLE, SITE_URL } from "@/lib/config";
import "./globals.css";

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
});

// Tiempo máximo de la función: ver docs/equipo/decisiones/007-proteccion-en-el-borde.md
export const maxDuration = 15;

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

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  // Render on demand: the Content-Security-Policy nonce changes with every request
  // (src/middleware.ts), and a prerendered page would ship scripts without it.
  await connection();
  return (
    <html lang="es">
      <body className={`${inter.variable} font-sans antialiased`}>{children}</body>
    </html>
  );
}
