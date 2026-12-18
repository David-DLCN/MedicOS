/**
 * Sample privacy consent events for the demo (ADR 005), derived from the
 * fictional dataset without randomness:
 *
 * - one "granted" event per online booking (`marketplace` appointment): notice
 *   version in force, channel `online_booking`, `unverified` (policy
 *   `per_booking`: every booking records its own event);
 * - one "legacy" event (backfilled, no appointment) for 1 in 5 patients without
 *   online bookings, by index, so the demo shows that label too;
 * - no events for the rest;
 * - one in-clinic revocation (ADR 006 §4) for one patient with two or more
 *   online bookings: the one whose last booking is the most recent (ties by
 *   id). It goes shortly before that last booking, so the demo shows a
 *   revocation followed by an online booking that does not restore consent.
 *
 * The booking instant is the same one the demo access log uses for the
 * appointment and its `create consent` line (mock/activity.ts).
 */
import { DEMO_NOW } from "@/lib/config";
import { LEGACY_NOTICE_VERSION, PRIVACY_NOTICE_VERSION, type PrivacyConsent } from "@/lib/domain/privacy";
import type { Appointment, ID, Patient, Transaction } from "@/lib/domain/types";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/** 1 in LEGACY_EVERY patients without online bookings gets a legacy event. */
const LEGACY_EVERY = 5;

export interface ConsentDataset {
  patients: Patient[];
  appointments: Appointment[];
  transactions: Transaction[];
}

/**
 * When an online booking was made: the patient's first appointment is booked
 * with the patient record (20 s later, as in the log); a later one shortly
 * before its prepaid charge, or 3 days before it starts. Never later than 30
 * minutes before the appointment nor than DEMO_NOW, and never before the
 * patient record exists.
 */
function bookedAt(apt: Appointment, patient: Patient, isFirst: boolean, txn: Transaction | undefined): number {
  const startsAt = Date.parse(apt.startsAt);
  let at: number;
  if (isFirst) at = Date.parse(patient.createdAt) + 20_000;
  else if (txn) at = Date.parse(txn.createdAt) - 3 * MINUTE;
  else at = startsAt - 3 * DAY;
  // createdAt is at least a day before the first appointment and never after DEMO_NOW.
  return Math.max(Math.min(at, startsAt - 30 * MINUTE, DEMO_NOW.getTime()), Date.parse(patient.createdAt));
}

export function generateSampleConsents(dataset: ConsentDataset): PrivacyConsent[] {
  const patientsById = new Map(dataset.patients.map((patient) => [patient.id, patient]));
  const transactionByAppointment = new Map(dataset.transactions.map((txn) => [txn.appointmentId, txn]));
  // Same order (and therefore the same "first appointment") as mock/activity.ts.
  const sorted = [...dataset.appointments].sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  const firstAppointment = new Map<ID, ID>();
  for (const apt of sorted) if (!firstAppointment.has(apt.patientId)) firstAppointment.set(apt.patientId, apt.id);

  const drafts: Omit<PrivacyConsent, "id">[] = [];
  const online = new Set<ID>();
  for (const apt of sorted) {
    if (apt.channel !== "marketplace") continue;
    const patient = patientsById.get(apt.patientId);
    if (!patient) continue;
    online.add(patient.id);
    const at = bookedAt(apt, patient, firstAppointment.get(apt.patientId) === apt.id, transactionByAppointment.get(apt.id));
    drafts.push({
      patientId: patient.id,
      appointmentId: apt.id,
      event: "granted",
      occurredAt: new Date(at).toISOString(),
      noticeVersion: PRIVACY_NOTICE_VERSION,
      channel: "online_booking",
      verification: "unverified",
    });
  }

  // Backfilled events: the date the patient record was created, no appointment (as the migration's backfill).
  dataset.patients
    .filter((patient) => !online.has(patient.id))
    .forEach((patient, index) => {
      if (index % LEGACY_EVERY !== 0) return;
      drafts.push({
        patientId: patient.id,
        appointmentId: null,
        event: "granted",
        occurredAt: new Date(Math.min(Date.parse(patient.createdAt), DEMO_NOW.getTime())).toISOString(),
        noticeVersion: LEGACY_NOTICE_VERSION,
        channel: "online_booking",
        verification: "unverified",
      });
    });

  const revocation = sampleRevocation(drafts);
  if (revocation) drafts.push(revocation);

  return drafts
    .sort((a, b) => a.occurredAt.localeCompare(b.occurredAt) || a.patientId.localeCompare(b.patientId))
    .map((draft, index) => ({ id: `cns_${String(index + 1).padStart(5, "0")}`, ...draft }));
}

/**
 * The demo's revocation: recorded in the clinic before the patient's last online booking (two days
 * before it, or halfway since the previous booking if that is closer). Deterministic; null when no
 * patient has two online bookings.
 */
function sampleRevocation(drafts: readonly Omit<PrivacyConsent, "id">[]): Omit<PrivacyConsent, "id"> | null {
  const online = new Map<ID, number[]>();
  for (const draft of drafts) {
    if (draft.channel !== "online_booking" || draft.appointmentId === null) continue;
    const times = online.get(draft.patientId) ?? [];
    times.push(Date.parse(draft.occurredAt));
    online.set(draft.patientId, times);
  }
  let chosen: { patientId: ID; previous: number; last: number } | null = null;
  for (const [patientId, times] of online) {
    if (times.length < 2) continue;
    const [previous, last] = [...times].sort((a, b) => a - b).slice(-2);
    // Two bookings at the same instant leave no room for a revocation in between.
    if (last - previous < 2 * MINUTE) continue;
    if (!chosen || last > chosen.last || (last === chosen.last && patientId < chosen.patientId)) {
      chosen = { patientId, previous, last };
    }
  }
  if (!chosen) return null;
  const at = chosen.last - Math.min(2 * DAY, Math.floor((chosen.last - chosen.previous) / 2));
  return {
    patientId: chosen.patientId,
    appointmentId: null,
    event: "revoked",
    occurredAt: new Date(at).toISOString(),
    noticeVersion: PRIVACY_NOTICE_VERSION,
    channel: "in_clinic",
    verification: "unverified",
  };
}
