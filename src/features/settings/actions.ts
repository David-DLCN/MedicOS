"use server";

import { revalidatePath } from "next/cache";
import { IS_LIVE } from "@/lib/config";
import { isKnownCity } from "@/lib/catalogs/mx-locations";
import { isKnownSpecialty } from "@/lib/catalogs/medical-specialties";
import { ISSUER_TAX_REGIMES } from "@/features/invoicing/sat-catalogs";
import { isValidRfc, normalizeRfc } from "@/lib/domain/invoicing";
import { toE164Mx } from "@/lib/domain/phone";
import { timeZoneForCity } from "@/lib/domain/time-zones";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export interface FormState {
  ok?: boolean;
  error?: string;
  fields?: Record<string, string>;
}

const DEMO_ERROR = "Estás en la demo: los cambios no se guardan. Entra con tu cuenta para editar.";

function read(form: FormData) {
  return (key: string) => String(form.get(key) ?? "").trim();
}

async function currentDoctor() {
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.from("doctors").select("id, clinic_id").maybeSingle();
  return { supabase, doctor: data as { id: string; clinic_id: string } | null };
}

/** Professional, clinic and billing data of the signed-in doctor. */
export async function updateProfile(_: FormState, form: FormData): Promise<FormState> {
  if (!IS_LIVE) return { error: DEMO_ERROR };
  const value = read(form);
  const fields: Record<string, string> = {};

  const fullName = value("fullName");
  const specialty = value("specialty");
  const phone = toE164Mx(value("phone"));
  const clinicName = value("clinicName");
  const city = value("city");
  const rfc = normalizeRfc(value("rfc"));
  const taxRegime = value("taxRegime");
  const postalCode = value("postalCode");
  const license = value("licenseNumber").replace(/\s/g, "");

  if (fullName.length < 3) fields.fullName = "Escribe tu nombre completo.";
  if (!isKnownSpecialty(specialty)) fields.specialty = "Elige tu especialidad de la lista.";
  if (!phone) fields.phone = "10 dígitos, con lada.";
  if (clinicName.length < 2) fields.clinicName = "Escribe el nombre del consultorio.";
  if (!isKnownCity(city)) fields.city = "Elige la ciudad de la lista.";
  if (rfc && !isValidRfc(rfc)) fields.rfc = "RFC inválido: 13 caracteres para personas físicas.";
  if (taxRegime && !(ISSUER_TAX_REGIMES as readonly string[]).includes(taxRegime)) {
    fields.taxRegime = "Como persona física que emite honorarios médicos, tu régimen es 612 o 626 (RESICO).";
  }
  if (postalCode && !/^\d{5}$/.test(postalCode)) fields.postalCode = "El código postal tiene 5 dígitos.";
  if (license && !/^\d{7,8}$/.test(license)) fields.licenseNumber = "La cédula profesional tiene 7 u 8 dígitos.";
  if (Object.keys(fields).length > 0) return { error: "Revisa los campos marcados.", fields };

  const { supabase, doctor } = await currentDoctor();
  if (!doctor) return { error: "No encontramos tu consultorio." };

  const { error: doctorError } = await supabase
    .from("doctors")
    .update({
      title: value("title") === "Dra." ? "Dra." : "Dr.",
      full_name: fullName,
      specialty,
      phone,
      billing_legal_name: value("legalName") || fullName,
      billing_rfc: rfc,
      billing_tax_regime: taxRegime || "612",
      billing_postal_code: postalCode,
      license_number: license,
      billing_address: value("address"),
    })
    .eq("id", doctor.id);
  const { error: clinicError } = await supabase
    .from("clinics")
    // The zone follows the city (ADR 001): saved together so they never disagree.
    .update({ name: clinicName, city, time_zone: timeZoneForCity(city) })
    .eq("id", doctor.clinic_id);
  if (doctorError || clinicError) {
    console.error("[settings] updateProfile:", doctorError?.message ?? clinicError?.message);
    return { error: "No pudimos guardar los cambios. Inténtalo de nuevo." };
  }

  revalidatePath("/", "layout");
  return { ok: true };
}

/** Pesos as typed by a person ("1,200", "1200.50", "$900") → centavos. */
function parsePesos(text: string) {
  const clean = text.replace(/[$\s,]/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(clean)) return null;
  return Math.round(Number(clean) * 100);
}

/** Creates (no id) or updates a consultation type / procedure. */
export async function saveConsultationType(_: FormState, form: FormData): Promise<FormState> {
  if (!IS_LIVE) return { error: DEMO_ERROR };
  const value = read(form);
  const fields: Record<string, string> = {};
  const name = value("name");
  const duration = Number(value("durationMinutes"));
  const price = parsePesos(value("price"));
  const modality = value("modality") === "video" ? "video" : "in_person";

  if (name.length < 2) fields.name = "Escribe el nombre.";
  if (!Number.isInteger(duration) || duration < 5 || duration > 480) fields.durationMinutes = "Entre 5 y 480 minutos.";
  if (price === null || price > 100_000_000) fields.price = "Escribe el precio en pesos, por ejemplo 900.";
  if (Object.keys(fields).length > 0) return { error: "Revisa los campos marcados.", fields };

  const { supabase, doctor } = await currentDoctor();
  if (!doctor) return { error: "No encontramos tu consultorio." };

  const row = { name, duration_minutes: duration, price_amount: price!, modality };
  const id = value("id");
  const { error } = id
    ? await supabase.from("consultation_types").update(row).eq("id", id)
    : await supabase.from("consultation_types").insert({ ...row, doctor_id: doctor.id, currency: "MXN" });
  if (error) {
    console.error("[settings] saveConsultationType:", error.message);
    return { error: "No pudimos guardar. Inténtalo de nuevo." };
  }
  revalidatePath("/", "layout");
  return { ok: true };
}

/** Deactivating keeps history (past appointments) intact; it only stops offering it. */
export async function setConsultationTypeActive(id: string, active: boolean): Promise<FormState> {
  if (!IS_LIVE) return { error: DEMO_ERROR };
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.from("consultation_types").update({ active }).eq("id", id);
  if (error) {
    console.error("[settings] setConsultationTypeActive:", error.message);
    return { error: "No pudimos actualizarla. Inténtalo de nuevo." };
  }
  revalidatePath("/", "layout");
  return { ok: true };
}
