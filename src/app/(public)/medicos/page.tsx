import type { Metadata } from "next";
import Link from "next/link";
import { SearchX } from "lucide-react";
import { buttonClasses } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { DoctorCard } from "@/features/booking/doctor-card";
import { listPublicDoctors } from "@/lib/data/repository";

export const metadata: Metadata = {
  title: "Buscar médico",
  description: "Médicos del norte de México con precios claros y citas en línea, sin llamadas.",
};

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function first(value: string | string[] | undefined) {
  return (Array.isArray(value) ? value[0] : value) ?? "";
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
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Buscar médico</h1>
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
