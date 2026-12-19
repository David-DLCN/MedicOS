/**
 * Builds the rows that load the fictional demo dataset into a real practice. Patient ids are
 * sample keys only: the database creates the real ids (`load_sample_patients`) and
 * `withPatientIds` rewrites patient_id in the other tables.
 * Pure (no database access) so it can be tested against Postgres directly.
 *
 * Dates move to the current week (whole weeks, so weekdays stay the same) and
 * the dataset's wall-clock times (written in DEMO_TIME_ZONE) are read as the
 * same clock time in the clinic's time zone: a 09:00 demo appointment lands at
 * 09:00 in Tijuana or Cancún, daylight saving included.
 */
import { DEMO_NOW } from "@/lib/config";
import { fromWallClock, wallClock } from "@/lib/domain/dates";
import { DEMO_TIME_ZONE, type TimeZone } from "@/lib/domain/time-zones";
import { generateDataset } from "@/lib/data/mock/generate";
import { generateSampleInvoices } from "@/lib/data/mock/invoices";
import { consultationTypes as sampleTypes } from "@/lib/data/mock/seed";

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

export type SampleTable = "patients" | "appointments" | "transactions" | "invoices";

/** Mirror of the limit in `load_sample_patients` (the demo dataset has 150 patients). */
export const SAMPLE_PATIENT_MAX = 200;

export function buildSampleRows(input: {
  doctorId: string;
  /** Consultation type ids of the practice, by name (created at onboarding). */
  typeIdByName: Map<string, string>;
  now: Date;
  /** Clinic time zone (`clinics.time_zone`). */
  timeZone: TimeZone;
}): [SampleTable, Record<string, unknown>[]][] {
  const { doctorId, typeIdByName, now, timeZone } = input;
  const typeId = (sampleTypeId: string) => {
    const name = sampleTypes.find((type) => type.id === sampleTypeId)?.name ?? "";
    return typeIdByName.get(name);
  };

  const dataset = generateDataset();
  const invoices = generateSampleInvoices(dataset.transactions, dataset.patients);

  // Whole weeks, rounded down: the dataset's "today" never lands in the future,
  // so no appointment marked as completed appears after the real now.
  const weeks = Math.floor((now.getTime() - DEMO_NOW.getTime()) / WEEK_MS) * WEEK_MS;
  const shift = (value: string | null | undefined) => {
    if (!value) return null;
    const moved = Date.parse(value) + weeks;
    const subMinute = ((moved % 60_000) + 60_000) % 60_000;
    const clinicTime = fromWallClock(wallClock(new Date(moved), DEMO_TIME_ZONE), timeZone);
    return new Date(clinicTime.getTime() + subMinute).toISOString();
  };

  const notAfter = (value: string | null, limit: Date) =>
    value && Date.parse(value) > limit.getTime() ? limit.toISOString() : value;

  const ids = new Map<string, string>();
  const idFor = (mockId: string) => {
    let id = ids.get(mockId);
    if (!id) {
      id = crypto.randomUUID();
      ids.set(mockId, id);
    }
    return id;
  };

  return [
    [
      "patients",
      dataset.patients.map((p) => ({
        id: idFor(p.id),
        doctor_id: doctorId,
        first_name: p.firstName,
        last_name: p.lastName,
        date_of_birth: p.dateOfBirth,
        email: p.email,
        phone: p.phone,
        // Never after `now`: the clinic's zone can move the demo clock a few hours forward,
        // and `load_sample_patients` rejects a record created in the future.
        created_at: notAfter(shift(p.createdAt), now),
      })),
    ],
    [
      "appointments",
      dataset.appointments.map((a) => ({
        id: idFor(a.id),
        doctor_id: doctorId,
        patient_id: idFor(a.patientId),
        consultation_type_id: typeId(a.consultationTypeId),
        starts_at: shift(a.startsAt),
        ends_at: shift(a.endsAt),
        status: a.status,
        modality: a.modality,
        channel: a.channel,
        external_booking_id: a.externalBookingId ?? null,
        reminder_sent_at: shift(a.reminder?.sentAt),
        reminder_confirmed_at: shift(a.reminder?.confirmedAt),
      })),
    ],
    [
      "transactions",
      dataset.transactions.map((t) => ({
        id: idFor(t.id),
        doctor_id: doctorId,
        appointment_id: idFor(t.appointmentId),
        patient_id: idFor(t.patientId),
        amount: t.amount.amount,
        currency: t.amount.currency,
        status: t.status,
        method: t.method,
        created_at: shift(t.createdAt),
        settled_at: shift(t.settledAt),
      })),
    ],
    [
      "invoices",
      invoices.map((i) => ({
        doctor_id: doctorId,
        transaction_id: idFor(i.transactionId),
        patient_id: idFor(i.patientId),
        folio: i.folio,
        uuid: i.uuid,
        issued_at: shift(i.issuedAt),
        receiver_rfc: i.receiver.rfc,
        receiver_name: i.receiver.name,
        receiver_tax_regime: i.receiver.taxRegime,
        receiver_postal_code: i.receiver.postalCode,
        receiver_cfdi_use: i.receiver.cfdiUse,
        receiver_email: i.receiver.email,
        subtotal_amount: i.subtotal.amount,
        currency: i.subtotal.currency,
        isr_withheld: i.isrWithheld,
      })),
    ],
  ];
}

/**
 * Rows with patient_id rewritten from the sample key to the id the database created
 * (`load_sample_patients`); null if one has no match. Rows without patient_id stay as they are.
 */
export function withPatientIds(
  rows: Record<string, unknown>[],
  patientIds: Map<string, string>,
): Record<string, unknown>[] | null {
  const linked: Record<string, unknown>[] = [];
  for (const row of rows) {
    if (!("patient_id" in row)) {
      linked.push(row);
      continue;
    }
    const id = typeof row.patient_id === "string" ? patientIds.get(row.patient_id) : undefined;
    if (!id) return null;
    linked.push({ ...row, patient_id: id });
  }
  return linked;
}
