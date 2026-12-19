"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { consultationTypes as sampleTypes } from "@/lib/data/mock/seed";
import { DEFAULT_TIME_ZONE, isClinicTimeZone } from "@/lib/domain/time-zones";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { SAMPLE_PATIENT_MAX, buildSampleRows, withPatientIds } from "./sample-rows";

const BATCH = 500;

export interface SampleDataState {
  error?: string;
}

/** Patient fields sent to `load_sample_patients`; the database sets the doctor and the id itself. */
const PATIENT_FIELDS = ["first_name", "last_name", "date_of_birth", "email", "phone", "created_at"] as const;

/**
 * Fills an empty practice with the fictional demo dataset so the doctor can
 * explore MedicOS with their own account. Patients go through
 * `load_sample_patients` (no direct insert into patients; only for an empty
 * practice; the database creates the ids and returns them by sample key);
 * appointments, payments and invoices, with their patient_id rewritten to
 * those ids, through inserts that Row Level Security keeps in the signed-in
 * doctor's practice.
 */
export async function loadSampleData(): Promise<SampleDataState> {
  const supabase = await createSupabaseServerClient();

  const { data: doctor } = await supabase.from("doctors").select("id, clinics(time_zone)").maybeSingle();
  if (!doctor) return { error: "Primero configura tu consultorio." };
  const clinic = doctor.clinics as { time_zone?: unknown } | { time_zone?: unknown }[] | null;
  const storedZone = Array.isArray(clinic) ? clinic[0]?.time_zone : clinic?.time_zone;
  const timeZone = isClinicTimeZone(storedZone) ? storedZone : DEFAULT_TIME_ZONE;

  const { count } = await supabase.from("patients").select("id", { count: "exact", head: true });
  if ((count ?? 0) > 0) return { error: "Tu consultorio ya tiene pacientes: no cargamos ejemplos encima." };

  const { data: types } = await supabase.from("consultation_types").select("id, name");
  const typeIdByName = new Map((types ?? []).map((type) => [type.name as string, type.id as string]));
  if (sampleTypes.some((type) => !typeIdByName.has(type.name))) {
    return { error: "Faltan los tipos de consulta iniciales; no podemos cargar los ejemplos." };
  }

  const tables = buildSampleRows({
    doctorId: doctor.id as string,
    typeIdByName,
    now: new Date(),
    timeZone,
  });

  // Sample key (the id buildSampleRows made up) -> id created by the database.
  const patientIds = new Map<string, string>();
  for (const [table, rows] of tables) {
    if (table === "patients") {
      if (rows.length === 0 || rows.length > SAMPLE_PATIENT_MAX) {
        return { error: "No pudimos cargar los ejemplos (patients). Inténtalo de nuevo." };
      }
      const patientRows = rows.map((row) => ({
        key: row.id,
        ...Object.fromEntries(PATIENT_FIELDS.map((field) => [field, row[field]])),
      }));
      const { data, error } = await supabase.rpc("load_sample_patients", { p_rows: patientRows });
      if (error) {
        return {
          error:
            error.message === "sample_not_empty"
              ? "Tu consultorio ya tiene pacientes: no cargamos ejemplos encima."
              : `No pudimos cargar los ejemplos (${table}). Inténtalo de nuevo.`,
        };
      }
      for (const row of (data ?? []) as { sample_key: unknown; patient_id: unknown }[]) {
        if (typeof row.sample_key === "string" && typeof row.patient_id === "string") {
          patientIds.set(row.sample_key, row.patient_id);
        }
      }
      if (patientIds.size !== rows.length) {
        return { error: "No pudimos cargar los ejemplos (patients). Inténtalo de nuevo." };
      }
      continue;
    }
    const linked = withPatientIds(rows, patientIds);
    if (!linked) return { error: `No pudimos cargar los ejemplos (${table}). Inténtalo de nuevo.` };
    for (let start = 0; start < linked.length; start += BATCH) {
      const { error } = await supabase.from(table).insert(linked.slice(start, start + BATCH));
      if (error) {
        return { error: `No pudimos cargar los ejemplos (${table}). Inténtalo de nuevo.` };
      }
    }
  }

  revalidatePath("/", "layout");
  redirect("/dashboard");
}

