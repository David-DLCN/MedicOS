/**
 * Reads an iCalendar (.ics) file exported from Google Calendar, Outlook or
 * Apple Calendar and returns concrete event occurrences in a time window.
 *
 * - Time zones: events with a TZID use the VTIMEZONE in the file; UTC times
 *   ("Z") are exact; "floating" times (no zone) are read as clinic wall time (in the clinic's time zone).
 * - All-day events cover the whole clinic day(s).
 * - Recurring events (RRULE) are expanded, honouring EXDATE and moved
 *   occurrences (RECURRENCE-ID overrides).
 */
import ICAL from "ical.js";
import { addDays, fromWallClock } from "@/lib/domain/dates";
import type { TimeZone } from "@/lib/domain/time-zones";

export interface IcsEvent {
  /** UID of the event in the source calendar (same for every occurrence). */
  uid: string;
  title: string;
  location: string;
  startsAt: string;
  endsAt: string;
  allDay: boolean;
}

export interface IcsParseResult {
  events: IcsEvent[];
  /** Occurrences dropped because they fall outside the window or exceed the limit. */
  skipped: number;
  truncated: boolean;
}

export class IcsError extends Error {}

/** Converts an ICAL.Time to a real instant, reading floating/all-day values as clinic wall time. */
function toInstant(time: ICAL.Time, timeZone: TimeZone) {
  const floating = time.isDate || !time.zone || time.zone.tzid === "floating";
  if (!floating) return time.toJSDate();
  const instant = fromWallClock(
    { year: time.year, month: time.month, day: time.day, hour: time.isDate ? 0 : time.hour, minute: time.isDate ? 0 : time.minute },
    timeZone,
  );
  return time.isDate ? instant : new Date(instant.getTime() + time.second * 1000);
}

export function parseIcs(
  text: string,
  options: { from: Date; to: Date; timeZone: TimeZone; maxEvents?: number },
): IcsParseResult {
  const { from, to, timeZone, maxEvents = 3000 } = options;
  let root: ICAL.Component;
  try {
    root = new ICAL.Component(ICAL.parse(text));
  } catch {
    throw new IcsError("El archivo no es un calendario .ics válido.");
  }
  if (root.name !== "vcalendar") throw new IcsError("El archivo no es un calendario .ics válido.");

  // Register the file's own time zones so TZID references resolve correctly.
  for (const vtimezone of root.getAllSubcomponents("vtimezone")) {
    try {
      ICAL.TimezoneService.register(vtimezone);
    } catch {
      // A malformed zone falls back to floating time.
    }
  }

  // Group masters and their moved/changed occurrences (RECURRENCE-ID) by UID.
  const masters = new Map<string, ICAL.Event>();
  const exceptions: ICAL.Event[] = [];
  root.getAllSubcomponents("vevent").forEach((component, index) => {
    const event = new ICAL.Event(component);
    if (!event.uid) event.uid = `sin-uid-${index}`;
    if (event.isRecurrenceException()) exceptions.push(event);
    else masters.set(event.uid, event);
  });
  for (const exception of exceptions) {
    const master = masters.get(exception.uid);
    if (master) master.relateException(exception);
    else masters.set(`${exception.uid}#${exception.recurrenceId?.toString()}`, exception);
  }

  const events: IcsEvent[] = [];
  let skipped = 0;
  let truncated = false;

  const push = (event: ICAL.Event, start: ICAL.Time, end: ICAL.Time | null) => {
    const startsAt = toInstant(start, timeZone);
    let endsAt = end ? toInstant(end, timeZone) : start.isDate ? addDays(startsAt, 1, timeZone) : startsAt;
    if (endsAt < startsAt) endsAt = startsAt;
    if (endsAt <= from || startsAt >= to) {
      skipped += 1;
      return;
    }
    if (events.length >= maxEvents) {
      truncated = true;
      skipped += 1;
      return;
    }
    events.push({
      uid: event.uid,
      title: (event.summary ?? "").trim() || "Evento",
      location: (event.location ?? "").trim(),
      startsAt: startsAt.toISOString(),
      endsAt: endsAt.toISOString(),
      allDay: start.isDate,
    });
  };

  for (const event of masters.values()) {
    if (!event.startDate) continue;
    if (!event.isRecurring()) {
      push(event, event.startDate, event.endDate);
      continue;
    }
    const iterator = event.iterator();
    let guard = 0;
    for (let next = iterator.next(); next; next = iterator.next()) {
      if (++guard > 20_000) break; // runaway rule protection
      if (toInstant(next, timeZone) >= to) break;
      const details = event.getOccurrenceDetails(next);
      if (toInstant(details.endDate, timeZone) <= from) continue;
      push(details.item, details.startDate, details.endDate);
      if (truncated) break;
    }
  }

  events.sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  return { events, skipped, truncated };
}
