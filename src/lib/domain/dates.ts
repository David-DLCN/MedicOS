/**
 * Calendar helpers in a clinic's time zone.
 *
 * Instants are stored in UTC. Every function that reasons about the clinic's
 * calendar ("today", "this month", "09:00") takes the IANA zone as its LAST,
 * required argument; nothing here reads global configuration. Zones come from
 * `Clinic.timeZone` (see time-zones.ts); the demo uses "UTC".
 *
 * Daylight saving: "adding days" means calendar days (same clock time), not 24 h.
 * A clock time that does not exist (spring forward) moves forward; one that
 * happens twice (fall back) resolves to its first instant.
 */
import { intlTimeZone, type TimeZone } from "./time-zones";
import type { ISODate } from "./types";

export interface WallClock {
  year: number;
  /** 1–12. */
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  /** 0 = Sunday … 6 = Saturday. */
  weekday: number;
}

const MINUTE_MS = 60_000;
const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: TimeZone) {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: intlTimeZone(timeZone),
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    });
    formatters.set(timeZone, formatter);
  }
  return formatter;
}

/** Calendar and clock fields of an instant, as read on the wall in `timeZone`. */
export function wallClock(date: Date, timeZone: TimeZone): WallClock {
  const fields: Record<string, number> = {};
  for (const part of formatterFor(timeZone).formatToParts(date)) {
    if (part.type !== "literal") fields[part.type] = Number(part.value);
  }
  const year = fields.year!;
  const month = fields.month!;
  const day = fields.day!;
  return {
    year,
    month,
    day,
    hour: fields.hour! % 24,
    minute: fields.minute!,
    second: fields.second!,
    weekday: new Date(Date.UTC(year, month - 1, day)).getUTCDay(),
  };
}

/** Minutes east of UTC at that instant (Tijuana in winter: -480). */
export function offsetMinutes(date: Date, timeZone: TimeZone): number {
  const w = wallClock(date, timeZone);
  const asUtc = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second);
  const seconds = Math.floor(date.getTime() / 1000) * 1000;
  return Math.round((asUtc - seconds) / MINUTE_MS);
}

/**
 * The instant at which the wall in `timeZone` reads the given date and time.
 * Fields may overflow (day 32, hour 24, month 13): they roll over like `Date.UTC`.
 */
export function fromWallClock(
  wall: { year: number; month: number; day: number; hour?: number; minute?: number },
  timeZone: TimeZone,
): Date {
  const guess = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour ?? 0, wall.minute ?? 0);
  // Offsets a day before and after bracket any single transition near `guess`.
  const before = offsetMinutes(new Date(guess - 24 * 60 * MINUTE_MS), timeZone);
  const after = offsetMinutes(new Date(guess + 24 * 60 * MINUTE_MS), timeZone);
  if (before === after) return new Date(guess - before * MINUTE_MS);

  const valid = [before, after]
    .map((offset) => guess - offset * MINUTE_MS)
    .filter((instant) => {
      const w = wallClock(new Date(instant), timeZone);
      return Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute) === guess;
    });
  // Repeated hour: the earliest instant. Missing hour: read it with the offset
  // from before the jump, which lands the same minutes later (02:30 → 03:30).
  return new Date(valid.length > 0 ? Math.min(...valid) : guess - before * MINUTE_MS);
}

/** First instant of the clinic's calendar day containing `date`. */
export function startOfDay(date: Date, timeZone: TimeZone): Date {
  const w = wallClock(date, timeZone);
  return fromWallClock({ year: w.year, month: w.month, day: w.day }, timeZone);
}

/** Same clock time `days` calendar days later (not 24 h steps). Sub-minute parts are kept. */
export function addDays(date: Date, days: number, timeZone: TimeZone): Date {
  const w = wallClock(date, timeZone);
  const moved = fromWallClock(
    { year: w.year, month: w.month, day: w.day + days, hour: w.hour, minute: w.minute },
    timeZone,
  );
  const subMinute = ((date.getTime() % MINUTE_MS) + MINUTE_MS) % MINUTE_MS;
  return new Date(moved.getTime() + subMinute);
}

export function startOfMonth(date: Date, timeZone: TimeZone): Date {
  const w = wallClock(date, timeZone);
  return fromWallClock({ year: w.year, month: w.month, day: 1 }, timeZone);
}

/** First day of the month `months` away (as before: always day 1). */
export function addMonths(date: Date, months: number, timeZone: TimeZone): Date {
  const w = wallClock(date, timeZone);
  return fromWallClock({ year: w.year, month: w.month + months, day: 1 }, timeZone);
}

export function isSameDay(a: Date, b: Date, timeZone: TimeZone): boolean {
  return toISODate(a, timeZone) === toISODate(b, timeZone);
}

export function isWithin(value: string | null, from: Date, to: Date) {
  if (!value) return false;
  const time = Date.parse(value);
  return time >= from.getTime() && time < to.getTime();
}

/** Monday-based week start in the clinic's calendar. */
export function startOfWeek(date: Date, timeZone: TimeZone): Date {
  const w = wallClock(date, timeZone);
  const sinceMonday = (w.weekday + 6) % 7; // Monday = 0
  return fromWallClock({ year: w.year, month: w.month, day: w.day - sinceMonday }, timeZone);
}

const pad = (value: number, length = 2) => String(value).padStart(length, "0");

/** "2026-11-09": the clinic-calendar date of an instant. */
export function toISODate(date: Date, timeZone: TimeZone): ISODate {
  const w = wallClock(date, timeZone);
  return `${pad(w.year, 4)}-${pad(w.month)}-${pad(w.day)}`;
}

/** Parse a strict "YYYY-MM-DD" (clinic calendar) into the instant that day starts; null if invalid. */
export function parseISODate(value: string | undefined | null, timeZone: TimeZone): Date | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const check = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(check.getTime()) || check.toISOString().slice(0, 10) !== value) return null;
  return fromWallClock(
    { year: check.getUTCFullYear(), month: check.getUTCMonth() + 1, day: check.getUTCDate() },
    timeZone,
  );
}

/** Instant at `minutesOfDay` (0–1440) on the clock of that clinic day; 1440 = start of the next day. */
export function atClockTime(day: ISODate, minutesOfDay: number, timeZone: TimeZone): Date {
  const [year, month, dayOfMonth] = day.split("-").map(Number) as [number, number, number];
  return fromWallClock(
    { year, month, day: dayOfMonth, hour: Math.floor(minutesOfDay / 60), minute: minutesOfDay % 60 },
    timeZone,
  );
}

/** Hour of the day (0–23) on the clinic's clock. */
export function localHour(date: Date, timeZone: TimeZone): number {
  return wallClock(date, timeZone).hour;
}

/** Day of the week on the clinic's calendar (0 = Sunday … 6 = Saturday). */
export function localWeekday(date: Date, timeZone: TimeZone): number {
  return wallClock(date, timeZone).weekday;
}

/** Full years between a "YYYY-MM-DD" birth date and `on` (clinic calendar). */
export function ageOn(dateOfBirth: ISODate, on: Date, timeZone: TimeZone): number {
  const [year, month, day] = dateOfBirth.split("-").map(Number) as [number, number, number];
  const w = wallClock(on, timeZone);
  let age = w.year - year;
  if (w.month < month || (w.month === month && w.day < day)) age -= 1;
  return age;
}
