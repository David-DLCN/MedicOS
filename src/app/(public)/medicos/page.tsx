import type { Metadata } from "next";
import Link from "next/link";
import { SearchX } from "lucide-react";
import { buttonClasses } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { DoctorCard } from "@/features/booking/doctor-card";
import { JsonLd } from "@/components/seo/json-ld";
import { listPublicDoctors } from "@/lib/data/repository";
import { directoryPath, directoryTitle } from "@/lib/seo/directory";
import { breadcrumbJsonLd } from "@/lib/seo/structured-data";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function first(value: string | string[] | undefined) {
  return (Array.isArray(value) ? value[0] : value) ?? "";
}

/** Each specialty and city gets its own title, description and canonical address. */
export async function generateMetadata({ searchParams }: { searchParams: SearchParams }): Promise<Metadata> {
  const params = await searchParams;
  const filters = { specialty: first(params.especialidad), city: first(params.ciudad) };
  const title = directoryTitle(filters);
  const what = filters.specialty ? `${filters.specialty.toLowerCase()}` : "médicos";
  const where = filters.city ? `en ${filters.city}` : "en el norte de México";
  const description = `Encuentra ${what} ${where}, compara precios de consulta y agenda en línea en un horario libre, sin llamadas.`;
  return {
    title: filters.specialty && !filters.city ? `${title} en el norte de México` : title,
    description,
    alternates: { canonical: directoryPath(filters) },
    openGraph: { title, description, url: directoryPath(filters) },
  };
}

const selectClass =
  "h-11 w-full rounded-lg border border-border bg-surface px-3 text-sm focus:border-primary focus:outline-2 focus:outline-primary/20";

/** Patient home: the doctors directory (marketplace). */
export default async function DirectoryPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const specialty = first(params.especialidad);
  const city = first(params.ciudad);

  const all = await listPublicDoctors();
  const specialties = [...new Set(all.map((d) => d.specialty))].sort((a, b) => a.localeCompare(b, "es"));
  const cities = [...new Set(all.map((d) => d.city))].sort((a, b) => a.localeCompare(b, "es"));
  const doctors = all.filter((d) => (!specialty || d.specialty === specialty) && (!city || d.city === city));

  return (
    <>
      <section className="mb-6">
        <JsonLd
          data={breadcrumbJsonLd([
            { name: "Inicio", path: "/" },
            { name: "Buscar médico", path: "/medicos" },
            ...(specialty || city
              ? [{ name: directoryTitle({ specialty, city }), path: directoryPath({ specialty, city }) }]
              : []),
          ])}
        />
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{directoryTitle({ specialty, city })}</h1>
        <p className="mt-2 text-muted">Precios claros, horarios reales y tu cita confirmada al momento.</p>

        <form className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-[1fr_1fr_auto]" role="search">
          <label className="text-sm font-medium">
            <span className="sr-only">Especialidad</span>
            <select name="especialidad" defaultValue={specialty} className={selectClass}>
              <option value="">Todas las especialidades</option>
              {specialties.map((value) => (
                <option key={value}>{value}</option>
              ))}
            </select>
          </label>
          <label className="text-sm font-medium">
            <span className="sr-only">Ciudad</span>
            <select name="ciudad" defaultValue={city} className={selectClass}>
              <option value="">Todas las ciudades</option>
              {cities.map((value) => (
                <option key={value}>{value}</option>
              ))}
            </select>
          </label>
          <button type="submit" className={buttonClasses({ className: "h-11 px-6" })}>
            Buscar
          </button>
        </form>
      </section>

      <p className="mb-3 text-sm text-muted" aria-live="polite">
        {doctors.length === 1 ? "1 médico" : `${doctors.length} médicos`}
        {specialty || city ? (
          <>
            {" · "}
            <Link href="/medicos" className="text-primary hover:underline">
              Quitar filtros
            </Link>
          </>
        ) : null}
      </p>

      {doctors.length === 0 ? (
        <EmptyState
          icon={SearchX}
          title={all.length === 0 ? "Todavía no hay médicos publicados" : "No encontramos médicos con esos filtros"}
          description={all.length === 0 ? "Vuelve pronto." : "Prueba con otra especialidad o ciudad."}
        />
      ) : (
        <ul className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {doctors.map((doctor) => (
            <li key={doctor.slug}>
              <DoctorCard doctor={doctor} />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
