/**
 * Names of the booking form fields added by ADR 004. Shared by the server action and the form
 * (`booking-form.tsx`). Pure, no server-only: a "use server" file can only export async functions.
 */

/** Hidden input with the signed form stamp from `getBookingFormStamp` (read by `parseBookingInput`). */
export const BOOKING_STAMP_FIELD = "stamp";

/**
 * Honeypot (ADR 004 §4): a text input hidden from view and from keyboard navigation. People leave it
 * empty; simple bots fill it. Uncommon name so browser autofill does not touch it.
 */
export const BOOKING_HONEYPOT_FIELD = "mc_referencia_extra";
