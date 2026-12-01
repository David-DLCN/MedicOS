/**
 * Free appointment times from the doctor's weekly hours, minus busy time.
 * The database re-checks every booking (book_appointment), so this only has
 * to be right for display; it never has to be trusted.
 */
import { clockMinutes, type BusyInterval, type WeeklySchedule } from "./booking";
import { addDays, localWeekday, startOfDay } from "./dates";

const MINUTE = 60 * 1000;

export interface AvailableDay {
  /** Start of the day (clinic calendar). */
  date: Date;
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
}): AvailableDay[] {
  const { schedule, durationMinutes, now, noticeMinutes, horizonDays } = options;
  const earliest = now.getTime() + noticeMinutes * MINUTE;
  const latest = now.getTime() + horizonDays * 24 * 60 * MINUTE;
  const busy = options.busy.map((b) => [Date.parse(b.startsAt), Date.parse(b.endsAt)] as const);
  const step = slotStep(durationMinutes) * MINUTE;
  const length = durationMinutes * MINUTE;
  const first = startOfDay(options.from);

  return Array.from({ length: options.days }, (_, index) => {
    const date = addDays(first, index);
    const slots: Date[] = [];
    for (const [start, end] of schedule[String(localWeekday(date))] ?? []) {
      const open = date.getTime() + (clockMinutes(start) ?? 0) * MINUTE;
      const close = date.getTime() + (clockMinutes(end) ?? 0) * MINUTE;
      for (let at = open; at + length <= close; at += step) {
        if (at < earliest || at > latest) continue;
        if (busy.some(([bStart, bEnd]) => bStart < at + length && bEnd > at)) continue;
        slots.push(new Date(at));
      }
    }
    return { date, slots };
  });
}

/** First free time from `from` on, looking `days` ahead; null if none. */
export function nextAvailable(options: Parameters<typeof availableDays>[0]) {
  for (const day of availableDays(options)) {
    if (day.slots.length > 0) return day.slots[0]!;
  }
  return null;
}
