"use server";

import { redirect } from "next/navigation";
import { isKnownCity } from "@/lib/catalogs/mx-locations";
import { isKnownSpecialty } from "@/lib/catalogs/medical-specialties";
import { toE164Mx } from "@/lib/domain/phone";
import { timeZoneForCity } from "@/lib/domain/time-zones";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export interface OnboardingState {
  error?: string;
  fields?: Partial<Record<"fullName" | "specialty" | "phone" | "clinicName" | "city", string>>;
}

/** Creates clinic + doctor profile + starter consultation types in one database call. */
export async function createPractice(_: OnboardingState, form: FormData): Promise<OnboardingState> {
  const value = (key: string) => String(form.get(key) ?? "").trim();
  const fields: NonNullable<OnboardingState["fields"]> = {};
  const fullName = value("fullName");
  const specialty = value("specialty");
  const phone = toE164Mx(value("phone"));
  const clinicName = value("clinicName");
  const city = value("city");

  if (fullName.length < 3) fields.fullName = "Escribe tu nombre completo.";
  if (!isKnownSpecialty(specialty)) fields.specialty = "Elige tu especialidad de la lista.";
  if (!phone) fields.phone = "El teléfono debe tener 10 dígitos, con lada.";
  if (clinicName.length < 2) fields.clinicName = "Escribe el nombre de tu consultorio.";
  if (!isKnownCity(city)) fields.city = "Elige la ciudad de la lista.";
  if (Object.keys(fields).length > 0) return { error: "Revisa los campos marcados.", fields };

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("create_my_practice", {
    p_full_name: fullName,
    p_title: value("title") === "Dra." ? "Dra." : "Dr.",
    p_specialty: specialty,
    p_phone: phone,
    p_clinic_name: clinicName,
    p_city: city,
    // Deduced from the city, never chosen by the doctor (ADR 001).
    p_time_zone: timeZoneForCity(city),
  });
  if (error && !error.message.includes("practice already exists")) {
    console.error("[onboarding] create_my_practice:", error.message);
    return { error: "No pudimos crear tu consultorio. Inténtalo de nuevo." };
  }
  redirect("/dashboard");
}
