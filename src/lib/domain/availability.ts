/**
 * Free appointment times from the doctor's weekly hours, minus busy time.
 * The database re-checks every booking (book_appointment), so this only has
 * to be right for display; it never has to be trusted.
 */
import { clockMinutes, type BusyInterval, type WeeklySchedule } from "./booking";
import { addDays, atClockTime, localWeekday, startOfDay, toISODate } from "./dates";
import type { TimeZone } from "./time-zones";
import type { ISODate } from "./types";

const MINUTE = 60 * 1000;

export interface AvailableDay {
  /** Start of the day (clinic calendar). */
  date: Date;
  /** The same day as "YYYY-MM-DD" on the clinic calendar. */
  isoDate: ISODate;
  slots: Date[];
}

/** Slot grid: every 15 min for short visits, every 30 min otherwise. */
export function slotStep(durationMinutes: number) {
  return durationMinutes <= 15 ? 15 : 30;
}

export function availableDays(options: {
  schedule: WeeklySchedule;
  durationMinutes: number;
  busy: BusyInterval[];
  now: Date;
  noticeMinutes: number;
  horizonDays: number;
  /** First day to show (any instant in it). */
  from: Date;
  days: number;
  /** Clinic time zone: schedules are read on its clock, also on daylight-saving days. */
  timeZone: TimeZone;
}): AvailableDay[] {
  const { schedule, durationMinutes, now, noticeMinutes, horizonDays, timeZone } = options;
  const earliest = now.getTime() + noticeMinutes * MINUTE;
  const latest = now.getTime() + horizonDays * 24 * 60 * MINUTE;
  const busy = options.busy.map((b) => [Date.parse(b.startsAt), Date.parse(b.endsAt)] as const);
  const stepMinutes = slotStep(durationMinutes);
  const length = durationMinutes * MINUTE;
  const first = startOfDay(options.from, timeZone);

  return Array.from({ length: options.days }, (_, index) => {
    const date = addDays(first, index, timeZone);
    const isoDate = toISODate(date, timeZone);
    const slots: Date[] = [];
    // On the spring-forward day two clock times (02:00 and 03:00) are the same instant: keep it once.
    const seen = new Set<number>();
    for (const [start, end] of schedule[String(localWeekday(date, timeZone))] ?? []) {
      const open = clockMinutes(start) ?? 0;
      const close = clockMinutes(end) ?? 0;
      // Walk the clock (not elapsed time) so a day with a time change keeps its wall-clock slots.
      for (let minute = open; minute + durationMinutes <= close; minute += stepMinutes) {
        const at = atClockTime(isoDate, minute, timeZone).getTime();
        if (seen.has(at)) continue;
        seen.add(at);
        if (at < earliest || at > latest) continue;
        if (busy.some(([bStart, bEnd]) => bStart < at + length && bEnd > at)) continue;
        slots.push(new Date(at));
      }
    }
    return { date, isoDate, slots };
  });
}

/** First free time from `from` on, looking `days` ahead; null if none. */
export function nextAvailable(options: Parameters<typeof availableDays>[0]) {
  for (const day of availableDays(options)) {
    if (day.slots.length > 0) return day.slots[0]!;
  }
  return null;
}
