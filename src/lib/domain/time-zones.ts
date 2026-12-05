/**
 * Time zones a clinic may use (IANA names), and how a city maps to one.
 *
 * The list must match the `clinics_time_zone_allowed` check in the database
 * (see docs/equipo/decisiones/001-zona-horaria-por-consultorio.md). Pure data
 * and functions: no `APP_CONFIG`, no I/O.
 */

export const CLINIC_TIME_ZONES = [
  { id: "America/Tijuana", city: "Tijuana", rule: "UTC−8, horario de verano de EE. UU." },
  { id: "America/Hermosillo", city: "Hermosillo", rule: "UTC−7 fijo" },
  { id: "America/Mazatlan", city: "Mazatlán", rule: "UTC−7 fijo" },
  { id: "America/Ciudad_Juarez", city: "Ciudad Juárez", rule: "UTC−7, horario de verano de EE. UU." },
  { id: "America/Ojinaga", city: "Ojinaga", rule: "UTC−6, horario de verano de EE. UU." },
  { id: "America/Chihuahua", city: "Chihuahua", rule: "UTC−6 fijo" },
  { id: "America/Matamoros", city: "Matamoros", rule: "UTC−6, horario de verano de EE. UU." },
  { id: "America/Monterrey", city: "Monterrey", rule: "UTC−6 fijo" },
  { id: "America/Bahia_Banderas", city: "Bahía de Banderas", rule: "UTC−6 fijo" },
  { id: "America/Mexico_City", city: "Ciudad de México", rule: "UTC−6 fijo" },
  { id: "America/Merida", city: "Mérida", rule: "UTC−6 fijo" },
  { id: "America/Cancun", city: "Cancún", rule: "UTC−5 fijo" },
] as const;

/** Zones a clinic can be saved with (the database only accepts these). */
export type ClinicTimeZone = (typeof CLINIC_TIME_ZONES)[number]["id"];

/** Any zone the date helpers accept: a clinic zone, or "UTC" for the demo. */
export type TimeZone = ClinicTimeZone | "UTC";

export const DEFAULT_TIME_ZONE: ClinicTimeZone = "America/Monterrey";

/** The demo renders everything in UTC so its fictional data never shifts. */
export const DEMO_TIME_ZONE = "UTC" as const;

const CLINIC_ZONE_IDS: ReadonlySet<string> = new Set(CLINIC_TIME_ZONES.map((zone) => zone.id));

export function isClinicTimeZone(value: unknown): value is ClinicTimeZone {
  return typeof value === "string" && CLINIC_ZONE_IDS.has(value);
}

// State (as written in the city catalog, "City, ST") → zone. Cities that differ
// from their state's default are listed in CITY_EXCEPTIONS.
const STATE_ZONES: Record<string, ClinicTimeZone> = {
  AGS: "America/Mexico_City",
  "B.C.": "America/Tijuana",
  "B.C.S.": "America/Mazatlan",
  CAMP: "America/Merida",
  CHIS: "America/Mexico_City",
  CHIH: "America/Chihuahua",
  CDMX: "America/Mexico_City",
  COAH: "America/Monterrey",
  COL: "America/Mexico_City",
  DGO: "America/Monterrey",
  "EDO. MÉX.": "America/Mexico_City",
  GTO: "America/Mexico_City",
  GRO: "America/Mexico_City",
  HGO: "America/Mexico_City",
  JAL: "America/Mexico_City",
  MICH: "America/Mexico_City",
  MOR: "America/Mexico_City",
  NAY: "America/Mazatlan",
  "N.L.": "America/Monterrey",
  OAX: "America/Mexico_City",
  PUE: "America/Mexico_City",
  QRO: "America/Mexico_City",
  "Q. ROO": "America/Cancun",
  "S.L.P.": "America/Mexico_City",
  SIN: "America/Mazatlan",
  SON: "America/Hermosillo",
  TAB: "America/Mexico_City",
  TAMPS: "America/Monterrey",
  TLAX: "America/Mexico_City",
  VER: "America/Mexico_City",
  YUC: "America/Merida",
  ZAC: "America/Mexico_City",
};

/** "City, ST" → zone, for border cities that follow US daylight-saving time and the like. */
const CITY_EXCEPTIONS: Record<string, ClinicTimeZone> = {
  "Ciudad Juárez, CHIH": "America/Ciudad_Juarez",
  "Reynosa, TAMPS": "America/Matamoros",
  "Matamoros, TAMPS": "America/Matamoros",
  "Nuevo Laredo, TAMPS": "America/Matamoros",
  "Río Bravo, TAMPS": "America/Matamoros",
  "Piedras Negras, COAH": "America/Matamoros",
  "Acuña, COAH": "America/Matamoros",
  "Bahía de Banderas, NAY": "America/Bahia_Banderas",
};

/**
 * Zone for a catalog city ("Tijuana, B.C." → "America/Tijuana"). "Matamoros, COAH"
 * (Monterrey's zone) is not "Matamoros, TAMPS". Unknown cities get the default.
 */
export function timeZoneForCity(city: string): ClinicTimeZone {
  const value = city.trim().replace(/\s+/g, " ");
  const exception = CITY_EXCEPTIONS[value];
  if (exception) return exception;
  const comma = value.lastIndexOf(",");
  if (comma < 0) return DEFAULT_TIME_ZONE;
  return STATE_ZONES[value.slice(comma + 1).trim()] ?? DEFAULT_TIME_ZONE;
}

/** "hora de Tijuana", for short notes under a schedule. */
export function timeZoneLabel(timeZone: TimeZone): string {
  if (timeZone === "UTC") return "hora UTC";
  const zone = CLINIC_TIME_ZONES.find((item) => item.id === timeZone);
  return `hora de ${zone?.city ?? timeZone}`;
}

const intlZones = new Map<string, string>();

/**
 * Name to hand to `Intl`. Old browsers (tzdata before 2022g) reject
 * "America/Ciudad_Juarez"; Denver has the same rules today.
 */
export function intlTimeZone(timeZone: TimeZone): string {
  let resolved = intlZones.get(timeZone);
  if (resolved === undefined) {
    try {
      new Intl.DateTimeFormat("en-US", { timeZone });
      resolved = timeZone;
    } catch {
      resolved = timeZone === "America/Ciudad_Juarez" ? "America/Denver" : "UTC";
    }
    intlZones.set(timeZone, resolved);
  }
  return resolved;
}
