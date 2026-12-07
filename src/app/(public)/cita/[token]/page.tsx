import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CalendarClock, CalendarPlus, CheckCircle2, MapPin, Video, XCircle } from "lucide-react";
import { buttonClasses } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { CopyLinkButton } from "@/components/ui/copy-link-button";
import { CancelBooking } from "@/features/booking/cancel-booking";
import { LinkPaused } from "@/features/public-links/link-paused";
import { IS_DEMO_DATA } from "@/lib/config";
import { fullAddress } from "@/lib/domain/booking";
import { getBooking, getNow } from "@/lib/data/repository";
import { TimeZoneNote } from "@/components/ui/time-zone-note";
import { capitalize, formatDate, formatMoney, formatTime } from "@/lib/format";

export const metadata: Metadata = { title: "Tu cita", robots: { index: false } };

type Params = Promise<{ token: string }>;
type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** The patient's private appointment link: details, add to calendar, directions, cancel. */
export default async function BookingPage({ params, searchParams }: { params: Params; searchParams: SearchParams }) {
  const { token } = await params;
  const isNew = (await searchParams).nueva === "1";
  const result = await getBooking(token);
  if (result.status === "not_found") notFound();
  if (result.status === "rate_limited") return <LinkPaused />;
  const booking = result.value;

  const now = getNow();
  const timeZone = booking.clinic.timeZone;
  const starts = new Date(booking.startsAt);
  const doctor = `${booking.doctor.title} ${booking.doctor.fullName}`;
  const cancelled = booking.status === "cancelled";
  const upcoming = !cancelled && starts.getTime() > now.getTime();
  const canCancel = upcoming && Date.parse(booking.cancelUntil) > now.getTime();
  const where = fullAddress(booking.clinic.address, booking.clinic.city);
  const path = `/cita/${token}`;

  return (
    <div className="mx-auto max-w-xl">
      {cancelled ? (
        <div className="flex items-start gap-3">
          <XCircle className="mt-1 size-6 shrink-0 text-muted" aria-hidden />
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">Cita cancelada</h1>
            <p className="mt-1 text-muted">El horario quedó libre. Puedes agendar otra cuando quieras.</p>
          </div>
        </div>
      ) : (
        <div className="flex items-start gap-3">
          <CheckCircle2 className="mt-1 size-6 shrink-0 text-primary" aria-hidden />
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">
              {isNew
                ? `¡Listo, ${booking.patientFirstName}! Tu cita está agendada`
                : `Tu cita, ${booking.patientFirstName}`}
            </h1>
            <p className="mt-1 text-muted">
              {booking.status === "confirmed"
                ? "Confirmada por el consultorio."
                : "Llega 10 minutos antes. Si no puedes asistir, cancélala aquí para liberar el horario."}
            </p>
          </div>
        </div>
      )}

      {IS_DEMO_DATA ? (
        <p className="mt-4 rounded-lg bg-info-soft px-3 py-2 text-sm text-info">
          Es una demostración: esta cita no se guardó y nadie recibió tus datos.
        </p>
      ) : null}

      <Card className="mt-5">
        <CardContent className="space-y-3 pt-5 text-sm">
          <div>
            <p className="text-base font-semibold">{booking.consultationName}</p>
            <p className="text-muted">
              {doctor} · {booking.doctor.specialty}
            </p>
          </div>
          <p className="flex items-center gap-2">
            <CalendarClock className="size-4 shrink-0 text-primary" aria-hidden />
            <span className={cancelled ? "text-muted line-through" : undefined}>
              {capitalize(formatDate(starts, "long", timeZone))} ·{" "}
              <span className="tabular font-medium">{formatTime(starts, timeZone)}</span>
              <TimeZoneNote timeZone={timeZone} block />
            </span>
          </p>
          <p className="flex items-start gap-2 text-muted">
            {booking.modality === "video" ? (
              <>
                <Video className="mt-0.5 size-4 shrink-0" aria-hidden /> Videollamada: el consultorio te enviará el
                enlace.
              </>
            ) : (
              <>
                <MapPin className="mt-0.5 size-4 shrink-0" aria-hidden />
                <span>
                  {booking.clinic.name} · {where}
                </span>
              </>
            )}
          </p>
          <p className="flex items-baseline justify-between border-t border-border pt-3">
            <span className="text-muted">Pagas en el consultorio</span>
            <span className="tabular font-semibold">{formatMoney(booking.price)}</span>
          </p>
        </CardContent>
      </Card>

      {upcoming ? (
        <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
          <a href={`${path}/calendario`} className={buttonClasses({ className: "h-11" })}>
            <CalendarPlus className="size-4" aria-hidden /> Agregar a mi calendario
          </a>
          {booking.modality === "in_person" && booking.clinic.address ? (
            <a
              href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(where)}`}
              target="_blank"
              rel="noreferrer"
              className={buttonClasses({ variant: "secondary", className: "h-11" })}
            >
              <MapPin className="size-4" aria-hidden /> Cómo llegar
            </a>
          ) : null}
        </div>
      ) : null}

      {!cancelled ? (
        <section className="mt-6 rounded-xl border border-border bg-surface p-4 text-sm">
          <h2 className="font-semibold">Guarda este enlace</h2>
          <p className="mt-1 text-muted">Con él puedes volver a ver o cancelar tu cita. No lo compartas.</p>
          <div className="mt-3">
            <CopyLinkButton path={path} label="Copiar enlace de mi cita" />
          </div>
        </section>
      ) : null}

      <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
        <Link href={`/medicos/${booking.doctor.slug}`} className="text-sm text-primary hover:underline">
          {cancelled ? "Agendar otra cita" : `Ver página de ${doctor}`}
        </Link>
        {canCancel ? <CancelBooking token={token} /> : null}
      </div>
      {upcoming && !canCancel ? (
        <p className="mt-2 text-right text-xs text-muted">Para cancelar a estas alturas, llama al consultorio.</p>
      ) : upcoming ? (
        <p className="mt-2 text-right text-xs text-muted">
          Puedes cancelar en línea hasta el {formatDate(booking.cancelUntil, "short", timeZone)} a las{" "}
          {formatTime(booking.cancelUntil, timeZone)}.
        </p>
      ) : null}
    </div>
  );
}
