/**
 * Manual patient creation from the doctor's panel (T-032). Pure: no network, no database.
 * Same rules as the public booking (`parsePersonFields`); SQL repeats them in `create_patient`.
 */

import { parsePersonFields, type PersonField, type PersonFieldProblem, type PersonFields } from "./booking-input";
import { phoneDigits } from "./phone";
import type { ISODate, Patient } from "./types";

export type NewPatientInput = PersonFields;

/** Mirror of the SQL limit: at most this many probable duplicates are returned. */
export const MAX_DUPLICATE_CANDIDATES = 20;

/** Texts for the doctor (the booking form speaks to the patient). */
const NEW_PATIENT_TEXTS: Record<PersonField, Record<PersonFieldProblem, string>> = {
  firstName: { missing: "Escribe el nombre.", invalid: "Usa solo letras en el nombre." },
  lastName: { missing: "Escribe los apellidos.", invalid: "Usa solo letras en los apellidos." },
  birthDate: { missing: "Escribe la fecha de nacimiento.", invalid: "Revisa la fecha de nacimiento." },
  phone: { missing: "Escribe el celular.", invalid: "Escribe un celular de 10 dígitos." },
  email: { missing: "Ese correo no es válido.", invalid: "Ese correo no es válido." },
};

/** Texts for a field the database rejected (it only happens if app and database rules drift apart). */
const DATABASE_ERROR_FIELDS: Record<string, Partial<Record<PersonField, string>>> = {
  invalid_name: { firstName: "Revisa el nombre.", lastName: "Revisa los apellidos." },
  invalid_phone: { phone: NEW_PATIENT_TEXTS.phone.invalid },
  invalid_email: { email: NEW_PATIENT_TEXTS.email.invalid },
  invalid_birth_date: { birthDate: NEW_PATIENT_TEXTS.birthDate.invalid },
};

/** Fields to mark for an `invalid_*` code of `create_patient`; null for any other code. */
export function createPatientErrorFields(code: string): Partial<Record<PersonField, string>> | null {
  return Object.hasOwn(DATABASE_ERROR_FIELDS, code) ? { ...DATABASE_ERROR_FIELDS[code] } : null;
}

/**
 * Reads the raw form (already strings). `todayIso`: last allowed birth date (the action passes
 * the UTC day; SQL decides with the clinic's own zone). Ignores every other key.
 */
export function parseNewPatientInput(
  raw: Record<string, string>,
  todayIso: ISODate,
): { ok: true; value: NewPatientInput } | { ok: false; fields: Partial<Record<PersonField, string>> } {
  const parsed = parsePersonFields(raw, todayIso);
  if (parsed.ok) return { ok: true, value: parsed.value };
  const fields: Partial<Record<PersonField, string>> = {};
  for (const [field, problem] of Object.entries(parsed.problems) as [PersonField, PersonFieldProblem][]) {
    fields[field] = NEW_PATIENT_TEXTS[field][problem];
  }
  return { ok: false, fields };
}

/** Last 10 digits, as SQL compares them (`right(regexp_replace(phone, '[^0-9]', '', 'g'), 10)`). */
function lastTenDigits(phone: string): string {
  return phoneDigits(phone).slice(-10);
}

/**
 * Mirror of the SQL rule: same birth date and same last 10 phone digits, any name.
 * The MAX_DUPLICATE_CANDIDATES most recent (createdAt, then id, both descending): the doctor
 * confirms exactly these, and a match created after the warning shows up again.
 */
export function probableDuplicates(
  patients: readonly Patient[],
  input: Pick<NewPatientInput, "phone" | "birthDate">,
): Patient[] {
  const digits = lastTenDigits(input.phone);
  if (digits === "") return [];
  return patients
    .filter((patient) => patient.dateOfBirth === input.birthDate && lastTenDigits(patient.phone) === digits)
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt) || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0))
    .slice(0, MAX_DUPLICATE_CANDIDATES);
}
