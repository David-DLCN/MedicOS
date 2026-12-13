/**
 * Privacy consent: types and pure rules.
 *
 * See docs/equipo/decisiones/005-consentimiento-de-datos-de-salud.md. Pure
 * functions only (no clock, no config, no I/O). The consent policy itself
 * (per booking / reuse) lives in SQL, in privacy_consent_policy().
 */
import type { ID, ISODateTime } from "./types";

/** Version of the privacy notice in force. Must be an accepted row of privacy_notice_versions (ADR 005 §1). */
export const PRIVACY_NOTICE_VERSION = "2026-12";
/** Events backfilled from patients.privacy_consent_at (before versions were recorded). */
export const LEGACY_NOTICE_VERSION = "legacy";
/** Mirror of privacy_consent_retention() in SQL. Only for texts. */
export const PRIVACY_CONSENT_RETENTION_YEARS = 5;

export type ConsentEvent = "granted" | "revoked";
export type ConsentChannel = "online_booking" | "in_clinic";
export type ConsentVerification = "unverified" | "verified";

export interface PrivacyConsent {
  id: ID;
  patientId: ID;
  appointmentId: ID | null;
  event: ConsentEvent;
  occurredAt: ISODateTime;
  noticeVersion: string; // "legacy" or "YYYY-MM[-n]"
  channel: ConsentChannel;
  verification: ConsentVerification;
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Newest first: occurredAt desc, then id desc (same order as SQL). Does not mutate the input. */
export function sortConsents(events: readonly PrivacyConsent[]): PrivacyConsent[] {
  return [...events].sort((a, b) => {
    const byTime = Date.parse(b.occurredAt) - Date.parse(a.occurredAt);
    if (byTime !== 0 && !Number.isNaN(byTime)) return byTime;
    return compareText(b.id, a.id);
  });
}

/** Latest event if it is "granted"; null when there are none or the latest is "revoked". */
export function currentConsent(events: readonly PrivacyConsent[]): PrivacyConsent | null {
  const latest = sortConsents(events)[0];
  return latest && latest.event === "granted" ? latest : null;
}

const MONTHS = [
  "enero",
  "febrero",
  "marzo",
  "abril",
  "mayo",
  "junio",
  "julio",
  "agosto",
  "septiembre",
  "octubre",
  "noviembre",
  "diciembre",
] as const;

const VERSION_FORMAT = /^(\d{4})-(\d{2})(?:-(\d+))?$/;

/**
 * "2026-12" -> "diciembre de 2026"; "legacy" -> "anterior a diciembre de 2026";
 * "2026-12-2" -> "diciembre de 2026 (revisión 2)" (the suffix is a same-month
 * revision number); any other value, including a month outside 01-12, is
 * returned as is.
 */
export function noticeVersionLabel(version: string): string {
  if (version === LEGACY_NOTICE_VERSION) return "anterior a diciembre de 2026";
  const match = VERSION_FORMAT.exec(version);
  if (!match) return version;
  const month = MONTHS[Number(match[2]) - 1];
  if (!month) return version;
  const base = `${month} de ${match[1]}`;
  return match[3] ? `${base} (revisión ${Number(match[3])})` : base;
}
