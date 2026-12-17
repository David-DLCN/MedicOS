"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createPatient, getNow, type DuplicateCandidate } from "@/lib/data/repository";
import type { PersonField } from "@/lib/domain/booking-input";
import { MAX_DUPLICATE_CANDIDATES, parseNewPatientInput } from "@/lib/domain/patient-input";

export interface NewPatientFormState {
  error?: string;
  fields?: Partial<Record<PersonField, string>>;
  /** What was typed, so it is not lost when warning (React 19 resets the form after the action). */
  values?: Partial<Record<PersonField, string>>;
  duplicates?: DuplicateCandidate[];
  demo?: boolean;
}

const PERSON_FIELDS: readonly PersonField[] = ["firstName", "lastName", "birthDate", "phone", "email"];
/** Longest value kept from a text field (only to echo it back; validation is separate). */
const MAX_VALUE_LENGTH = 254;
/** Longest acknowledged id accepted from the form (a uuid has 36 characters). */
const MAX_ACKNOWLEDGED_LENGTH = 64;

const CHECK_FIELDS = "Revisa los datos marcados.";
const GENERIC_ERROR = "No pudimos crear la ficha. Inténtalo de nuevo.";

/** The person fields as plain strings (files ignored; first value wins). */
function personValues(form: FormData): Record<PersonField, string> {
  const values = {} as Record<PersonField, string>;
  for (const field of PERSON_FIELDS) {
    const value = form.get(field);
    // One character over the limit so an overlong value fails validation instead of being cut
    // into a different (valid) one; only what goes back to the form is cut to the limit.
    values[field] = typeof value === "string" ? value.slice(0, MAX_VALUE_LENGTH + 1) : "";
  }
  return values;
}

/** What is echoed back to the form: each field cut to the limit. */
function echoValues(values: Record<PersonField, string>): Record<PersonField, string> {
  const echoed = {} as Record<PersonField, string>;
  for (const field of PERSON_FIELDS) echoed[field] = values[field].slice(0, MAX_VALUE_LENGTH);
  return echoed;
}

/** Ids of the duplicates the doctor saw: at most 20 strings of at most 64 characters. */
function acknowledgedIds(form: FormData): string[] {
  return form
    .getAll("acknowledged")
    .filter((value): value is string => typeof value === "string" && value.length <= MAX_ACKNOWLEDGED_LENGTH)
    .slice(0, MAX_DUPLICATE_CANDIDATES);
}

/**
 * Manual patient creation from the panel (T-032). Validates, warns about probable duplicates of
 * the practice (the doctor confirms by sending back the ids they saw) and creates the record
 * without any privacy consent. The database checks everything again (`create_patient`).
 */
export async function createPatientAction(_: NewPatientFormState, form: FormData): Promise<NewPatientFormState> {
  const input = personValues(form);
  const values = echoValues(input);

  // Birth date against the UTC day (as the booking); SQL decides with the clinic's own zone.
  const parsed = parseNewPatientInput(input, getNow().toISOString().slice(0, 10));
  if (!parsed.ok) return { error: CHECK_FIELDS, fields: parsed.fields, values };

  let patientId: string;
  try {
    const result = await createPatient(parsed.value, acknowledgedIds(form));
    switch (result.status) {
      case "duplicate":
        return { duplicates: result.candidates, values };
      case "invalid":
        return { error: CHECK_FIELDS, fields: result.fields, values };
      case "not_saved":
        return { demo: true, values };
      case "created":
        patientId = result.patientId;
        break;
    }
  } catch (error) {
    // Only the code or message of the failure: never the name, phone or email.
    console.error("[patients] create failed:", error instanceof Error ? error.message : "unknown");
    return { error: GENERIC_ERROR, values };
  }

  // T-031 fase B: si el dueño pide registrar el consentimiento en consultorio al crear la ficha, va aquí (llamada aparte, nunca en create_patient).
  revalidatePath("/patients");
  redirect(`/patients/${patientId}?nueva=1`);
}
