/**
 * Strict validation of the public booking form (ADR 004, section 2). Pure: no network, no database.
 * The same rules are repeated in SQL (`book_appointment`); both sides share one table of cases.
 * The rule that needs the doctor's schedule (time grid, `slotStep`) lives in SQL and in the
 * widget; here the time only has to be a real instant without seconds.
 */

import { isValidSlug } from "./booking";
import { isUuid } from "./ids";
import { toE164Mx } from "./phone";
import type { ID, ISODate, ISODateTime } from "./types";

/** Mirror of the SQL limits. Only for texts: never use it to decide anything. */
export const BOOKING_LIMITS = {
  activePerContact: 3,
  recentPerPhone: 5, // 24 h, any status
  doctorPerHour: 20,
  doctorPerDay: 60,
  minFillSeconds: 3,
  stampMaxHours: 12,
} as const;

export type BookingField = "firstName" | "lastName" | "birthDate" | "phone" | "email" | "consent";

export interface BookingInput {
  slug: string;
  typeId: ID;
  startsAt: ISODateTime; // toISOString(), no seconds
  firstName: string; // normalized
  lastName: string;
  birthDate: ISODate;
  phone: string; // E.164
  email: string; // "" or lowercase
  stamp: string;
}

export type BookingInputResult =
  | { ok: true; value: BookingInput }
  | { ok: false; fields: Partial<Record<BookingField, string>> } // patient data
  | { ok: false; slot: true }; // malformed time, slug or type: pick again

const MAX_AGE_YEARS = 120;
const MAX_STAMP_LENGTH = 100;

/** NFC, runs of spaces to one, no leading/trailing spaces. Other whitespace is kept (and then rejected). */
export function normalizePersonName(value: string): string {
  return value.normalize("NFC").replace(/ {2,}/g, " ").replace(/^ +| +$/g, "");
}

// Latin letters: A-Z, Latin-1 (U+00C0-00D6, 00D8-00F6, 00F8-00FF) and Latin Extended-A (U+0100-017F).
const LETTER = "A-Za-z\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u00FF\\u0100-\\u017F";
const PERSON_NAME = new RegExp(`^[${LETTER}][${LETTER} '\\u2019.-]*$`);

/** Validates an already normalized name: 2-80 characters, starts with a letter, Latin alphabet only. */
export function isValidPersonName(value: string): boolean {
  return value.length >= 2 && value.length <= 80 && PERSON_NAME.test(value);
}

/** Lowercase address: <=254, local part <=64 of [a-z0-9._%+-], domain with a dot and [a-z0-9-] labels. */
export function isValidBookingEmail(value: string): boolean {
  if (value.length > 254) return false;
  const at = value.indexOf("@");
  if (at < 1 || at !== value.lastIndexOf("@")) return false;
  const local = value.slice(0, at);
  const domain = value.slice(at + 1);
  if (local.length > 64 || !/^[a-z0-9._%+-]+$/.test(local)) return false;
  const labels = domain.split(".");
  return labels.length >= 2 && labels.every((label) => /^[a-z0-9-]+$/.test(label));
}

/** "+52" and 10 digits, first one not 0, not ten equal digits. */
export function isPlausibleMxPhone(e164: string): boolean {
  const match = /^\+52([1-9]\d{9})$/.exec(e164);
  return match !== null && !/^(\d)\1{9}$/.test(match[1] ?? "");
}

function parseCalendarDay(value: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const time = Date.parse(`${value}T00:00:00Z`);
  if (Number.isNaN(time) || new Date(time).toISOString().slice(0, 10) !== value) return null;
  return time;
}

/** Same day `years` earlier; Feb 29 falls to Feb 28 when that year is not leap. */
function yearsBefore(day: ISODate, years: number): number | null {
  const time = parseCalendarDay(day);
  if (time === null) return null;
  const d = new Date(time);
  const target = new Date(Date.UTC(d.getUTCFullYear() - years, d.getUTCMonth(), d.getUTCDate()));
  if (target.getUTCMonth() !== d.getUTCMonth()) target.setTime(Date.UTC(d.getUTCFullYear() - years, d.getUTCMonth(), 0));
  return target.getTime();
}

/** Real YYYY-MM-DD, not after `todayIso`, at most 120 years before it. */
function isValidBirthDate(value: string, todayIso: ISODate): boolean {
  const time = parseCalendarDay(value);
  const today = parseCalendarDay(todayIso);
  const oldest = yearsBefore(todayIso, MAX_AGE_YEARS);
  return time !== null && today !== null && oldest !== null && time <= today && time >= oldest;
}

/** A real instant with no seconds or milliseconds; returns it as UTC ISO, or null. */
function parseStartsAt(value: string): ISODateTime | null {
  const time = Date.parse(value);
  if (Number.isNaN(time) || time % 60_000 !== 0) return null;
  return new Date(time).toISOString();
}

export type PersonField = "firstName" | "lastName" | "birthDate" | "phone" | "email";
export type PersonFieldProblem = "missing" | "invalid";

export interface PersonFields {
  firstName: string; // normalized
  lastName: string;
  birthDate: ISODate;
  phone: string; // E.164
  email: string; // "" or lowercase
}

/**
 * Shared core of the public booking and the manual patient creation (T-032): normalizes and
 * validates the person's data, without texts (each form words its own messages). `todayIso`: last
 * allowed birth date; SQL decides again with the clinic's own zone.
 */
export function parsePersonFields(
  raw: Record<string, string>,
  todayIso: ISODate,
): { ok: true; value: PersonFields } | { ok: false; problems: Partial<Record<PersonField, PersonFieldProblem>> } {
  const get = (key: string) => raw[key] ?? "";

  const firstName = normalizePersonName(get("firstName"));
  const lastName = normalizePersonName(get("lastName"));
  const birthDate = get("birthDate").trim();
  const rawPhone = get("phone").trim();
  const phone = toE164Mx(rawPhone);
  const email = get("email").trim().toLowerCase();

  const problems: Partial<Record<PersonField, PersonFieldProblem>> = {};
  if (firstName.length < 2) problems.firstName = "missing";
  else if (!isValidPersonName(firstName)) problems.firstName = "invalid";
  if (lastName.length < 2) problems.lastName = "missing";
  else if (!isValidPersonName(lastName)) problems.lastName = "invalid";
  if (!isValidBirthDate(birthDate, todayIso)) problems.birthDate = birthDate === "" ? "missing" : "invalid";
  if (!phone || !isPlausibleMxPhone(phone)) problems.phone = rawPhone === "" ? "missing" : "invalid";
  if (email && !isValidBookingEmail(email)) problems.email = "invalid";
  if (Object.keys(problems).length > 0 || !phone) return { ok: false, problems };

  return { ok: true, value: { firstName, lastName, birthDate, phone, email } };
}

const BOOKING_PERSON_TEXTS: Record<PersonField, Record<PersonFieldProblem, string>> = {
  firstName: { missing: "Escribe tu nombre.", invalid: "Usa solo letras en tu nombre." },
  lastName: { missing: "Escribe tus apellidos.", invalid: "Usa solo letras en tus apellidos." },
  birthDate: { missing: "Revisa tu fecha de nacimiento.", invalid: "Revisa tu fecha de nacimiento." },
  phone: { missing: "Escribe un celular de 10 dígitos.", invalid: "Escribe un celular de 10 dígitos." },
  email: { missing: "Ese correo no es válido.", invalid: "Ese correo no es válido." },
};

/**
 * Reads the raw form (already `FormData` turned into strings). `todayIso`: last allowed birth
 * date (the action passes the UTC day, never earlier than the clinic's; SQL decides with the
 * clinic's own zone).
 */
export function parseBookingInput(raw: Record<string, string>, todayIso: ISODate): BookingInputResult {
  const get = (key: string) => raw[key] ?? "";

  const slug = get("slug").trim();
  const typeId = get("typeId").trim();
  const startsAt = parseStartsAt(get("startsAt").trim());
  if (!isValidSlug(slug) || !isUuid(typeId) || startsAt === null) return { ok: false, slot: true };

  const person = parsePersonFields(raw, todayIso);
  const fields: Partial<Record<BookingField, string>> = {};
  if (!person.ok) {
    for (const [field, problem] of Object.entries(person.problems) as [PersonField, PersonFieldProblem][]) {
      fields[field] = BOOKING_PERSON_TEXTS[field][problem];
    }
  }
  if (get("consent") !== "on") fields.consent = "Necesitamos tu autorización para agendar.";
  if (!person.ok || Object.keys(fields).length > 0) return { ok: false, fields };

  const stamp = get("stamp").trim().slice(0, MAX_STAMP_LENGTH);
  const { firstName, lastName, birthDate, phone, email } = person.value;
  return { ok: true, value: { slug, typeId, startsAt, firstName, lastName, birthDate, phone, email, stamp } };
}

