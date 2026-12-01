"use server";

import { revalidatePath } from "next/cache";
import { IS_LIVE } from "@/lib/config";
import {
  clockMinutes,
  hasOpeningHours,
  HORIZON_OPTIONS,
  isValidSlug,
  NOTICE_OPTIONS,
  WEEKDAYS,
  type WeeklySchedule,
} from "@/lib/domain/booking";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { FormState } from "./actions";

const DEMO_ERROR = "Estás en la demo: los cambios no se guardan. Entra con tu cuenta para editar.";
const MIGRATION_ERROR =
  "Falta actualizar la base de datos: ejecuta en Supabase la migración 20261201000000_online_booking.sql.";

function isMissingColumn(message: string) {
  return /column .* does not exist|could not find the .* column/i.test(message);
}

/** Reads the schedule editor: open-<day>, from1-<day>, to1-<day>, from2-<day>, to2-<day>. */
function readSchedule(form: FormData, fields: Record<string, string>): WeeklySchedule {
  const schedule: WeeklySchedule = {};
  for (const { key, label } of WEEKDAYS) {
    if (form.get(`open-${key}`) !== "on") continue;
    const ranges: [string, string][] = [];
    for (const n of [1, 2]) {
      const from = String(form.get(`from${n}-${key}`) ?? "").trim();
      const to = String(form.get(`to${n}-${key}`) ?? "").trim();
      if (!from && !to) continue;
      const a = clockMinutes(from);
      const b = clockMinutes(to);
      if (a === null || b === null || b <= a) {
        fields[`day-${key}`] = `${label}: la hora de cierre debe ser después de la de apertura.`;
        continue;
      }
      ranges.push([from, to]);
    }
    ranges.sort((x, y) => x[0].localeCompare(y[0]));
    if (ranges.length === 2 && ranges[1]![0] < ranges[0]![1]) {
      fields[`day-${key}`] = `${label}: los dos horarios se enciman.`;
    }
    if (ranges.length === 0 && !fields[`day-${key}`]) fields[`day-${key}`] = `${label}: escribe el horario o desmárcalo.`;
    if (ranges.length > 0) schedule[key] = ranges;
  }
  return schedule;
}

export async function saveWebsite(_: FormState, form: FormData): Promise<FormState> {
  if (!IS_LIVE) return { error: DEMO_ERROR };
  const fields: Record<string, string> = {};
  const slug = String(form.get("slug") ?? "").trim().toLowerCase();
  const bio = String(form.get("bio") ?? "").trim();
  const address = String(form.get("address") ?? "").trim();
  const notice = Number(form.get("noticeMinutes"));
  const horizon = Number(form.get("horizonDays"));

  if (!isValidSlug(slug)) fields.slug = "Usa de 3 a 60 letras minúsculas, números y guiones (sin acentos ni espacios).";
  if (bio.length > 2000) fields.bio = "Máximo 2,000 caracteres.";
  if (address.length > 200) fields.address = "Máximo 200 caracteres.";
  const schedule = readSchedule(form, fields);
  const noticeOk = NOTICE_OPTIONS.some((o) => o.value === notice);
  const horizonOk = HORIZON_OPTIONS.some((o) => o.value === horizon);
  if (Object.keys(fields).length > 0) return { error: "Revisa los campos marcados.", fields };

  const supabase = await createSupabaseServerClient();
  const { data: doctor } = await supabase.from("doctors").select("id, clinic_id").maybeSingle();
  if (!doctor) return { error: "No encontramos tu consultorio." };

  const { error } = await supabase
    .from("doctors")
    .update({
      slug,
      bio,
      schedule,
      ...(noticeOk ? { booking_notice_minutes: notice } : {}),
      ...(horizonOk ? { booking_horizon_days: horizon } : {}),
    })
    .eq("id", doctor.id);
  if (error) {
    if (error.code === "23505") return { error: "Revisa los campos marcados.", fields: { slug: "Esa dirección ya la usa otro médico." } };
    if (isMissingColumn(error.message)) return { error: MIGRATION_ERROR };
    console.error("[website] save:", error.message);
    return { error: "No pudimos guardar los cambios. Inténtalo de nuevo." };
  }
  const { error: clinicError } = await supabase.from("clinics").update({ address }).eq("id", doctor.clinic_id);
  if (clinicError) {
    if (isMissingColumn(clinicError.message)) return { error: MIGRATION_ERROR };
    console.error("[website] save clinic:", clinicError.message);
    return { error: "No pudimos guardar la dirección. Inténtalo de nuevo." };
  }

  revalidatePath("/", "layout");
  return { ok: true };
}

/** Publishing makes the page visible in the directory and opens online booking. */
export async function setWebsitePublished(published: boolean): Promise<FormState> {
  if (!IS_LIVE) return { error: DEMO_ERROR };
  const supabase = await createSupabaseServerClient();
  const { data: doctor, error: readError } = await supabase
    .from("doctors")
    .select("id, schedule, published")
    .maybeSingle();
  if (readError) return { error: isMissingColumn(readError.message) ? MIGRATION_ERROR : "No pudimos leer tu perfil." };
  if (!doctor) return { error: "No encontramos tu consultorio." };

  if (published) {
    const { count } = await supabase
      .from("consultation_types")
      .select("id", { count: "exact", head: true })
      .eq("active", true);
    if (!count) return { error: "Antes de publicar, agrega al menos una consulta en la pestaña Consultas." };
    if (!hasOpeningHours((doctor.schedule ?? {}) as WeeklySchedule)) {
      return { error: "Antes de publicar, define tu horario de atención." };
    }
  }

  const { error } = await supabase.from("doctors").update({ published }).eq("id", doctor.id);
  if (error) {
    console.error("[website] publish:", error.message);
    return { error: "No pudimos actualizar tu página. Inténtalo de nuevo." };
  }
  revalidatePath("/", "layout");
  return { ok: true };
}
