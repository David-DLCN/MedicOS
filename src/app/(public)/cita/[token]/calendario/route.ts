import { NextResponse } from "next/server";
import { getBooking } from "@/lib/data/repository";
import { eventIcs } from "@/lib/calendar/ics-export";

// Tiempo máximo de la función: ver docs/equipo/decisiones/007-proteccion-en-el-borde.md
export const maxDuration = 15;

/** Downloads the appointment as an .ics file (Google, Apple and Outlook calendars). */
export async function GET(_: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const result = await getBooking(token);
  if (result.status === "rate_limited") {
    return new NextResponse("Demasiadas solicitudes. Intenta de nuevo en unos minutos.", {
      status: 429,
      headers: {
        "Retry-After": String(result.retryAfterSeconds),
        "Cache-Control": "no-store",
        "Content-Type": "text/plain; charset=utf-8",
      },
    });
  }
  const booking = result.status === "ok" ? result.value : null;
  if (!booking || booking.status === "cancelled") return new NextResponse("No encontrado", { status: 404 });

  const doctor = `${booking.doctor.title} ${booking.doctor.fullName}`;
  const location =
    booking.modality === "video"
      ? "Videollamada"
      : [booking.clinic.name, booking.clinic.address || booking.clinic.city].join(", ");
  const body = eventIcs({
    uid: `${token.slice(0, 64)}@medicos`,
    start: new Date(booking.startsAt),
    end: new Date(booking.endsAt),
    title: `${booking.consultationName} · ${doctor}`,
    location,
    description: `Tu cita con ${doctor} (${booking.doctor.specialty}).`,
    now: new Date(),
  });
  return new NextResponse(body, {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": 'attachment; filename="cita.ics"',
      "Cache-Control": "private, no-store",
    },
  });
}
