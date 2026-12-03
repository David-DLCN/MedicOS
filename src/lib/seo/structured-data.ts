/**
 * schema.org data for search engines (JSON-LD). Only facts already shown on the page.
 */
import { APP_CONFIG, SITE_URL } from "@/lib/config";
import { fullAddress, type PublicDoctor } from "@/lib/domain/booking";

type JsonLdObject = Record<string, unknown>;

export function websiteJsonLd(): JsonLdObject {
  return {
    "@context": "https://schema.org",
    "@type": "WebSite",
    name: APP_CONFIG.productName,
    url: SITE_URL,
    inLanguage: "es-MX",
    potentialAction: {
      "@type": "SearchAction",
      target: `${SITE_URL}/medicos?especialidad={especialidad}`,
      "query-input": "required name=especialidad",
    },
  };
}

export function faqJsonLd(items: readonly { q: string; a: string }[]): JsonLdObject {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: items.map(({ q, a }) => ({
      "@type": "Question",
      name: q,
      acceptedAnswer: { "@type": "Answer", text: a },
    })),
  };
}

export function physicianJsonLd(doctor: PublicDoctor): JsonLdObject {
  const prices = doctor.consultationTypes.map((t) => t.price.amount / 100);
  return {
    "@context": "https://schema.org",
    "@type": "Physician",
    name: `${doctor.title} ${doctor.fullName}`,
    url: `${SITE_URL}/medicos/${doctor.slug}`,
    medicalSpecialty: doctor.specialty,
    ...(doctor.bio ? { description: doctor.bio } : {}),
    address: {
      "@type": "PostalAddress",
      streetAddress: fullAddress(doctor.clinic.address, doctor.clinic.city),
      addressLocality: doctor.clinic.city,
      addressCountry: "MX",
    },
    ...(prices.length > 0 ? { priceRange: `$${Math.min(...prices)} - $${Math.max(...prices)} MXN` } : {}),
    currenciesAccepted: "MXN",
  };
}

export function breadcrumbJsonLd(items: { name: string; path: string }[]): JsonLdObject {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map((item, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: item.name,
      item: `${SITE_URL}${item.path}`,
    })),
  };
}
