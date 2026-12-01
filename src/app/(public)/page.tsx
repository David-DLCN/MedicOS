import type { Metadata } from "next";
import Link from "next/link";
import { MapPin, SearchX, Video } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { buttonClasses } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { listPublicDoctors } from "@/lib/data/repository";
import { formatMoney } from "@/lib/format";

export const metadata: Metadata = {
  title: "Encuentra a tu médico y agenda en línea",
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
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Encuentra a tu médico y agenda en línea</h1>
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
            <Link href="/" className="text-primary hover:underline">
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
              <article className="flex h-full flex-col rounded-xl border border-border bg-surface p-5">
                <div className="flex items-start gap-3">
                  <Avatar name={doctor.fullName} size="md" />
                  <div className="min-w-0">
                    <h2 className="font-semibold">
                      <Link href={`/medicos/${doctor.slug}`} className="hover:text-primary">
                        {doctor.title} {doctor.fullName}
                      </Link>
                    </h2>
                    <p className="text-sm text-muted">{doctor.specialty}</p>
                  </div>
                </div>
                <p className="mt-3 flex items-center gap-1.5 text-sm text-muted">
                  <MapPin className="size-4 shrink-0" aria-hidden /> {doctor.clinicName} · {doctor.city}
                </p>
                {doctor.bio ? <p className="mt-2 line-clamp-2 text-sm">{doctor.bio}</p> : null}
                <div className="mt-auto flex items-end justify-between gap-3 pt-4">
                  <div>
                    {doctor.minPrice ? (
                      <p className="text-sm">
                        Desde <span className="tabular font-semibold">{formatMoney(doctor.minPrice)}</span>
                      </p>
                    ) : null}
                    {doctor.offersVideo ? (
                      <p className="mt-0.5 flex items-center gap-1 text-xs text-info">
                        <Video className="size-3.5" aria-hidden /> También por videollamada
                      </p>
                    ) : null}
                  </div>
                  <Link href={`/medicos/${doctor.slug}`} className={buttonClasses()}>
                    Ver horarios
                  </Link>
                </div>
              </article>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
