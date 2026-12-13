/**
 * Patient-facing messages for the errors raised by `book_appointment`
 * (supabase/migrations/20261210000000_privacy_consents.sql, which keeps the codes of
 * 20261209000000_booking_abuse_guards.sql and adds `notice_version_invalid`; ADR 004 §5, ADR 005).
 * Pure, so it can be tested.
 * Expected codes are not logged on the server; only unknown errors are.
 */
import { rateLimitSeconds } from "@/lib/data/supabase/rate-limit";

/** Generic answer: unknown errors, honeypot filled, failed human check. */
export const BOOKING_GENERIC_ERROR = "No pudimos agendar tu cita. Intenta de nuevo en un momento.";

/** Per-contact caps (ADR 004 §3). */
const BOOKING_CONTACT_LIMIT_ERROR = "No pudimos agendar esta cita en línea. Llama al consultorio para agendar.";

export const BOOKING_ERRORS: Readonly<Record<string, string>> = {
  consent_required: "Para agendar necesitas aceptar el aviso de privacidad.",
  // The notice changed since the page was loaded (ADR 005 §1). Not a slot problem; not logged.
  notice_version_invalid: "El aviso de privacidad se actualizó. Actualiza la página para revisarlo y confirmar tu cita.",
  doctor_not_found: "Este médico ya no recibe reservas en línea.",
  type_not_found: "Esa consulta ya no está disponible. Elige otra.",
  invalid_name: "Escribe tu nombre y tus apellidos solo con letras.",
  invalid_phone: "Escribe un celular de 10 dígitos.",
  invalid_email: "Ese correo no es válido.",
  invalid_birth_date: "Revisa tu fecha de nacimiento.",
  invalid_time: "Ese horario no está disponible. Elige otro.",
  too_soon: "Ese horario ya no se puede reservar en línea. Elige otro.",
  too_far: "Ese horario todavía no está abierto. Elige una fecha más cercana.",
  outside_hours: "Ese horario está fuera de la agenda del médico. Elige otro.",
  slot_taken: "Alguien acaba de reservar ese horario. Elige otro.",
  form_expired: "Esta página ya expiró. Actualízala para confirmar tu cita.",
  too_fast: "Revisa tus datos y vuelve a confirmar.",
  rate_limited:
    "Este consultorio recibió muchas reservas en poco tiempo. Intenta más tarde o llama al consultorio.",
  // Same text for both caps: the answer does not reveal which one applied.
  too_many_bookings: BOOKING_CONTACT_LIMIT_ERROR,
  too_many_recent_bookings: BOOKING_CONTACT_LIMIT_ERROR,
};

/** Codes that send the patient back to pick another time. */
export const SLOT_CODES: ReadonlySet<string> = new Set(["slot_taken", "too_soon", "too_far", "outside_hours", "invalid_time"]);

export interface BookingErrorOutcome {
  message: string;
  slotTaken: boolean;
  /** Only unexpected errors are written to the server log. */
  log: boolean;
}

/** Translates a `book_appointment` error. `rate_limited` is recognized with `rateLimitSeconds` (ADR 003). */
export function bookingErrorOutcome(error: { message: string; details?: string | null }): BookingErrorOutcome {
  if (rateLimitSeconds(error) !== null) {
    // The wait is not shown: the window can be up to a day and the message already says "más tarde".
    return { message: BOOKING_ERRORS.rate_limited, slotTaken: false, log: false };
  }
  const code = error.message.trim();
  const message = Object.hasOwn(BOOKING_ERRORS, code) ? BOOKING_ERRORS[code] : undefined;
  if (message === undefined) return { message: BOOKING_GENERIC_ERROR, slotTaken: false, log: true };
  return { message, slotTaken: SLOT_CODES.has(code), log: false };
}
