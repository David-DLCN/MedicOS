import type { Metadata } from "next";
import Link from "next/link";
import {
  BadgeCheck,
  CalendarCheck2,
  CalendarClock,
  Check,
  FileText,
  Globe,
  MapPin,
  Search,
  Stethoscope,
  Wallet,
} from "lucide-react";
import { buttonClasses } from "@/components/ui/button";
import { DoctorCard } from "@/features/booking/doctor-card";
import { listPublicDoctors } from "@/lib/data/repository";

export const metadata: Metadata = {
  title: { absolute: "MedicOS · Agenda con tu médico en línea, sin llamadas" },
  description:
    "Encuentra médicos en el norte de México, compara precios reales y agenda en el horario que te acomode. Gratis para pacientes.",
};

const selectClass =
  "h-12 w-full rounded-lg border border-border bg-surface px-3 text-sm focus:border-primary focus:outline-2 focus:outline-primary/20";

const STEPS = [
  {
    icon: Search,
    title: "Busca",
    text: "Filtra por especialidad y ciudad. Ves la experiencia del médico, dónde atiende y cuánto cuesta cada consulta.",
  },
  {
    icon: CalendarClock,
    title: "Elige tu horario",
    text: "Solo aparecen horarios libres de verdad. Escoges el día y la hora que te acomoden, sin llamar.",
  },
  {
    icon: CalendarCheck2,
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

/** Illustrative booking card for the hero. Generic on purpose: no real doctor or times. */
function BookingIllustration() {
  const days = [
    ["Lun", "12"],
    ["Mar", "13"],
    ["Mié", "14"],
    ["Jue", "15"],
    ["Vie", "16"],
  ];
  const times = ["09:00", "09:30", "10:30", "12:00", "16:00", "17:30"];
  return (
    <div aria-hidden className="relative mx-auto w-full max-w-sm">
      <div className="absolute -inset-4 -z-10 rounded-[2rem] bg-primary-soft" />
      <div className="rounded-2xl border border-border bg-surface p-5 shadow-[0_12px_40px_-12px_rgba(31,79,69,0.25)]">
        <div className="flex items-center gap-3">
          <span className="flex size-11 items-center justify-center rounded-full bg-primary-soft text-primary">
            <Stethoscope className="size-5" />
          </span>
          <div>
            <p className="text-sm font-semibold">Consulta de seguimiento</p>
            <p className="text-xs text-muted">En consultorio · 30 min</p>
          </div>
          <p className="tabular ml-auto text-sm font-semibold">$900</p>
        </div>
        <div className="mt-5 grid grid-cols-5 gap-1.5">
          {days.map(([day, date], i) => (
            <div
              key={day}
              className={
                i === 1
                  ? "rounded-lg bg-primary py-2 text-center text-primary-foreground"
                  : "rounded-lg border border-border py-2 text-center"
              }
            >
              <p className="text-[10px] uppercase">{day}</p>
              <p className="tabular text-sm font-semibold">{date}</p>
            </div>
          ))}
        </div>
        <div className="mt-4 grid grid-cols-3 gap-1.5">
          {times.map((time, i) => (
            <div
              key={time}
              className={
                i === 2
                  ? "tabular rounded-lg border border-primary bg-primary py-2 text-center text-sm font-medium text-primary-foreground"
                  : "tabular rounded-lg border border-border py-2 text-center text-sm font-medium"
              }
            >
              {time}
            </div>
          ))}
        </div>
        <div className="mt-5 rounded-lg bg-primary py-2.5 text-center text-sm font-semibold text-primary-foreground">
          Confirmar cita
        </div>
      </div>
      <div className="absolute -right-2 -bottom-5 flex items-center gap-2 rounded-xl border border-info-border bg-info-soft px-3 py-2 text-xs font-medium text-info shadow-sm sm:-right-6">
        <CalendarCheck2 className="size-4" /> Cita confirmada al momento
      </div>
    </div>
  );
}

/** Landing page (patient portal home). */
export default async function LandingPage() {
  const doctors = await listPublicDoctors();
  const specialties = [...new Set(doctors.map((d) => d.specialty))].sort((a, b) => a.localeCompare(b, "es"));
  const cities = [...new Set(doctors.map((d) => d.city))].sort((a, b) => a.localeCompare(b, "es"));
  const bySpecialty = specialties
    .map((name) => ({ name, count: doctors.filter((d) => d.specialty === name).length }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "es"));
  const featured = doctors.slice(0, 3);

  return (
    <div className="space-y-20 pb-8 sm:space-y-28">
      {/* Hero */}
      <section className="grid items-center gap-12 pt-4 lg:grid-cols-[1.15fr_1fr] lg:pt-10">
        <div>
          <p className="inline-flex items-center gap-2 rounded-full border border-primary-border bg-surface px-3 py-1 text-xs font-medium text-primary">
            <MapPin className="size-3.5" aria-hidden /> Médicos del norte de México
          </p>
          <h1 className="mt-5 text-4xl leading-[1.1] font-semibold tracking-tight text-balance sm:text-5xl">
            Tu cita con el médico, sin llamadas ni esperas
          </h1>
          <p className="mt-5 max-w-xl text-lg text-muted">
            Encuentra especialistas cerca de ti, conoce el precio de la consulta antes de ir y agenda en el horario que te
            acomode. Gratis para pacientes.
          </p>

          <form action="/medicos" role="search" className="mt-8 rounded-2xl border border-border bg-surface p-3 sm:p-4">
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

          <ul className="mt-6 flex flex-wrap gap-x-6 gap-y-2 text-sm text-muted">
            {["Precio final antes de agendar", "Confirmación al momento", "Cancelas en línea"].map((item) => (
              <li key={item} className="flex items-center gap-1.5">
                <Check className="size-4 text-primary" aria-hidden /> {item}
              </li>
            ))}
          </ul>
        </div>

        <BookingIllustration />
      </section>

      {/* How it works */}
      <section aria-labelledby="como-funciona">
        <h2 id="como-funciona" className="text-2xl font-semibold tracking-tight sm:text-3xl">
          Agenda en tres pasos
        </h2>
        <ol className="mt-8 grid gap-4 md:grid-cols-3">
          {STEPS.map(({ icon: Icon, title, text }, index) => (
            <li key={title} className="rounded-2xl border border-border bg-surface p-6">
              <div className="flex items-center gap-3">
                <span className="flex size-10 items-center justify-center rounded-xl bg-primary-soft text-primary">
                  <Icon className="size-5" aria-hidden />
                </span>
                <span className="tabular text-sm font-medium text-subtle">Paso {index + 1}</span>
              </div>
              <h3 className="mt-4 text-lg font-semibold">{title}</h3>
              <p className="mt-1.5 text-sm leading-relaxed text-muted">{text}</p>
            </li>
          ))}
        </ol>
      </section>

      {/* Specialties and doctors (only real, published data) */}
      {featured.length > 0 ? (
        <section aria-labelledby="medicos-destacados">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <h2 id="medicos-destacados" className="text-2xl font-semibold tracking-tight sm:text-3xl">
                Médicos que puedes agendar hoy
              </h2>
              <p className="mt-2 text-muted">
                {doctors.length === 1 ? "1 médico publicado" : `${doctors.length} médicos publicados`} con precios y
                horarios en línea.
              </p>
            </div>
            <Link href="/medicos" className="text-sm font-medium text-primary hover:underline">
              Ver todos los médicos →
            </Link>
          </div>

          <div className="mt-6 flex flex-wrap gap-2">
            {bySpecialty.map(({ name, count }) => (
              <Link
                key={name}
                href={`/medicos?especialidad=${encodeURIComponent(name)}`}
                className="rounded-full border border-border bg-surface px-3.5 py-1.5 text-sm transition-colors hover:border-primary hover:text-primary"
              >
                {name} <span className="tabular text-subtle">{count}</span>
              </Link>
            ))}
          </div>

          <ul className="mt-6 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {featured.map((doctor) => (
              <li key={doctor.slug}>
                <DoctorCard doctor={doctor} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {/* For doctors */}
      <section
        id="medicos"
        aria-labelledby="para-medicos"
        className="scroll-mt-24 rounded-3xl border border-primary-border bg-surface p-6 sm:p-10"
      >
        <div className="grid gap-10 lg:grid-cols-[1fr_1.3fr]">
          <div>
            <p className="text-sm font-semibold text-primary">Para médicos y consultorios</p>
            <h2 id="para-medicos" className="mt-2 text-2xl font-semibold tracking-tight sm:text-3xl">
              Tu consultorio en línea, sin instalar nada
            </h2>
            <p className="mt-4 text-muted">
              MedicOS es una plataforma web: entras desde la computadora o el celular y todo está ahí. Tu página, tu
              agenda, tus pacientes y tus cobros, conectados.
            </p>
            <div className="mt-6 flex flex-wrap gap-3">
              <Link href="/login?modo=registro" className={buttonClasses({ className: "h-11 px-5" })}>
                Crear mi cuenta
              </Link>
              <Link href="/login" className={buttonClasses({ variant: "secondary", className: "h-11 px-5" })}>
                Ya tengo cuenta
              </Link>
            </div>
          </div>
          <ul className="grid gap-4 sm:grid-cols-2">
            {DOCTOR_FEATURES.map(({ icon: Icon, title, text }) => (
              <li key={title} className="rounded-2xl bg-background p-5">
                <Icon className="size-5 text-primary" aria-hidden />
                <h3 className="mt-3 font-semibold">{title}</h3>
                <p className="mt-1 text-sm leading-relaxed text-muted">{text}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* FAQ */}
      <section aria-labelledby="preguntas" className="mx-auto max-w-3xl">
        <h2 id="preguntas" className="text-center text-2xl font-semibold tracking-tight sm:text-3xl">
          Preguntas frecuentes
        </h2>
        <div className="mt-8 divide-y divide-border rounded-2xl border border-border bg-surface">
          {FAQ.map(({ q, a }) => (
            <details key={q} className="group px-5 py-4">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-medium [&::-webkit-details-marker]:hidden">
                {q}
                <span className="text-xl leading-none text-subtle transition-transform group-open:rotate-45" aria-hidden>
                  +
                </span>
              </summary>
              <p className="mt-2 text-sm leading-relaxed text-muted">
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
      <section className="rounded-3xl border border-primary-border bg-primary-soft px-6 py-12 text-center sm:px-10">
        <BadgeCheck className="mx-auto size-8 text-primary" aria-hidden />
        <h2 className="mt-4 text-2xl font-semibold tracking-tight sm:text-3xl">Tu próxima consulta, en dos minutos</h2>
        <p className="mx-auto mt-3 max-w-lg text-muted">Sin llamadas, sin esperar a que te contesten.</p>
        <Link href="/medicos" className={buttonClasses({ className: "mt-6 h-12 px-6 text-base" })}>
          Buscar médico
        </Link>
      </section>
    </div>
  );
}
