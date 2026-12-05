import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, CalendarCheck2, FileText, Globe, MapPin, Search, Wallet } from "lucide-react";
import { JsonLd } from "@/components/seo/json-ld";
import { directoryPath } from "@/lib/seo/directory";
import { faqJsonLd, websiteJsonLd } from "@/lib/seo/structured-data";
import { Avatar } from "@/components/ui/avatar";
import { buttonClasses } from "@/components/ui/button";
import { DoctorCard } from "@/features/booking/doctor-card";
import { getNow, getPublicDoctor, listBusyTimes, listPublicDoctors } from "@/lib/data/repository";
import { availableDays, type AvailableDay } from "@/lib/domain/availability";
import type { PublicConsultationType, PublicDoctor, PublicDoctorSummary } from "@/lib/domain/booking";
import { addDays } from "@/lib/domain/dates";
import { capitalize, formatDate, formatMoney, formatTime } from "@/lib/format";

/** The hero shows live free times, so render on every request. */
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: { absolute: "MedicOS · Agenda con tu médico en línea, sin llamadas" },
  description:
    "Encuentra médicos en el norte de México, compara precios reales y agenda en el horario que te acomode. Gratis para pacientes.",
  alternates: { canonical: "/" },
  openGraph: {
    title: "MedicOS · Agenda con tu médico en línea, sin llamadas",
    description: "Ves el precio de la consulta y los horarios libres antes de reservar. Gratis para pacientes.",
    url: "/",
  },
};

/** Specialty and city links: look pressable, tint on hover. */
const chipClass =
  "inline-flex h-10 items-center rounded-lg border border-border bg-surface px-4 text-sm font-medium shadow-sm transition-colors hover:border-primary hover:bg-primary-soft hover:text-primary";

const selectClass =
  "h-12 w-full rounded-lg border border-border bg-surface px-3 text-sm transition-colors focus:border-primary focus:outline-2 focus:outline-primary/20";

const STEPS = [
  {
    title: "Busca",
    text: "Filtra por especialidad y ciudad. Ves la experiencia del médico, dónde atiende y cuánto cuesta cada consulta.",
  },
  {
    title: "Elige tu horario",
    text: "Solo aparecen horarios libres de verdad. Escoges el día y la hora que te acomoden, sin llamar.",
  },
  {
    title: "Listo",
    text: "Tu cita queda confirmada al momento. Recibes un enlace para agregarla a tu calendario o cancelarla.",
  },
] as const;

const DOCTOR_FEATURES = [
  {
    icon: Globe,
    title: "Tu página web profesional",
    text: "Biografía, cédula, ubicación, horario y precios en una dirección propia que puedes compartir.",
  },
  {
    icon: CalendarCheck2,
    title: "Citas en línea las 24 horas",
    text: "Tus pacientes agendan solos en tus horarios libres. Sin choques con tu agenda ni con tus otros calendarios.",
  },
  {
    icon: FileText,
    title: "Facturas y recibos",
    text: "Autofactura CFDI 4.0 para tus pacientes y recibos de honorarios para reembolso de seguros.",
  },
  {
    icon: Wallet,
    title: "Tus finanzas en orden",
    text: "Cobros, pendientes y cierre de caja diario, en el mismo lugar que tu agenda.",
  },
] as const;

const FAQ = [
  {
    q: "¿Cuánto me cuesta agendar?",
    a: "Nada. Agendar en MedicOS es gratis para pacientes. Solo pagas tu consulta, al precio que ves en la página del médico.",
  },
  {
    q: "¿Cómo pago la consulta?",
    a: "Directamente en el consultorio, el día de tu cita.",
  },
  {
    q: "¿Necesito crear una cuenta?",
    a: "No. Solo escribes tu nombre, tu fecha de nacimiento y tu celular. Al agendar recibes un enlace privado para ver o cancelar tu cita.",
  },
  {
    q: "¿Puedo cancelar o cambiar mi cita?",
    a: "Sí. Desde el enlace de tu cita la cancelas en un paso y puedes agendar otro horario. Cada médico define con cuánta anticipación se puede cancelar en línea.",
  },
  {
    q: "¿Qué hacen con mis datos?",
    a: "Solo los usa el médico que elegiste para atender y recordarte tu cita. No los vendemos ni los usamos para publicidad. Consulta el aviso de privacidad.",
  },
] as const;

/** "Monterrey, Saltillo y Chihuahua". Falls back to the region when there are many or none. */
function placesLabel(cities: string[]) {
  if (cities.length === 0 || cities.length > 3) return "del norte de México";
  if (cities.length === 1) return `de ${cities[0]}`;
  return `de ${cities.slice(0, -1).join(", ")} y ${cities.at(-1)}`;
}

interface HeroBooking {
  doctor: PublicDoctor;
  type: PublicConsultationType;
  days: AvailableDay[];
}

/** The first listed doctor with free times: their real page, in small, on the landing. */
async function heroBooking(candidates: PublicDoctorSummary[]): Promise<HeroBooking | null> {
  const now = getNow();
  for (const summary of candidates.slice(0, 3)) {
    const doctor = await getPublicDoctor(summary.slug);
    const type = doctor?.consultationTypes[0];
    if (!doctor || !type) continue;
    const busy = await listBusyTimes(doctor.slug, {
      from: now,
      to: addDays(now, doctor.horizonDays + 2, doctor.clinic.timeZone),
    });
    const days = availableDays({
      schedule: doctor.schedule,
      durationMinutes: type.durationMinutes,
      busy,
      now,
      noticeMinutes: doctor.noticeMinutes,
      horizonDays: doctor.horizonDays,
      from: now,
      days: doctor.horizonDays + 1,
      timeZone: doctor.clinic.timeZone,
    })
      .filter((day) => day.slots.length > 0)
      .slice(0, 3);
    if (days.length > 0) return { doctor, type, days };
  }
  return null;
}

/** Next free times of a real doctor. Every time is a link straight to booking it. */
function HeroPreview({ doctor, type, days }: HeroBooking) {
  const name = `${doctor.title} ${doctor.fullName}`;
  const page = `/medicos/${doctor.slug}`;
  const timeZone = doctor.clinic.timeZone;
  return (
    <section
      aria-label={`Próximos horarios libres de ${name}`}
      className="rounded-2xl border border-border bg-surface shadow-[0_1px_2px_rgba(15,23,42,0.04),0_8px_24px_-12px_rgba(15,23,42,0.12)]"
    >
      <div className="flex items-center gap-3 p-5">
        <Avatar name={doctor.fullName} size="md" />
        <div className="min-w-0">
          <p className="truncate font-medium">{name}</p>
          <p className="truncate text-sm text-muted">
            {doctor.specialty} · {doctor.clinic.city}
          </p>
        </div>
      </div>

      <div className="flex items-baseline justify-between gap-4 border-y border-border bg-surface-muted px-5 py-3 text-sm">
        <p className="min-w-0">
          <span className="font-medium">{type.name}</span>
          <span className="text-muted">
            {" "}
            · {type.modality === "video" ? "Videollamada" : "En consultorio"} · {type.durationMinutes} min
          </span>
        </p>
        <p className="tabular shrink-0 font-medium">{formatMoney(type.price)}</p>
      </div>

      <div className="space-y-4 p-5">
        <p className="text-sm text-muted">Próximos horarios libres</p>
        {days.map((day) => (
          <div key={day.isoDate} className="grid grid-cols-[5.5rem_1fr] items-start gap-3">
            <p className="pt-2 text-sm font-medium">
              {capitalize(formatDate(day.date, "weekday", timeZone).replace(".", ""))} {formatDate(day.date, "short", timeZone)}
            </p>
            <ul className="grid grid-cols-4 gap-2">
              {day.slots.slice(0, 4).map((slot) => (
                <li key={slot.toISOString()}>
                  <Link
                    href={`${page}/agendar?tipo=${encodeURIComponent(type.id)}&inicio=${encodeURIComponent(slot.toISOString())}`}
                    aria-label={`Agendar ${capitalize(formatDate(slot, "long", timeZone))} a las ${formatTime(slot, timeZone)}`}
                    className="tabular flex h-10 items-center justify-center rounded-lg border border-primary-border bg-primary-soft text-sm font-medium text-primary transition-colors hover:border-primary hover:bg-primary hover:text-primary-foreground"
                  >
                    {formatTime(slot, timeZone)}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>

      <div className="border-t border-border px-5 py-1">
        <Link
          href={page}
          className="inline-flex h-10 items-center gap-1.5 text-sm font-medium text-primary hover:underline"
        >
          Ver todos sus horarios <ArrowRight className="size-4" aria-hidden />
        </Link>
      </div>
    </section>
  );
}

/** Landing page (patient portal home). */
export default async function LandingPage() {
  const doctors = await listPublicDoctors();
  const specialties = [...new Set(doctors.map((d) => d.specialty))].sort((a, b) => a.localeCompare(b, "es"));
  const cities = [...new Set(doctors.map((d) => d.city))].sort((a, b) => a.localeCompare(b, "es"));
  const prices = doctors.flatMap((d) => (d.minPrice ? [d.minPrice] : []));
  const lowest = prices.length > 0 ? prices.reduce((a, b) => (b.amount < a.amount ? b : a)) : null;
  const featured = doctors.slice(0, 3);
  const count = (key: "specialty" | "city", value: string) => doctors.filter((d) => d[key] === value).length;
  const popular = [...specialties].sort((a, b) => count("specialty", b) - count("specialty", a)).slice(0, 6);
  const preview = await heroBooking(doctors);

  return (
    <div className="pb-8">
      <JsonLd data={[websiteJsonLd(), faqJsonLd(FAQ)]} />
      {/* Hero: fills the first screen */}
      <section className="grid items-center gap-12 py-8 lg:min-h-[calc(100dvh-8rem)] lg:grid-cols-[1.1fr_1fr] lg:gap-16">
        <div>
          <h1 className="text-4xl leading-[1.1] font-medium tracking-tight text-balance sm:text-5xl">
            Agenda con médicos {placesLabel(cities)}
          </h1>
          <p className="mt-6 max-w-xl text-lg leading-relaxed text-muted">
            Ves el precio de la consulta y los horarios libres antes de reservar.{" "}
            {lowest ? `Consultas desde ${formatMoney(lowest)}, sin` : "Sin"} cuenta y sin pagar por agendar.
          </p>

          <form action="/medicos" role="search" className="mt-10 max-w-xl">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_1fr_auto]">
              <label>
                <span className="sr-only">Especialidad</span>
                <select name="especialidad" defaultValue="" className={selectClass}>
                  <option value="">Especialidad</option>
                  {specialties.map((value) => (
                    <option key={value}>{value}</option>
                  ))}
                </select>
              </label>
              <label>
                <span className="sr-only">Ciudad</span>
                <select name="ciudad" defaultValue="" className={selectClass}>
                  <option value="">Ciudad</option>
                  {cities.map((value) => (
                    <option key={value}>{value}</option>
                  ))}
                </select>
              </label>
              <button type="submit" className={buttonClasses({ className: "h-12 px-6 text-base" })}>
                <Search className="size-4" aria-hidden /> Buscar
              </button>
            </div>
          </form>

          {popular.length > 0 ? (
            <nav aria-label="Especialidades más buscadas" className="mt-6 max-w-xl">
              <p className="text-sm text-muted">O elige una especialidad</p>
              <ul className="mt-3 flex flex-wrap gap-2">
                {popular.map((name) => (
                  <li key={name}>
                    <Link href={directoryPath({ specialty: name })} className={chipClass}>
                      {name}
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
          ) : null}
        </div>

        {preview ? <HeroPreview {...preview} /> : null}
      </section>

      <div className="space-y-24 sm:space-y-32">
        {/* How it works */}
        <section aria-labelledby="como-funciona">
          <h2 id="como-funciona" className="text-2xl font-medium tracking-tight sm:text-3xl">
            Agenda en tres pasos
          </h2>
          <ol className="mt-8 grid gap-8 border-t border-border pt-8 md:grid-cols-3 md:gap-12">
            {STEPS.map(({ title, text }, index) => (
              <li key={title}>
                <p className="tabular text-sm text-subtle">{index + 1}</p>
                <h3 className="mt-2 text-lg font-medium">{title}</h3>
                <p className="mt-2 leading-relaxed text-muted">{text}</p>
              </li>
            ))}
          </ol>
        </section>

        {/* Specialties and doctors (only real, published data) */}
        {featured.length > 0 ? (
          <section aria-labelledby="medicos-destacados">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <h2 id="medicos-destacados" className="text-2xl font-medium tracking-tight sm:text-3xl">
                  Médicos que puedes agendar hoy
                </h2>
                <p className="mt-2 text-muted">
                  {doctors.length === 1 ? "1 médico publicado" : `${doctors.length} médicos publicados`} con precios y
                  horarios en línea
                </p>
              </div>
              <Link
                href="/medicos"
                className="inline-flex h-10 items-center gap-1.5 text-sm font-medium text-primary hover:underline"
              >
                Ver todos los médicos <ArrowRight className="size-4" aria-hidden />
              </Link>
            </div>

            <nav aria-label="Especialidades" className="mt-6 flex flex-wrap gap-2">
              {specialties.map((name) => (
                <Link key={name} href={directoryPath({ specialty: name })} className={chipClass}>
                  {name}
                </Link>
              ))}
            </nav>

            <ul className="mt-6 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
              {featured.map((doctor) => (
                <li key={doctor.slug}>
                  <DoctorCard doctor={doctor} />
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {/* Cities: one crawlable page per city */}
        {cities.length > 0 ? (
          <section aria-labelledby="ciudades">
            <h2 id="ciudades" className="text-2xl font-medium tracking-tight sm:text-3xl">
              Busca por ciudad
            </h2>
            <ul className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {cities.map((city) => {
                const total = count("city", city);
                return (
                  <li key={city}>
                    <Link
                      href={directoryPath({ city })}
                      className="group flex h-full items-center gap-4 rounded-xl border border-border bg-surface p-5 shadow-sm transition-[border-color,box-shadow] hover:border-primary-border hover:shadow-md"
                    >
                      <MapPin
                        className="size-5 shrink-0 text-muted group-hover:text-primary"
                        strokeWidth={1.5}
                        aria-hidden
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block font-medium group-hover:text-primary">Médicos en {city}</span>
                        <span className="block text-sm text-muted">
                          {total === 1 ? "1 médico" : `${total} médicos`} con citas en línea
                        </span>
                      </span>
                      <ArrowRight className="size-4 shrink-0 text-muted group-hover:text-primary" aria-hidden />
                    </Link>
                  </li>
                );
              })}
            </ul>
          </section>
        ) : null}

        {/* For doctors */}
        <section
          id="medicos"
          aria-labelledby="para-medicos"
          className="scroll-mt-24 rounded-2xl border border-border bg-surface p-6 sm:p-10"
        >
          <div className="grid gap-10 lg:grid-cols-[1fr_1.2fr] lg:gap-16">
            <div>
              <p className="text-sm text-muted">Para médicos y consultorios</p>
              <h2 id="para-medicos" className="mt-2 text-2xl font-medium tracking-tight sm:text-3xl">
                Tu consultorio en línea, sin instalar nada
              </h2>
              <p className="mt-4 leading-relaxed text-muted">
                MedicOS es una plataforma web: entras desde la computadora o el celular y todo está ahí. Tu página, tu
                agenda, tus pacientes y tus cobros, conectados.
              </p>
              <div className="mt-8 flex flex-wrap gap-3">
                <Link href="/login?modo=registro" className={buttonClasses({ className: "h-11 px-5" })}>
                  Crear mi cuenta
                </Link>
                <Link
                  href="/login"
                  className={buttonClasses({
                    variant: "secondary",
                    className: "h-11 px-5",
                  })}
                >
                  Ya tengo cuenta
                </Link>
              </div>
            </div>
            <ul className="divide-y divide-border">
              {DOCTOR_FEATURES.map(({ icon: Icon, title, text }) => (
                <li key={title} className="grid grid-cols-[1.25rem_1fr] gap-x-4 py-5 first:pt-0 last:pb-0">
                  <Icon className="mt-0.5 size-5 text-muted" strokeWidth={1.5} aria-hidden />
                  <div>
                    <h3 className="font-medium">{title}</h3>
                    <p className="mt-1 text-sm leading-relaxed text-muted">{text}</p>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* FAQ */}
        <section aria-labelledby="preguntas" className="mx-auto max-w-3xl">
          <h2 id="preguntas" className="text-2xl font-medium tracking-tight sm:text-3xl">
            Preguntas frecuentes
          </h2>
          <div className="mt-8 divide-y divide-border border-y border-border">
            {FAQ.map(({ q, a }) => (
              <details key={q} className="group">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-4 py-4 font-medium [&::-webkit-details-marker]:hidden">
                  {q}
                  <span
                    className="text-xl leading-none text-subtle transition-transform duration-200 ease-out group-open:rotate-45"
                    aria-hidden
                  >
                    +
                  </span>
                </summary>
                <p className="-mt-2 max-w-2xl pb-4 text-sm leading-relaxed text-muted">
                  {a}
                  {q.includes("datos") ? (
                    <>
                      {" "}
                      <Link href="/privacidad" className="text-primary hover:underline">
                        Leer el aviso
                      </Link>
                    </>
                  ) : null}
                </p>
              </details>
            ))}
          </div>
        </section>

        {/* Closing call to action */}
        <section className="flex flex-col items-start justify-between gap-6 rounded-2xl bg-primary-soft px-6 py-10 sm:flex-row sm:items-center sm:px-10">
          <div>
            <h2 className="text-2xl font-medium tracking-tight sm:text-3xl">Agenda tu próxima consulta</h2>
            <p className="mt-2 text-muted">Gratis para pacientes. Pagas la consulta en el consultorio.</p>
          </div>
          <Link
            href="/medicos"
            className={buttonClasses({
              className: "h-12 shrink-0 px-6 text-base",
            })}
          >
            Buscar médico
          </Link>
        </section>
      </div>
    </div>
  );
}
