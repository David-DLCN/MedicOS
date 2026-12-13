"use server";

import { redirect } from "next/navigation";
import { IS_LIVE } from "@/lib/config";
import { isUuid } from "@/lib/data/ids";
import { getNow, getPublicDoctor, listBusyTimes } from "@/lib/data/repository";
import { rateLimitSeconds } from "@/lib/data/supabase/rate-limit";
import { availableDays } from "@/lib/domain/availability";
import { parseBookingInput } from "@/lib/domain/booking-input";
import { addDays } from "@/lib/domain/dates";
import { PRIVACY_NOTICE_VERSION } from "@/lib/domain/privacy";
import { getBookingGuards } from "@/lib/integrations/booking-guards";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { BOOKING_ERRORS, BOOKING_GENERIC_ERROR, bookingErrorOutcome } from "./booking-errors";
import { encodeDemoBooking } from "./demo-token";
import { BOOKING_HONEYPOT_FIELD } from "./form-fields";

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

const NOT_FOUND = "No encontramos esta cita.";

/** Text fields of the form as plain strings (files and repeated keys ignored: first value wins). */
function formStrings(form: FormData): Record<string, string> {
  const raw: Record<string, string> = {};
  for (const [key, value] of form.entries()) {
    if (typeof value === "string" && !Object.hasOwn(raw, key)) raw[key] = value;
  }
  return raw;
}

/**
 * Public booking (ADR 004). The checks that matter live in `book_appointment`; these are the first
 * layer: honeypot, strict input, human check (no-op today), then the database, then phone
 * verification (no-op today) before redirecting to the private link.
 */
export async function bookAppointment(_: BookingFormState, form: FormData): Promise<BookingFormState> {
  const raw = formStrings(form);

  // 1. Honeypot filled: generic answer, no database, no log (ADR 004 §4).
  if ((raw[BOOKING_HONEYPOT_FIELD] ?? "").trim() !== "") return { error: BOOKING_GENERIC_ERROR };

  // 2. Strict input. Birth date against the UTC day (never earlier than the clinic's); SQL decides
  //    with the clinic's own zone.
  const now = getNow();
  const parsed = parseBookingInput(raw, now.toISOString().slice(0, 10));
  if (!parsed.ok) {
    if ("slot" in parsed) return { error: "Elige un horario.", slotTaken: true };
    const fields: Record<string, string> = {};
    for (const [key, message] of Object.entries(parsed.fields)) if (message) fields[key] = message;
    return { error: "Revisa los datos marcados.", fields };
  }
  const input = parsed.value;

  // 3. Human check (no-op until T-028).
  const guards = getBookingGuards();
  const { formField } = guards.humanCheck;
  const human = await guards.humanCheck.verify(formField ? (raw[formField] ?? null) : null);
  if (!human.ok) {
    if (human.reason === "unavailable") console.error("[booking] human check unavailable");
    return { error: BOOKING_GENERIC_ERROR };
  }

  // 4. Book.
  let token: string;
  if (IS_LIVE) {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("book_appointment", {
      p_slug: input.slug,
      p_consultation_type_id: input.typeId,
      p_starts_at: input.startsAt,
      p_first_name: input.firstName,
      p_last_name: input.lastName,
      p_date_of_birth: input.birthDate,
      p_phone: input.phone,
      p_email: input.email,
      p_privacy_consent: true, // parseBookingInput requires consent "on"
      p_form_stamp: input.stamp,
      // Version of the notice this app shows (ADR 005 §1); never taken from the form.
      p_privacy_notice_version: PRIVACY_NOTICE_VERSION,
    });
    if (error) {
      // 5. Expected codes (ADR 004 §5) are not logged; only unknown errors are.
      const outcome = bookingErrorOutcome(error);
      // Code and message only (no details/hint): no personal data in the log.
      if (outcome.log) console.error("[booking] Supabase error:", error.code, error.message);
      return { error: outcome.message, slotTaken: outcome.slotTaken };
    }
    if (typeof data !== "string" || !isUuid(data)) {
      console.error("[booking] book_appointment returned no token");
      return { error: BOOKING_GENERIC_ERROR };
    }
    token = data;
  } else {
    // Demo: nothing is stored and the stamp is not checked, but the same rules apply to the chosen time.
    const doctor = await getPublicDoctor(input.slug);
    const type = doctor?.consultationTypes.find((t) => t.id === input.typeId);
    if (!doctor || !type) return { error: BOOKING_ERRORS.type_not_found };
    const starts = new Date(input.startsAt);
    // Same clinic calendar the widget used to offer the slot.
    const timeZone = doctor.clinic.timeZone;
    const busy = await listBusyTimes(input.slug, { from: now, to: addDays(now, doctor.horizonDays + 1, timeZone) });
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
    token = encodeDemoBooking({ slug: input.slug, typeId: input.typeId, startsAt: input.startsAt, firstName: input.firstName });
  }

  // 6. Phone verification (no-op until T-029). The booking is already stored: a failure here must
  //    not hide the private link from the patient.
  try {
    await guards.phoneVerifier.start({ bookingToken: token, phone: input.phone });
  } catch {
    // No error details: a provider message could carry the phone number.
    console.error("[booking] phone verification failed to start:", guards.phoneVerifier.provider);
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
