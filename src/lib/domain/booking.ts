/**
 * Patient-facing side: the doctor's public page and online booking.
 * Only what a visitor may see; never other patients' data.
 */
import type { TimeZone } from "./time-zones";
import type { ConsultationModality, ID, ISODateTime, Money } from "./types";

/** "HH:MM" on the clinic's clock. */
export type ClockTime = string;

/** Opening hours per weekday ("0" = Sunday … "6" = Saturday), one or more ranges per day. */
export type WeeklySchedule = Partial<Record<string, [ClockTime, ClockTime][]>>;

/** What the doctor configures for their public page (Ajustes → Página web). */
export interface DoctorWebsite {
  /** Public address: /medicos/<slug>. */
  slug: string;
  bio: string;
  published: boolean;
  schedule: WeeklySchedule;
  /** Minimum time between booking and appointment. */
  noticeMinutes: number;
  /** How many days ahead patients can book. */
  horizonDays: number;
}

export interface PublicConsultationType {
  id: ID;
  name: string;
  durationMinutes: number;
  price: Money;
  modality: ConsultationModality;
}

/** A card in the doctors directory. */
export interface PublicDoctorSummary {
  slug: string;
  title: string;
  fullName: string;
  specialty: string;
  bio: string;
  clinicName: string;
  city: string;
  minPrice: Money | null;
  offersVideo: boolean;
}

export interface PublicDoctor {
  slug: string;
  title: string;
  fullName: string;
  specialty: string;
  bio: string;
  licenseNumber: string;
  /** False only when the doctor previews their own unpublished page. */
  published: boolean;
  clinic: { name: string; city: string; address: string; timeZone: TimeZone };
  schedule: WeeklySchedule;
  noticeMinutes: number;
  horizonDays: number;
  consultationTypes: PublicConsultationType[];
}

/** Busy time of a doctor: just the interval, no details. */
export interface BusyInterval {
  startsAt: ISODateTime;
  endsAt: ISODateTime;
}

/** What the patient sees on their private booking link. */
export interface BookingView {
  status: "scheduled" | "confirmed" | "completed" | "cancelled" | "no_show";
  startsAt: ISODateTime;
  endsAt: ISODateTime;
  modality: ConsultationModality;
  consultationName: string;
  price: Money;
  patientFirstName: string;
  doctor: { slug: string; title: string; fullName: string; specialty: string };
  clinic: { name: string; city: string; address: string; timeZone: TimeZone };
  /** Latest moment the patient can still cancel online. */
  cancelUntil: ISODateTime;
}

export const WEEKDAYS = [
  { key: "1", label: "Lunes", short: "Lun" },
  { key: "2", label: "Martes", short: "Mar" },
  { key: "3", label: "Miércoles", short: "Mié" },
  { key: "4", label: "Jueves", short: "Jue" },
  { key: "5", label: "Viernes", short: "Vie" },
  { key: "6", label: "Sábado", short: "Sáb" },
  { key: "0", label: "Domingo", short: "Dom" },
] as const;

export const DEFAULT_SCHEDULE: WeeklySchedule = {
  "1": [["09:00", "14:00"], ["16:00", "19:00"]],
  "2": [["09:00", "14:00"], ["16:00", "19:00"]],
  "3": [["09:00", "14:00"], ["16:00", "19:00"]],
  "4": [["09:00", "14:00"], ["16:00", "19:00"]],
  "5": [["09:00", "14:00"], ["16:00", "19:00"]],
  "6": [["09:00", "13:00"]],
};

const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$|^24:00$/;

/** Minutes since midnight of an "HH:MM" value, or null if invalid. */
export function clockMinutes(value: string): number | null {
  if (!CLOCK.test(value)) return null;
  const [h, m] = value.split(":").map(Number) as [number, number];
  return h * 60 + m;
}

/** Keeps only well-formed, non-overlapping ranges, sorted. Unknown keys are dropped. */
export function normalizeSchedule(input: unknown): WeeklySchedule {
  const result: WeeklySchedule = {};
  if (!input || typeof input !== "object") return result;
  for (const { key } of WEEKDAYS) {
    const ranges = (input as Record<string, unknown>)[key];
    if (!Array.isArray(ranges)) continue;
    const valid = ranges
      .filter(
        (range): range is [string, string] =>
          Array.isArray(range) && typeof range[0] === "string" && typeof range[1] === "string",
      )
      .filter(([start, end]) => {
        const a = clockMinutes(start);
        const b = clockMinutes(end);
        return a !== null && b !== null && b > a;
      })
      .sort((x, y) => x[0].localeCompare(y[0]));
    // A range that starts before the end of the last kept one is dropped (not merged).
    const merged: [string, string][] = [];
    for (const range of valid) {
      const last = merged[merged.length - 1];
      if (!last || range[0] >= last[1]) merged.push(range);
    }
    if (merged.length > 0) result[key] = merged;
  }
  return result;
}

export function hasOpeningHours(schedule: WeeklySchedule) {
  return Object.values(schedule).some((ranges) => (ranges?.length ?? 0) > 0);
}

/** "dra-lucia-herrera" from "Dra. Lucía Herrera". */
export function slugify(text: string) {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

export function isValidSlug(slug: string) {
  return /^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug) && slug.length >= 3 && slug.length <= 60;
}

export const NOTICE_OPTIONS = [
  { value: 0, label: "Sin mínimo" },
  { value: 60, label: "1 hora antes" },
  { value: 120, label: "2 horas antes" },
  { value: 240, label: "4 horas antes" },
  { value: 720, label: "12 horas antes" },
  { value: 1440, label: "1 día antes" },
  { value: 2880, label: "2 días antes" },
] as const;

export const HORIZON_OPTIONS = [
  { value: 7, label: "1 semana" },
  { value: 14, label: "2 semanas" },
  { value: 30, label: "1 mes" },
  { value: 60, label: "2 meses" },
  { value: 90, label: "3 meses" },
] as const;

/** "Calle 1, Monterrey, N.L." without repeating the city when the address already includes it. */
export function fullAddress(address: string, city: string) {
  if (!address) return city;
  return address.toLowerCase().includes(city.split(",")[0]!.trim().toLowerCase()) ? address : `${address}, ${city}`;
}
