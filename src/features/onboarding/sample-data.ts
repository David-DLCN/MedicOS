"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { DEFAULT_TIME_ZONE, isClinicTimeZone } from "@/lib/domain/time-zones";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { SAMPLE_TYPE_NAMES, buildSampleData, withinSampleLimits } from "./sample-rows";

export interface SampleDataState {
  error?: string;
}

const NOT_EMPTY = "Tu consultorio ya tiene datos: no cargamos ejemplos encima.";
const FAILED = "No pudimos cargar los ejemplos. Inténtalo de nuevo.";

/**
 * Fills an empty practice with the fictional demo dataset so the doctor can
 * explore MedicOS with their own account. One call to `load_sample_data`
 * loads patients, appointments, payments and invoices in a single transaction:
 * the database sets the doctor and every id, accepts only the demo dataset and
 * only for an empty practice. Any failure leaves the practice empty.
 */
export async function loadSampleData(): Promise<SampleDataState> {
  const supabase = await createSupabaseServerClient();

  const { data: doctor } = await supabase.from("doctors").select("id, clinics(time_zone)").maybeSingle();
  if (!doctor) return { error: "Primero configura tu consultorio." };
  const clinic = doctor.clinics as { time_zone?: unknown } | { time_zone?: unknown }[] | null;
  const storedZone = Array.isArray(clinic) ? clinic[0]?.time_zone : clinic?.time_zone;
  const timeZone = isClinicTimeZone(storedZone) ? storedZone : DEFAULT_TIME_ZONE;

  // Fast checks for a clear message; the database checks both again under its lock.
  const { count } = await supabase.from("patients").select("id", { count: "exact", head: true });
  if ((count ?? 0) > 0) return { error: NOT_EMPTY };

  const { data: types } = await supabase.from("consultation_types").select("name");
  const typeNames = new Set((types ?? []).map((type) => type.name as string));
  if (SAMPLE_TYPE_NAMES.some((name) => !typeNames.has(name))) {
    return { error: "Faltan los tipos de consulta iniciales; no podemos cargar los ejemplos." };
  }

  const sample = buildSampleData({ now: new Date(), timeZone });
  if (!withinSampleLimits(sample)) return { error: FAILED };

  const { error } = await supabase.rpc("load_sample_data", { p_data: sample });
  if (error) return { error: error.message === "sample_not_empty" ? NOT_EMPTY : FAILED };

  revalidatePath("/", "layout");
  redirect("/dashboard");
}
