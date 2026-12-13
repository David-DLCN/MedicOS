import { ArrowLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { CalendarClock, MapPin, Video } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { BookingForm } from "@/features/booking/booking-form";
import { getBookingFormStamp, getNow, getPublicDoctor } from "@/lib/data/repository";
import { toISODate } from "@/lib/domain/dates";
import { TimeZoneNote } from "@/components/ui/time-zone-note";
import { capitalize, formatDate, formatMoney, formatTime } from "@/lib/format";

export const metadata: Metadata = { title: "Confirma tu cita", robots: { index: false } };

/** The form stamp is signed per request: never prerender or cache this page. */
export const dynamic = "force-dynamic";

type Params = Promise<{ slug: string }>;
type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** Last step: the patient's data. The time was chosen on the doctor's page. */
export default async function BookPage({ params, searchParams }: { params: Params; searchParams: SearchParams }) {
  const { slug } = await params;
  const query = await searchParams;
  const doctor = await getPublicDoctor(slug);
  if (!doctor) notFound();

  const typeId = typeof query.tipo === "string" ? query.tipo : "";
  const startsAt = typeof query.inicio === "string" ? query.inicio : "";
  const type = doctor.consultationTypes.find((t) => t.id === typeId);
  const timeZone = doctor.clinic.timeZone;
  const starts = new Date(startsAt);
  if (!doctor.published || !type || Number.isNaN(starts.getTime())) redirect(`/medicos/${doctor.slug}`);

  const stamp = await getBookingFormStamp(doctor.slug);
  if (stamp === null) redirect(`/medicos/${doctor.slug}`);

  const name = `${doctor.title} ${doctor.fullName}`;

  return (
    <div className="mx-auto max-w-2xl">
      <Link
        href={`/medicos/${doctor.slug}?tipo=${encodeURIComponent(type.id)}`}
        className="-ml-2 inline-flex h-10 items-center gap-1.5 rounded-lg px-2 text-sm font-medium text-primary hover:underline"
      >
        <ArrowLeft className="size-4" aria-hidden /> Cambiar horario
      </Link>
      <h1 className="mt-1 text-2xl font-semibold tracking-tight">Confirma tu cita</h1>

      <Card className="mt-4">
        <CardContent className="space-y-2 pt-5 text-sm">
          <p className="text-base font-semibold">
            {type.name} con {name}
          </p>
          <p className="flex items-center gap-2">
            <CalendarClock className="size-4 shrink-0 text-primary" aria-hidden />
            <span>
              {capitalize(formatDate(starts, "long", timeZone))} ·{" "}
              <span className="tabular font-medium">{formatTime(starts, timeZone)}</span> ({type.durationMinutes} min)
              <TimeZoneNote timeZone={timeZone} block />
            </span>
          </p>
          <p className="flex items-start gap-2 text-muted">
            {type.modality === "video" ? (
              <>
                <Video className="mt-0.5 size-4 shrink-0" aria-hidden /> Por videollamada: el consultorio te enviará el
                enlace.
              </>
            ) : (
              <>
                <MapPin className="mt-0.5 size-4 shrink-0" aria-hidden />
                {[doctor.clinic.name, doctor.clinic.address || doctor.clinic.city].join(" · ")}
              </>
            )}
          </p>
          <p className="flex items-baseline justify-between border-t border-border pt-3">
            <span className="text-muted">Pagas en el consultorio</span>
            <span className="tabular text-base font-semibold">{formatMoney(type.price)}</span>
          </p>
        </CardContent>
      </Card>

      <Card className="mt-4">
        <CardContent className="pt-5">
          <h2 className="mb-4 font-semibold">Tus datos</h2>
          <BookingForm
            slug={doctor.slug}
            typeId={type.id}
            startsAt={starts.toISOString()}
            today={toISODate(getNow(), timeZone)}
            stamp={stamp}
          />
        </CardContent>
      </Card>
    </div>
  );
}
