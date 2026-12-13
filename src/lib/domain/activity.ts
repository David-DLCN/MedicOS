/**
 * Access log ("bitácora de acceso"): types and pure query logic.
 *
 * See docs/equipo/decisiones/002-bitacora-de-acceso.md. The log never holds
 * personal or clinical values: only who/what/when and the NAMES of changed
 * columns. Pure functions only (no clock, no config, no I/O).
 */
import { toISODate } from "./dates";
import type { TimeZone } from "./time-zones";
import type { ID, ISODate, ISODateTime } from "./types";

export type ActivityAction = "view" | "create" | "update" | "delete";
export type ActivityEntity = "patient" | "appointment" | "transaction" | "invoice" | "consent";
export type ActivityOrigin = "app" | "public_booking" | "booking_link" | "invoice_link" | "system";
/** Entities whose detail screen can be opened (and therefore recorded as a view). */
export type ViewableEntity = "patient" | "appointment" | "transaction";
export type ActivityKind = "all" | "views" | "changes";

export interface ActivityEntry {
  /** Increasing integer as text; also the pagination cursor. */
  id: string;
  /** ISO UTC. */
  occurredAt: ISODateTime;
  action: ActivityAction;
  entity: ActivityEntity;
  entityId: ID;
  patientId: ID | null;
  origin: ActivityOrigin;
  /** actor_user_id equals the session user. */
  byCurrentUser: boolean;
  /** Column names (snake_case); [] unless action is "update". */
  changedFields: string[];
  /** Resolved when reading; null if the patient no longer exists. */
  patientName: string | null;
}

export interface ActivityQuery {
  kind: ActivityKind;
  patientId?: ID;
  /** Cursor: only entries with id < before. */
  before?: string;
  limit: number;
}

export interface ActivityPage {
  entries: ActivityEntry[];
  /** Id of the last entry when there are more; null otherwise. */
  nextCursor: string | null;
}

export interface ActivityDayGroup {
  /** Clinic-calendar date, "YYYY-MM-DD". */
  day: ISODate;
  entries: ActivityEntry[];
}

export const ACCESS_LOG_RETENTION_YEARS = 5;
export const ACTIVITY_PAGE_SIZE = 50;

const DIGITS = /^\d{1,19}$/;

/** Numeric comparison of log ids (as text, up to bigint range): negative if a < b. */
export function compareActivityIds(a: string, b: string): number {
  const x = BigInt(a);
  const y = BigInt(b);
  return x < y ? -1 : x > y ? 1 : 0;
}

/**
 * Filter and paginate a log: id descending, `views` -> action "view",
 * `changes` -> the other three, `patientId` by equality, `before` -> id < before.
 * Same semantics as the SQL query. Entries with a non-numeric id are skipped;
 * a non-numeric `before` or a `limit` below 1 yields an empty page.
 */
export function queryActivity(entries: readonly ActivityEntry[], query: ActivityQuery): ActivityPage {
  const empty: ActivityPage = { entries: [], nextCursor: null };
  const limit = Math.floor(query.limit);
  if (!Number.isFinite(limit) || limit < 1) return empty;
  if (query.before !== undefined && !DIGITS.test(query.before)) return empty;

  const matching = entries.filter((entry) => {
    if (!DIGITS.test(entry.id)) return false;
    if (query.kind === "views" && entry.action !== "view") return false;
    if (query.kind === "changes" && entry.action === "view") return false;
    if (query.patientId !== undefined && entry.patientId !== query.patientId) return false;
    if (query.before !== undefined && compareActivityIds(entry.id, query.before) >= 0) return false;
    return true;
  });
  matching.sort((a, b) => compareActivityIds(b.id, a.id));

  const page = matching.slice(0, limit);
  const last = page[page.length - 1];
  const hasMore = matching.length > limit;
  return { entries: page, nextCursor: hasMore && last ? last.id : null };
}

/**
 * Group consecutive entries by calendar day in the clinic's zone, keeping the
 * given order (newest first when fed from `queryActivity`).
 */
export function groupActivityByDay(
  entries: readonly ActivityEntry[],
  timeZone: TimeZone,
): ActivityDayGroup[] {
  const groups: ActivityDayGroup[] = [];
  for (const entry of entries) {
    const day = toISODate(new Date(entry.occurredAt), timeZone);
    const current = groups[groups.length - 1];
    if (current && current.day === day) current.entries.push(entry);
    else groups.push({ day, entries: [entry] });
  }
  return groups;
}
