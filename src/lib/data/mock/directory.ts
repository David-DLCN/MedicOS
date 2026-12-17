/**
 * Demo directory: the demo doctor plus other fictional doctors, so the patient
 * side (directory, public page, booking) can be explored without an account.
 * Every name here is invented.
 */
import { DEFAULT_SCHEDULE, type PublicDoctor, type WeeklySchedule } from "@/lib/domain/booking";
import { APP_CONFIG } from "@/lib/config";
import { DEMO_TIME_ZONE } from "@/lib/domain/time-zones";
import { clinic, consultationTypes, doctor } from "./seed";

const currency = APP_CONFIG.currency;

const MORNINGS: WeeklySchedule = {
  "1": [["08:00", "14:00"]],
  "2": [["08:00", "14:00"]],
  "3": [["08:00", "14:00"]],
  "4": [["08:00", "14:00"]],
  "5": [["08:00", "13:00"]],
};
const AFTERNOONS: WeeklySchedule = {
  "1": [["15:00", "20:00"]],
  "2": [["15:00", "20:00"]],
  "3": [["15:00", "20:00"]],
  "4": [["15:00", "20:00"]],
  "5": [["15:00", "20:00"]],
  "6": [["10:00", "14:00"]],
};

/**
 * Deterministic, valid uuid (v4 shape) from a text key. The public booking form validates the type
 * id as a uuid (like the real database), so the demo ids must have that shape too.
 */
export function demoUuid(key: string): string {
  let hex = "";
  for (let round = 0; hex.length < 32; round += 1) {
    let hash = 2166136261 ^ round;
    for (const char of `${round}:${key}`) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619) >>> 0;
    hex += hash.toString(16).padStart(8, "0");
  }
  const h = `${hex.slice(0, 12)}4${hex.slice(13, 16)}${"89ab"[parseInt(hex[16] ?? "0", 16) % 4]}${hex.slice(17, 32)}`;
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

function types(slug: string, list: [string, number, number, "in_person" | "video"][]) {
  return list.map(([name, durationMinutes, pesos, modality], index) => ({
    id: demoUuid(`${slug}-t${index + 1}`),
    name,
    durationMinutes,
    price: { amount: pesos * 100, currency },
    modality,
  }));
}

const main: PublicDoctor = {
  slug: doctor.website.slug,
  title: doctor.title,
  fullName: doctor.fullName,
  specialty: doctor.specialty,
  bio: doctor.website.bio,
  licenseNumber: doctor.billing.licenseNumber,
  published: true,
  clinic: { name: clinic.name, city: clinic.city, address: clinic.address, timeZone: clinic.timeZone },
  schedule: doctor.website.schedule,
  noticeMinutes: doctor.website.noticeMinutes,
  horizonDays: doctor.website.horizonDays,
  consultationTypes: consultationTypes
    .filter((type) => type.active !== false)
    .map(({ id, name, durationMinutes, price, modality }) => ({ id: demoUuid(`${doctor.website.slug}-${id}`), name, durationMinutes, price, modality })),
};

function other(
  slug: string,
  title: string,
  fullName: string,
  specialty: string,
  clinicName: string,
  city: string,
  address: string,
  bio: string,
  schedule: WeeklySchedule,
  offered: [string, number, number, "in_person" | "video"][],
): PublicDoctor {
  return {
    slug,
    title,
    fullName,
    specialty,
    bio,
    licenseNumber: "",
    published: true,
    clinic: { name: clinicName, city, address, timeZone: DEMO_TIME_ZONE },
    schedule,
    noticeMinutes: 120,
    horizonDays: 30,
    consultationTypes: types(slug, offered),
  };
}

export const DEMO_DIRECTORY: PublicDoctor[] = [
  main,
  other(
    "dr-andres-garza", "Dr.", "Andrés Garza Villarreal", "Cardiología", "Cardiología Garza",
    "San Pedro Garza García, N.L.", "Calzada Ejemplo 400, piso 3, San Pedro Garza García, N.L.",
    "Cardiólogo clínico. Valoración preoperatoria, hipertensión, arritmias y prevención cardiovascular. Electrocardiograma en consultorio.",
    MORNINGS,
    [["Primera consulta", 45, 1500, "in_person"], ["Seguimiento", 30, 1100, "in_person"], ["Teleconsulta", 30, 1000, "video"]],
  ),
  other(
    "dra-mariana-trevino", "Dra.", "Mariana Treviño Salinas", "Pediatría", "Consultorio Pediátrico Treviño",
    "Monterrey, N.L.", "Av. Muestra 210, Col. Cumbres, Monterrey, N.L.",
    "Pediatra. Control del niño sano, vacunación, enfermedades respiratorias y orientación a papás primerizos.",
    AFTERNOONS,
    [["Consulta pediátrica", 30, 900, "in_person"], ["Control del niño sano", 30, 800, "in_person"], ["Teleconsulta", 20, 700, "video"]],
  ),
  other(
    "dra-sofia-cantu", "Dra.", "Sofía Cantú Elizondo", "Dermatología", "Dermatología Cantú",
    "San Pedro Garza García, N.L.", "Av. Demostración 1500, local 12, San Pedro Garza García, N.L.",
    "Dermatóloga. Acné, manchas, revisión de lunares y enfermedades de la piel en niños y adultos.",
    DEFAULT_SCHEDULE,
    [["Consulta dermatológica", 30, 1200, "in_person"], ["Revisión de lunares", 30, 1400, "in_person"]],
  ),
  other(
    "dr-rodrigo-martinez", "Dr.", "Rodrigo Martínez Leal", "Ginecología y obstetricia", "Clínica de la Mujer Martínez",
    "Saltillo, COAH", "Blvd. Ejemplo 800, Saltillo, Coah.",
    "Ginecólogo y obstetra. Control prenatal, ultrasonido, revisión anual y planificación familiar.",
    MORNINGS,
    [["Consulta ginecológica", 30, 1000, "in_person"], ["Control prenatal con ultrasonido", 45, 1300, "in_person"]],
  ),
  other(
    "dr-hector-villarreal", "Dr.", "Héctor Villarreal Ríos", "Ortopedia y traumatología", "Ortopedia Villarreal",
    "Chihuahua, CHIH", "Av. Muestra 33, Chihuahua, Chih.",
    "Ortopedista. Lesiones deportivas, dolor de rodilla y columna, fracturas y rehabilitación.",
    AFTERNOONS,
    [["Primera consulta", 40, 1100, "in_person"], ["Revisión de estudios", 20, 700, "in_person"]],
  ),
  other(
    "dra-paola-saenz", "Dra.", "Paola Sáenz Garza", "Psiquiatría", "Consultorio Sáenz",
    "Monterrey, N.L.", "Av. Ejemplo 77, Col. Del Valle, Monterrey, N.L.",
    "Psiquiatra. Ansiedad, depresión y trastornos del sueño. Consulta presencial o por videollamada.",
    DEFAULT_SCHEDULE,
    [["Primera consulta", 60, 1600, "in_person"], ["Seguimiento", 45, 1200, "in_person"], ["Videoconsulta", 45, 1200, "video"]],
  ),
];

/**
 * Deterministic busy time for the other demo doctors (the demo doctor uses her real agenda).
 * `dayStart` is a day start in DEMO_TIME_ZONE (UTC), so whole hours are exact.
 */
export function demoBusySlots(slug: string, dayStart: Date): [number, number][] {
  let hash = 0;
  for (const char of slug + dayStart.toISOString().slice(0, 10)) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  const blocks: [number, number][] = [];
  for (let hour = 8; hour < 20; hour += 1) {
    hash = (hash * 1103515245 + 12345) >>> 0;
    if (hash % 100 < 45) {
      const start = dayStart.getTime() + hour * 3600000;
      blocks.push([start, start + 3600000]);
    }
  }
  return blocks;
}
