"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { IS_LIVE } from "@/lib/config";
import { isUuid } from "@/lib/data/ids";
import { createPatient, getNow, type DuplicateCandidate } from "@/lib/data/repository";
import type { PersonField } from "@/lib/domain/booking-input";
import { MAX_DUPLICATE_CANDIDATES, parseNewPatientInput } from "@/lib/domain/patient-input";
import { PRIVACY_NOTICE_VERSION } from "@/lib/domain/privacy";
import { createSupabaseServerClient } from "@/lib/supabase/server";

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

// ---------------------------------------------------------------------------
// Privacy consent from the panel (ADR 006, T-031)
// ---------------------------------------------------------------------------

export interface ConsentActionState {
  ok?: boolean;
  error?: string;
}

const CONSENT_DEMO = "Estás en la demo: no se guarda. Entra con tu cuenta para registrarlo.";
const CONSENT_CONFIRM = "Marca la casilla para confirmar.";
const CONSENT_GENERIC = "No pudimos registrarlo. Inténtalo de nuevo.";
/** Database codes with their own message (ADR 006 §4); any other code gets the generic one. */
const CONSENT_ERRORS: Readonly<Record<string, string>> = {
  patient_not_found: "No encontramos a este paciente.",
  notice_version_invalid: "El aviso de privacidad se actualizó. Recarga la página.",
};
/** Only a bare error code (`snake_case`) reaches the log: never a message that could carry ids. */
const ERROR_CODE = /^[a-z_]{1,64}$/;

/** The form fields of the consent actions: `patientId` (uuid) and the `confirmed` checkbox ("on"). */
function consentForm(form: FormData): { patientId: string } | { error: string } {
  const patientId = form.get("patientId");
  // A malformed id gets the same answer as an unknown patient, without reaching the database.
  if (typeof patientId !== "string" || !isUuid(patientId)) return { error: CONSENT_ERRORS.patient_not_found };
  if (form.get("confirmed") !== "on") return { error: CONSENT_CONFIRM };
  return { patientId: patientId.toLowerCase() };
}

/**
 * Records, from the panel, that the patient revoked their privacy consent in person (ADR 006 §4).
 * The database fixes channel (`in_clinic`), date, user and doctor; the notice version is the one
 * this app shows (`PRIVACY_NOTICE_VERSION`), never a form field. Idempotent in the database.
 */
export async function revokePrivacyConsent(_: ConsentActionState, form: FormData): Promise<ConsentActionState> {
  // Demo first: fictitious patients have ids like `pat_001`, which are not uuids.
  if (!IS_LIVE) return { error: form.get("confirmed") === "on" ? CONSENT_DEMO : CONSENT_CONFIRM };
  const input = consentForm(form);
  if ("error" in input) return { error: input.error };

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("privacy_consent_revoke", {
    p_patient: input.patientId,
    p_notice_version: PRIVACY_NOTICE_VERSION,
  });
  if (error) {
    if (Object.hasOwn(CONSENT_ERRORS, error.message)) return { error: CONSENT_ERRORS[error.message] };
    // Code only: no ids, no message details.
    console.error("[patients] revokePrivacyConsent:", error.code ?? "unknown", ERROR_CODE.test(error.message) ? error.message : "");
    return { error: CONSENT_GENERIC };
  }
  if (typeof data !== "string" || !isUuid(data)) {
    console.error("[patients] revokePrivacyConsent: no id returned");
    return { error: CONSENT_GENERIC };
  }

  revalidatePath(`/patients/${input.patientId}`);
  return { ok: true };
}
