/**
 * Sample access log ("bitácora") for the demo: derived from the fictional
 * patients, appointments, transactions and invoices, with its own random stream
 * so the rest of the dataset is unaffected. Covers the 30 days before DEMO_NOW;
 * ids grow with time (the newest line has the highest id).
 *
 * Like the real log, it holds no personal values: only who/what/when and the
 * names of changed columns. `patientName` is filled in from the dataset.
 *
 * Each online booking with a sample consent event (mock/consents.ts) gets a
 * `create consent` line with origin `public_booking`, at the consent's instant,
 * right after the appointment line (as `book_appointment` does, ADR 005).
 * Each in-clinic event (the demo's revocation) gets a `create consent` line
 * with origin `app`, as `privacy_consent_revoke` does (ADR 006 §4).
 */
import { DEMO_NOW } from "@/lib/config";
import type { ActivityAction, ActivityEntity, ActivityEntry, ActivityOrigin } from "@/lib/domain/activity";
import type { PrivacyConsent } from "@/lib/domain/privacy";
import type { Appointment, ID, Invoice, Patient, Transaction } from "@/lib/domain/types";
import { createRandom } from "./random";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const WINDOW_DAYS = 30;
/** Keep the demo log small: the newest lines win. */
const MAX_ENTRIES = 800;

export interface ActivityDataset {
  patients: Patient[];
  appointments: Appointment[];
  transactions: Transaction[];
  invoices: Invoice[];
  /** Sample consent events; without them no consent lines are generated. */
  consents?: readonly PrivacyConsent[];
}

interface Draft {
  at: number;
  action: ActivityAction;
  entity: ActivityEntity;
  entityId: ID;
  patientId: ID;
  origin: ActivityOrigin;
  changedFields?: string[];
}

export function generateSampleActivity(dataset: ActivityDataset, seed = 20261113): ActivityEntry[] {
  const random = createRandom(seed);
  const now = DEMO_NOW.getTime();
  const from = now - WINDOW_DAYS * DAY;
  const drafts: Draft[] = [];
  const add = (draft: Draft) => drafts.push(draft);

  const patientsById = new Map(dataset.patients.map((patient) => [patient.id, patient]));
  const transactionByAppointment = new Map(dataset.transactions.map((txn) => [txn.appointmentId, txn]));
  const transactionsById = new Map(dataset.transactions.map((txn) => [txn.id, txn]));
  const consentByAppointment = new Map<ID, PrivacyConsent>();
  for (const consent of dataset.consents ?? []) {
    if (consent.appointmentId !== null && consent.channel === "online_booking") consentByAppointment.set(consent.appointmentId, consent);
  }
  const firstAppointment = new Map<ID, ID>();
  for (const apt of [...dataset.appointments].sort((a, b) => a.startsAt.localeCompare(b.startsAt))) {
    if (!firstAppointment.has(apt.patientId)) firstAppointment.set(apt.patientId, apt.id);
  }

  for (const apt of dataset.appointments) {
    const patient = patientsById.get(apt.patientId);
    if (!patient) continue;
    const startsAt = Date.parse(apt.startsAt);
    const endsAt = Date.parse(apt.endsAt);
    const txn = transactionByAppointment.get(apt.id);
    const isMarketplace = apt.channel === "marketplace";
    const bookingOrigin: ActivityOrigin = isMarketplace ? "public_booking" : "app";
    const base = { patientId: apt.patientId };

    // Booking: the patient's first appointment is booked when the patient is created.
    let bookedAt: number;
    if (firstAppointment.get(apt.patientId) === apt.id) {
      const patientCreatedAt = Date.parse(patient.createdAt);
      add({ ...base, at: patientCreatedAt, action: "create", entity: "patient", entityId: patient.id, origin: bookingOrigin });
      bookedAt = patientCreatedAt + 20_000;
    } else if (isMarketplace && txn) {
      bookedAt = Date.parse(txn.createdAt) - random.int(1, 5) * MINUTE;
    } else {
      bookedAt = startsAt - random.int(2, 12) * DAY - random.int(0, 8 * 60) * MINUTE;
    }
    bookedAt = Math.min(bookedAt, startsAt - 30 * MINUTE);
    // The consent is recorded in the same transaction as the booking: same instant, after it.
    const consent = isMarketplace ? consentByAppointment.get(apt.id) : undefined;
    if (consent) bookedAt = Date.parse(consent.occurredAt);
    add({ ...base, at: bookedAt, action: "create", entity: "appointment", entityId: apt.id, origin: bookingOrigin });
    if (consent) {
      add({ ...base, at: bookedAt, action: "create", entity: "consent", entityId: consent.id, origin: "public_booking" });
    }
    if (isMarketplace && random.chance(0.4)) {
      add({ ...base, at: bookedAt + random.int(1, 30) * MINUTE, action: "view", entity: "appointment", entityId: apt.id, origin: "booking_link" });
    }

    // Prepaid marketplace charge: recorded by the payment platform right after booking.
    if (txn && isMarketplace) {
      const at = Math.max(Date.parse(txn.createdAt), bookedAt + MINUTE);
      add({ ...base, at, action: "create", entity: "transaction", entityId: txn.id, origin: "system" });
    }

    if (apt.status === "completed") {
      add({ ...base, at: startsAt - random.int(2, 10) * MINUTE, action: "view", entity: "patient", entityId: patient.id, origin: "app" });
      if (random.chance(0.05)) {
        add({
          ...base,
          at: startsAt + random.int(1, 5) * MINUTE,
          action: "update",
          entity: "patient",
          entityId: patient.id,
          origin: "app",
          changedFields: [random.pick(["email", "phone"])],
        });
      }
      if (random.chance(0.2)) {
        add({ ...base, at: endsAt - 4 * MINUTE, action: "view", entity: "appointment", entityId: apt.id, origin: "app" });
      }
      add({ ...base, at: endsAt - 2 * MINUTE, action: "update", entity: "appointment", entityId: apt.id, origin: "app", changedFields: ["status"] });
      if (txn && !isMarketplace) {
        add({ ...base, at: Date.parse(txn.createdAt), action: "create", entity: "transaction", entityId: txn.id, origin: "app" });
        if (random.chance(0.15)) {
          add({ ...base, at: Date.parse(txn.createdAt) + MINUTE, action: "view", entity: "transaction", entityId: txn.id, origin: "app" });
        }
      }
    } else if (apt.status === "no_show") {
      add({ ...base, at: endsAt + random.int(5, 30) * MINUTE, action: "update", entity: "appointment", entityId: apt.id, origin: "app", changedFields: ["status"] });
    } else if (apt.status === "cancelled") {
      // Future cancellations already happened: never later than DEMO_NOW.
      const cancelledAt = Math.max(Math.min(startsAt - random.int(1, 3) * DAY, now - random.int(10, 600) * MINUTE), bookedAt + 2 * MINUTE);
      if (isMarketplace && random.chance(0.6)) {
        add({ ...base, at: cancelledAt - MINUTE, action: "view", entity: "appointment", entityId: apt.id, origin: "booking_link" });
        add({ ...base, at: cancelledAt, action: "update", entity: "appointment", entityId: apt.id, origin: "booking_link", changedFields: ["cancelled_at", "status"] });
      } else {
        add({ ...base, at: cancelledAt, action: "update", entity: "appointment", entityId: apt.id, origin: "app", changedFields: ["status"] });
      }
    }

    if (txn?.status === "refunded" && txn.settledAt) {
      add({ ...base, at: Date.parse(txn.settledAt), action: "update", entity: "transaction", entityId: txn.id, origin: "app", changedFields: ["settled_at", "status"] });
    }
  }

  // Self-invoicing: the patient opens the invoice link, then the invoice is issued.
  for (const invoice of dataset.invoices) {
    const txn = transactionsById.get(invoice.transactionId);
    if (!txn) continue;
    const issuedAt = Date.parse(invoice.issuedAt);
    const base = { patientId: invoice.patientId };
    add({ ...base, at: issuedAt + random.int(1, 5) * MINUTE, action: "view", entity: "transaction", entityId: txn.id, origin: "invoice_link" });
    add({ ...base, at: issuedAt + random.int(6, 15) * MINUTE, action: "create", entity: "invoice", entityId: invoice.id, origin: "app" });
  }

  // Consent recorded in the clinic from the panel (no random draw: the rest of the log is unchanged).
  for (const consent of dataset.consents ?? []) {
    if (consent.channel !== "in_clinic") continue;
    add({ patientId: consent.patientId, at: Date.parse(consent.occurredAt), action: "create", entity: "consent", entityId: consent.id, origin: "app" });
  }

  const kept = drafts
    .map((draft, order) => ({ draft, order }))
    .filter(({ draft }) => draft.at >= from && draft.at <= now)
    .sort((a, b) => a.draft.at - b.draft.at || a.order - b.order)
    .slice(-MAX_ENTRIES);

  return kept.map(({ draft }, index) => {
    const patient = patientsById.get(draft.patientId);
    return {
      id: String(index + 1),
      occurredAt: new Date(draft.at).toISOString(),
      action: draft.action,
      entity: draft.entity,
      entityId: draft.entityId,
      patientId: draft.patientId,
      origin: draft.origin,
      byCurrentUser: draft.origin === "app",
      changedFields: draft.action === "update" ? [...(draft.changedFields ?? [])].sort() : [],
      patientName: patient ? `${patient.firstName} ${patient.lastName}` : null,
    };
  });
}
