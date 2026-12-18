/**
 * Privacy consent: types and pure rules.
 *
 * See docs/equipo/decisiones/005-consentimiento-de-datos-de-salud.md. Pure
 * functions only (no clock, no config, no I/O). The consent policy itself
 * (per booking / reuse) lives in SQL, in privacy_consent_policy().
 * Trust and revocation: docs/equipo/decisiones/006-confianza-y-revocacion-del-consentimiento.md.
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

/**
 * Trust of each consent event (ADR 006 §1). Mirror of privacy_consent_trust() in SQL
 * (migration 20261212000000_privacy_consent_trust.sql).
 */
export const CONSENT_TRUST = { legacy: 0, online: 1, verified: 2, inClinic: 3 } as const;
export type ConsentTrust = (typeof CONSENT_TRUST)[keyof typeof CONSENT_TRUST];

/** What restores consent after a revocation (ADR 006 §2). */
export type RestorePolicy = "in_clinic" | "verified" | "any_booking";
/** Mirror of privacy_consent_restore_policy() in SQL (checked by test:db). */
export const PRIVACY_CONSENT_RESTORE_POLICY: RestorePolicy = "in_clinic";

export type ConsentStatus = "granted" | "revoked" | "none";
export interface ConsentState {
  status: ConsentStatus;
  /** Event that decides the status; null when there are no events. */
  deciding: PrivacyConsent | null;
  /** Granted events left without effect because a revocation resists them (shown in the history). */
  ignoredAfterRevocation: ID[];
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Milliseconds since the epoch, truncating (never rounding) any fraction beyond
 * milliseconds. Mirror of date_trunc('milliseconds', occurred_at) in SQL: Postgres
 * keeps microseconds and ISO strings may carry 6 decimals (ADR 006 §3, R4).
 */
function truncatedMs(iso: string): number {
  const normalized = iso.replace(/\.(\d+)/, (_, digits: string) => `.${(digits + "00").slice(0, 3)}`);
  const ms = Date.parse(normalized);
  if (Number.isNaN(ms)) throw new Error("invalid_consent_time");
  return ms;
}

/** Trust level of one event. Throws invalid_consent_trust for combinations the table checks forbid. */
export function consentTrust(event: PrivacyConsent): ConsentTrust {
  const legacy = event.noticeVersion === LEGACY_NOTICE_VERSION;
  switch (event.channel) {
    case "in_clinic":
      if (!legacy && event.verification === "unverified") return CONSENT_TRUST.inClinic;
      break;
    case "online_booking":
      if (event.verification === "unverified") return legacy ? CONSENT_TRUST.legacy : CONSENT_TRUST.online;
      if (event.verification === "verified" && !legacy) return CONSENT_TRUST.verified;
      break;
  }
  throw new Error("invalid_consent_trust");
}

/** Resistance of a revocation per policy. Throws invalid_consent_policy for unknown values. */
function revocationResistance(policy: RestorePolicy): ConsentTrust {
  switch (policy) {
    case "in_clinic":
      return CONSENT_TRUST.inClinic;
    case "verified":
      return CONSENT_TRUST.verified;
    case "any_booking":
      return CONSENT_TRUST.online;
    default:
      throw new Error("invalid_consent_policy");
  }
}

/** Oldest first: time truncated to ms, then granted before revoked (a tie favors the revocation), then id. */
function compareChronological(a: PrivacyConsent, b: PrivacyConsent): number {
  const byTime = truncatedMs(a.occurredAt) - truncatedMs(b.occurredAt);
  if (byTime !== 0) return byTime;
  if (a.event !== b.event) return a.event === "granted" ? -1 : 1;
  return compareText(a.id, b.id);
}

/** Newest first: the chronological order reversed (same order as SQL). Does not mutate the input. */
export function sortConsents(events: readonly PrivacyConsent[]): PrivacyConsent[] {
  return [...events].sort((a, b) => compareChronological(b, a));
}

/**
 * Current state with resistance (ADR 006 §3). Mirror of privacy_consent_current in SQL
 * (migration 20261212000000_privacy_consent_trust.sql): walk events oldest to newest; a
 * revocation always decides and sets the resistance of the policy; a grant decides only
 * if its trust is >= the current resistance.
 */
export function consentState(events: readonly PrivacyConsent[], policy: RestorePolicy): ConsentState {
  const revocationRes = revocationResistance(policy); // validate first, even with no events
  let deciding: PrivacyConsent | null = null;
  let resistance = 0;
  const ignoredAfterRevocation: ID[] = [];
  for (const event of [...events].sort(compareChronological)) {
    if (event.event === "revoked") {
      deciding = event;
      resistance = revocationRes;
      continue;
    }
    const trust = consentTrust(event);
    if (trust >= resistance) {
      deciding = event;
      resistance = trust;
    } else if (deciding?.event === "revoked") {
      ignoredAfterRevocation.push(event.id);
    }
  }
  return { status: deciding ? (deciding.event === "granted" ? "granted" : "revoked") : "none", deciding, ignoredAfterRevocation };
}

/** Deciding event if the state is "granted"; null if revoked or no events. Default policy: PRIVACY_CONSENT_RESTORE_POLICY. */
export function currentConsent(
  events: readonly PrivacyConsent[],
  policy: RestorePolicy = PRIVACY_CONSENT_RESTORE_POLICY,
): PrivacyConsent | null {
  const state = consentState(events, policy);
  return state.status === "granted" ? state.deciding : null;
}

/**
 * Ids of one patient's events that retention may delete (ADR 006 §6): older than
 * the cutoff and neither the deciding event nor the newest one. No clock: the caller
 * passes the cutoff. A deleted patient's events are purged by the caller (not modeled here).
 */
export function purgeableConsents(events: readonly PrivacyConsent[], cutoff: ISODateTime, policy: RestorePolicy): ID[] {
  const { deciding } = consentState(events, policy); // validates policy and events
  const cutoffMs = truncatedMs(cutoff);
  const newest = sortConsents(events)[0];
  return events
    .filter((e) => truncatedMs(e.occurredAt) < cutoffMs && e.id !== deciding?.id && e.id !== newest?.id)
    .map((e) => e.id);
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
