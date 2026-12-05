"use server";

import { revalidatePath } from "next/cache";
import { IS_LIVE } from "@/lib/config";
import { IcsError, parseIcs } from "@/lib/calendar/ics";
import { findPracticeContext } from "@/lib/data/repository";
import { addDays } from "@/lib/domain/dates";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export interface ImportState {
  ok?: boolean;
  error?: string;
  /** Occurrences found in the window. */
  found?: number;
  /** New events saved (duplicates of earlier imports are skipped). */
  imported?: number;
  outsideWindow?: number;
  truncated?: boolean;
  demo?: boolean;
  first?: string;
  last?: string;
}

const MAX_BYTES = 2 * 1024 * 1024;
const BATCH = 500;

/** Imports busy time from an .ics file: last 30 days to the next 12 months. */
export async function importIcs(_: ImportState, form: FormData): Promise<ImportState> {
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) return { error: "Elige un archivo .ics." };
  if (file.size > MAX_BYTES) return { error: "El archivo pesa más de 2 MB. Exporta solo el calendario que necesitas." };
  if (!/\.(ics|ical|ifb|icalendar)$/i.test(file.name) && file.type !== "text/calendar") {
    return { error: "El archivo debe ser un calendario .ics." };
  }

  // Floating and all-day times in the file are read on the clinic's clock.
  const context = await findPracticeContext();
  if (!context) return { error: "No encontramos tu consultorio." };
  const { timeZone } = context.clinic;

  const now = new Date();
  let parsed;
  try {
    parsed = parseIcs(await file.text(), {
      from: addDays(now, -30, timeZone),
      to: addDays(now, 365, timeZone),
      timeZone,
    });
  } catch (error) {
    return { error: error instanceof IcsError ? error.message : "No pudimos leer el archivo." };
  }

  const summary = {
    found: parsed.events.length,
    outsideWindow: parsed.skipped,
    truncated: parsed.truncated,
    first: parsed.events[0]?.startsAt,
    last: parsed.events.at(-1)?.startsAt,
  };
  if (parsed.events.length === 0) {
    return { ...summary, error: "No encontramos eventos entre el último mes y los próximos 12 meses." };
  }
  if (!IS_LIVE) return { ok: true, demo: true, ...summary };

  const supabase = await createSupabaseServerClient();
  const doctor = context.doctor;

  let imported = 0;
  for (let start = 0; start < parsed.events.length; start += BATCH) {
    const rows = parsed.events.slice(start, start + BATCH).map((event) => ({
      doctor_id: doctor.id,
      source: "ics",
      external_uid: event.uid.slice(0, 500),
      title: event.title.slice(0, 300),
      location: event.location.slice(0, 300),
      starts_at: event.startsAt,
      ends_at: event.endsAt,
      all_day: event.allDay,
    }));
    const { data, error } = await supabase
      .from("calendar_events")
      .upsert(rows, { onConflict: "doctor_id,source,external_uid,starts_at", ignoreDuplicates: true })
      .select("id");
    if (error) {
      console.error("[calendar-import] upsert:", error.message);
      return {
        error: error.message.includes("calendar_events")
          ? "Falta preparar la base de datos para calendarios: ejecuta la migración 20261124000000_calendar_events.sql en Supabase."
          : "No pudimos guardar los eventos. Inténtalo de nuevo.",
      };
    }
    imported += data?.length ?? 0;
  }

  revalidatePath("/appointments");
  return { ok: true, imported, ...summary };
}

/** Removes every event imported from .ics files (appointments are untouched). */
export async function removeImportedEvents(): Promise<ImportState> {
  if (!IS_LIVE) return { error: "En la demo no hay eventos importados." };
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.from("calendar_events").delete().eq("source", "ics");
  if (error) return { error: "No pudimos quitarlos. Inténtalo de nuevo." };
  revalidatePath("/appointments");
  return { ok: true };
}
