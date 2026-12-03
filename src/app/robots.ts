import type { MetadataRoute } from "next";
import { INDEXABLE, SITE_URL } from "@/lib/config";

/** Patient pages are public; the doctor's panel, bookings and private links are not. */
export default function robots(): MetadataRoute.Robots {
  // Demo data (fictional doctors) or a local address: keep search engines out.
  if (!INDEXABLE) return { rules: { userAgent: "*", disallow: "/" } };
  return {
    rules: {
      userAgent: "*",
      allow: ["/", "/medicos", "/privacidad"],
      disallow: [
        "/medicos/*/agendar",
        "/cita/",
        "/api/",
        "/auth/",
        "/login",
        "/restablecer",
        "/onboarding",
        "/dashboard",
        "/settings",
        "/facturar",
        "/receipts",
      ],
    },
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: SITE_URL,
  };
}
