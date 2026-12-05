import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { BadgeCheck, Clock, MapPin } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { BookingWidget } from "@/features/booking/booking-widget";
import { ScheduleSummary } from "@/features/booking/schedule-summary";
import { getNow, getPublicDoctor, listBusyTimes } from "@/lib/data/repository";
import { addDays } from "@/lib/domain/dates";
import { fullAddress } from "@/lib/domain/booking";
import { JsonLd } from "@/components/seo/json-ld";
import { directoryPath } from "@/lib/seo/directory";
import { breadcrumbJsonLd, physicianJsonLd } from "@/lib/seo/structured-data";

type Params = Promise<{ slug: string }>;
type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const doctor = await getPublicDoctor((await params).slug);
  if (!doctor) return { title: "Médico no encontrado" };
  const name = `${doctor.title} ${doctor.fullName}`;
  return {
    title: `${name} · ${doctor.specialty} en ${doctor.clinic.city}`,
    description: doctor.bio.slice(0, 160) || `Agenda en línea con ${name}, ${doctor.specialty}.`,
    robots: doctor.published ? undefined : { index: false },
    alternates: { canonical: `/medicos/${doctor.slug}` },
    openGraph: { type: "profile", title: name, url: `/medicos/${doctor.slug}` },
  };
}

function mapsUrl(address: string) {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`;
}

/** The doctor's public page: who they are, prices, where, and free times to book. */
export default async function DoctorPublicPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: SearchParams;
}) {
  const { slug } = await params;
  const query = await searchParams;
  const doctor = await getPublicDoctor(slug);
  if (!doctor) notFound();

  const now = getNow();
  const busy = await listBusyTimes(doctor.slug, { from: now, to: addDays(now, doctor.horizonDays + 2, doctor.clinic.timeZone) });
  const name = `${doctor.title} ${doctor.fullName}`;
  const license = /^\d{7,8}$/.test(doctor.licenseNumber) ? doctor.licenseNumber : null;
  const where = fullAddress(doctor.clinic.address, doctor.clinic.city);

  return (
    <>
      {doctor.published ? (
        <JsonLd
          data={[
            physicianJsonLd(doctor),
            breadcrumbJsonLd([
              { name: "Inicio", path: "/" },
              { name: doctor.specialty, path: directoryPath({ specialty: doctor.specialty }) },
              { name, path: `/medicos/${doctor.slug}` },
            ]),
          ]}
        />
      ) : null}
      {doctor.published ? null : (
        <p className="mb-4 rounded-lg bg-info-soft px-4 py-3 text-sm text-info">
          Vista previa: solo tú ves esta página. Publícala en Ajustes → Página web.
        </p>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-5">
        <div className="space-y-6 lg:col-span-2">
          <section>
            <div className="flex items-center gap-4">
              <Avatar name={doctor.fullName} size="lg" />
              <div className="min-w-0">
                <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">{name}</h1>
                <p className="text-muted">{doctor.specialty}</p>
              </div>
            </div>
            {license ? (
              <p className="mt-3 flex items-center gap-1.5 text-sm text-muted">
                <BadgeCheck className="size-4 shrink-0 text-primary" aria-hidden />
                Cédula profesional {license}
              </p>
            ) : null}
            {doctor.bio ? <p className="mt-4 text-sm leading-relaxed whitespace-pre-line">{doctor.bio}</p> : null}
          </section>

          <Card>
            <CardHeader title="Dónde atiende" />
            <CardContent className="space-y-3 text-sm">
              <p className="font-medium">{doctor.clinic.name}</p>
              <p className="flex items-start gap-1.5 text-muted">
                <MapPin className="mt-0.5 size-4 shrink-0" aria-hidden />
                <span>
                  {where}
                  {doctor.clinic.address ? (
                    <>
                      {" · "}
                      <a
                        href={mapsUrl(where)}
                        target="_blank"
                        rel="noreferrer"
                        className="text-primary hover:underline"
                      >
                        Cómo llegar
                      </a>
                    </>
                  ) : null}
                </span>
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader title="Horario" action={<Clock className="size-4 text-subtle" aria-hidden />} />
            <CardContent>
              <ScheduleSummary schedule={doctor.schedule} />
            </CardContent>
          </Card>
        </div>

        <Card className="self-start lg:col-span-3">
          <CardHeader
            title="Agenda tu cita"
            description="Precio final por consulta. Pagas en el consultorio, sin cargos ocultos."
          />
          <CardContent>
            <BookingWidget
              slug={doctor.slug}
              types={doctor.consultationTypes}
              schedule={doctor.schedule}
              noticeMinutes={doctor.noticeMinutes}
              horizonDays={doctor.horizonDays}
              busy={busy}
              now={now.toISOString()}
              initialTypeId={typeof query.tipo === "string" ? query.tipo : undefined}
              timeZone={doctor.clinic.timeZone}
              bookable={doctor.published}
            />
          </CardContent>
        </Card>
      </div>
    </>
  );
}
