"use server";

import { redirect } from "next/navigation";
import { IS_LIVE } from "@/lib/config";
import { isUuid } from "@/lib/data/ids";
import { getNow, getPublicDoctor, listBusyTimes } from "@/lib/data/repository";
import { rateLimitSeconds } from "@/lib/data/supabase/rate-limit";
import { availableDays } from "@/lib/domain/availability";
import { addDays } from "@/lib/domain/dates";
import { toE164Mx } from "@/lib/domain/phone";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { encodeDemoBooking } from "./demo-token";

export interface BookingFormState {
  error?: string;
  fields?: Record<string, string>;
  /** The chosen time was taken meanwhile: send the patient back to pick another. */
  slotTaken?: boolean;
}

export interface CancelState {
  error?: string;
  message?: string;
}

/** Codes raised by book_appointment (supabase/migrations/20261201000000_online_booking.sql). */
const NOT_FOUND = "No encontramos esta cita.";

const BOOKING_ERRORS: Record<string, string> = {
  consent_required: "Para agendar necesitas aceptar el aviso de privacidad.",
  doctor_not_found: "Este médico ya no recibe reservas en línea.",
  type_not_found: "Esa consulta ya no está disponible. Elige otra.",
  invalid_name: "Escribe tu nombre y tus apellidos.",
  invalid_phone: "Escribe un celular de 10 dígitos.",
  invalid_email: "Ese correo no es válido.",
  invalid_birth_date: "Revisa tu fecha de nacimiento.",
  too_soon: "Ese horario ya no se puede reservar en línea. Elige otro.",
  too_far: "Ese horario todavía no está abierto. Elige una fecha más cercana.",
  outside_hours: "Ese horario está fuera de la agenda del médico. Elige otro.",
  slot_taken: "Alguien acaba de reservar ese horario. Elige otro.",
  too_many_bookings: "Ya tienes 3 citas pendientes con este médico. Cancela alguna o llama al consultorio.",
};

const SLOT_CODES = new Set(["slot_taken", "too_soon", "too_far", "outside_hours"]);

function read(form: FormData) {
  return (key: string) => String(form.get(key) ?? "").trim();
}

function validBirthDate(value: string, now: Date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value) && value >= "1900-01-01" && date <= now;
}

export async function bookAppointment(_: BookingFormState, form: FormData): Promise<BookingFormState> {
  const value = read(form);
  const slug = value("slug");
  const typeId = value("typeId");
  const startsAt = value("startsAt");
  const firstName = value("firstName");
  const lastName = value("lastName");
  const birthDate = value("birthDate");
  const phone = toE164Mx(value("phone"));
  const email = value("email").toLowerCase();
  const consent = form.get("consent") === "on";

  const fields: Record<string, string> = {};
  if (firstName.length < 2) fields.firstName = "Escribe tu nombre.";
  if (lastName.length < 2) fields.lastName = "Escribe tus apellidos.";
  if (!validBirthDate(birthDate, new Date())) fields.birthDate = "Revisa tu fecha de nacimiento.";
  if (!phone) fields.phone = "Escribe un celular de 10 dígitos.";
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) fields.email = "Ese correo no es válido.";
  if (!consent) fields.consent = "Necesitamos tu autorización para agendar.";
  if (Object.keys(fields).length > 0) return { error: "Revisa los datos marcados.", fields };
  if (Number.isNaN(Date.parse(startsAt))) return { error: "Elige un horario.", slotTaken: true };

  let token: string;
  if (IS_LIVE) {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("book_appointment", {
      p_slug: slug,
      p_consultation_type_id: typeId,
      p_starts_at: new Date(startsAt).toISOString(),
      p_first_name: firstName,
      p_last_name: lastName,
      p_date_of_birth: birthDate,
      p_phone: phone,
      p_email: email,
      p_privacy_consent: consent,
    });
    if (error) {
      const code = error.message.trim();
      if (!BOOKING_ERRORS[code]) console.error("[booking] Supabase error:", error.message);
      return {
        error: BOOKING_ERRORS[code] ?? "No pudimos agendar tu cita. Intenta de nuevo en un momento.",
        slotTaken: SLOT_CODES.has(code),
      };
    }
    token = String(data);
  } else {
    // Demo: nothing is stored, but the same rules apply to the chosen time.
    const doctor = await getPublicDoctor(slug);
    const type = doctor?.consultationTypes.find((t) => t.id === typeId);
    if (!doctor || !type) return { error: BOOKING_ERRORS.type_not_found };
    const now = getNow();
    const starts = new Date(startsAt);
    // Same clinic calendar the widget used to offer the slot.
    const timeZone = doctor.clinic.timeZone;
    const busy = await listBusyTimes(slug, { from: now, to: addDays(now, doctor.horizonDays + 1, timeZone) });
    const [day] = availableDays({
      schedule: doctor.schedule,
      durationMinutes: type.durationMinutes,
      busy,
      now,
      noticeMinutes: doctor.noticeMinutes,
      horizonDays: doctor.horizonDays,
      from: starts,
      days: 1,
      timeZone,
    });
    if (!day?.slots.some((slot) => slot.getTime() === starts.getTime())) {
      return { error: BOOKING_ERRORS.slot_taken, slotTaken: true };
    }
    token = encodeDemoBooking({ slug, typeId, startsAt: starts.toISOString(), firstName });
  }
  redirect(`/cita/${token}?nueva=1`);
}

export async function cancelBooking(_: CancelState, form: FormData): Promise<CancelState> {
  const token = String(form.get("token") ?? "");
  if (!IS_LIVE) return { message: "Es una demostración: la cita no se guardó, así que no hay nada que cancelar." };
  // Malformed token: same answer as an unknown one, without touching the database (no log noise).
  if (!isUuid(token)) return { error: NOT_FOUND };

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("cancel_booking", { p_token: token });
  if (error) {
    // Too many requests on this link (ADR 003): expected, not logged.
    if (rateLimitSeconds(error) !== null) {
      return { error: "Demasiados intentos con este enlace. Espera unos minutos e intenta de nuevo." };
    }
    console.error("[booking] cancel error:", error.message);
    return { error: "No pudimos cancelar. Intenta de nuevo o llama al consultorio." };
  }
  switch (data) {
    case "cancelled":
    case "already_cancelled":
      redirect(`/cita/${token}`);
    case "too_late":
      return { error: "Ya no se puede cancelar en línea. Llama al consultorio." };
    default:
      return { error: NOT_FOUND };
  }
}
