import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/config";
import { listPublicDoctors } from "@/lib/data/repository";
import { directoryPath } from "@/lib/seo/directory";

export const dynamic = "force-dynamic";

/** Home, the directory, one page per specialty and per city, and every published doctor. */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const doctors = await listPublicDoctors();
  const specialties = [...new Set(doctors.map((d) => d.specialty))];
  const cities = [...new Set(doctors.map((d) => d.city))];
  return [
    { url: SITE_URL, changeFrequency: "daily", priority: 1 },
    { url: `${SITE_URL}/medicos`, changeFrequency: "daily", priority: 0.9 },
    ...specialties.map((s) => ({
      url: SITE_URL + directoryPath({ specialty: s }),
      changeFrequency: "weekly" as const,
      priority: 0.7,
    })),
    ...cities.map((c) => ({
      url: SITE_URL + directoryPath({ city: c }),
      changeFrequency: "weekly" as const,
      priority: 0.7,
    })),
    ...doctors.map((d) => ({
      url: `${SITE_URL}/medicos/${d.slug}`,
      changeFrequency: "daily" as const,
      priority: 0.8,
    })),
    { url: `${SITE_URL}/privacidad`, changeFrequency: "yearly", priority: 0.2 },
  ];
}
