/**
 * Builds the fictional demo dataset that `load_sample_data` loads into a real, empty practice.
 * Rows carry sample keys (the demo ids) and references by key, never database ids or the doctor:
 * the database creates every id, resolves consultation types by name and takes the patient of a
 * payment or invoice from its appointment or payment.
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
import type { AppointmentStatus, BookingChannel, ConsultationModality, PaymentMethod, PaymentStatus } from "@/lib/domain/types";

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/** Mirrors of the limits in `load_sample_data` (the demo dataset is well below each one). */
export const SAMPLE_LIMITS = { patients: 200, appointments: 2500, transactions: 2000, invoices: 800 } as const;

export interface SamplePatientRow {
  key: string;
  first_name: string;
  last_name: string;
  date_of_birth: string;
  email: string;
  phone: string;
  created_at: string;
}

export interface SampleAppointmentRow {
  key: string;
  patient_key: string;
  /** Name of one of the practice's consultation types (created at onboarding). */
  consultation_type: string;
  starts_at: string;
  ends_at: string;
  status: AppointmentStatus;
  modality: ConsultationModality;
  channel: BookingChannel;
  external_booking_id: string | null;
  reminder_sent_at: string | null;
  reminder_confirmed_at: string | null;
}

export interface SampleTransactionRow {
  key: string;
  appointment_key: string;
  /** Minor units (centavos). */
  amount: number;
  status: PaymentStatus;
  method: PaymentMethod;
  created_at: string;
  settled_at: string | null;
}

export interface SampleInvoiceRow {
  key: string;
  transaction_key: string;
  folio: string;
  uuid: string;
  issued_at: string;
  receiver_rfc: string;
  receiver_name: string;
  receiver_tax_regime: string;
  receiver_postal_code: string;
  receiver_cfdi_use: string;
  receiver_email: string;
  subtotal_amount: number;
  isr_withheld: number;
}

/** The single argument of `load_sample_data`. */
export interface SampleData {
  patients: SamplePatientRow[];
  appointments: SampleAppointmentRow[];
  transactions: SampleTransactionRow[];
  invoices: SampleInvoiceRow[];
}

/** Names of the consultation types the sample appointments use. */
export const SAMPLE_TYPE_NAMES: readonly string[] = sampleTypes.map((type) => type.name);

export function buildSampleData(input: {
  now: Date;
  /** Clinic time zone (`clinics.time_zone`). */
  timeZone: TimeZone;
}): SampleData {
  const { now, timeZone } = input;
  const typeName = (sampleTypeId: string) => sampleTypes.find((type) => type.id === sampleTypeId)?.name ?? "";

  const dataset = generateDataset();
  const invoices = generateSampleInvoices(dataset.transactions, dataset.patients);

  // Whole weeks, rounded down: the dataset's "today" never lands in the future,
  // so no appointment marked as completed appears after the real now.
  const weeks = Math.floor((now.getTime() - DEMO_NOW.getTime()) / WEEK_MS) * WEEK_MS;
  const shift = (value: string): string => {
    const moved = Date.parse(value) + weeks;
    const subMinute = ((moved % 60_000) + 60_000) % 60_000;
    const clinicTime = fromWallClock(wallClock(new Date(moved), DEMO_TIME_ZONE), timeZone);
    return new Date(clinicTime.getTime() + subMinute).toISOString();
  };
  // Things that already happened (sign-up, reminders, payments, invoices) never after `now`:
  // the clinic's zone can move the demo clock a few hours forward, and `load_sample_data`
  // rejects them in the future.
  const past = (value: string): string => {
    const moved = shift(value);
    return Date.parse(moved) > now.getTime() ? now.toISOString() : moved;
  };
  const pastOrNull = (value: string | null | undefined) => (value ? past(value) : null);

  return {
    patients: dataset.patients.map((p) => ({
      key: p.id,
      first_name: p.firstName,
      last_name: p.lastName,
      date_of_birth: p.dateOfBirth,
      email: p.email,
      phone: p.phone,
      created_at: past(p.createdAt),
    })),
    appointments: dataset.appointments.map((a) => ({
      key: a.id,
      patient_key: a.patientId,
      consultation_type: typeName(a.consultationTypeId),
      starts_at: shift(a.startsAt),
      ends_at: shift(a.endsAt),
      status: a.status,
      modality: a.modality,
      channel: a.channel,
      external_booking_id: a.externalBookingId ?? null,
      reminder_sent_at: pastOrNull(a.reminder?.sentAt),
      reminder_confirmed_at: pastOrNull(a.reminder?.confirmedAt),
    })),
    transactions: dataset.transactions.map((t) => ({
      key: t.id,
      appointment_key: t.appointmentId,
      amount: t.amount.amount,
      status: t.status,
      method: t.method,
      created_at: past(t.createdAt),
      settled_at: pastOrNull(t.settledAt),
    })),
    invoices: invoices.map((i) => ({
      key: i.id,
      transaction_key: i.transactionId,
      folio: i.folio,
      uuid: i.uuid,
      issued_at: past(i.issuedAt),
      receiver_rfc: i.receiver.rfc,
      receiver_name: i.receiver.name,
      receiver_tax_regime: i.receiver.taxRegime,
      receiver_postal_code: i.receiver.postalCode,
      receiver_cfdi_use: i.receiver.cfdiUse,
      receiver_email: i.receiver.email,
      subtotal_amount: i.subtotal.amount,
      isr_withheld: i.isrWithheld,
    })),
  };
}

/** True if every array is within the limits `load_sample_data` accepts. */
export function withinSampleLimits(data: SampleData): boolean {
  return (
    data.patients.length >= 1 &&
    data.patients.length <= SAMPLE_LIMITS.patients &&
    data.appointments.length <= SAMPLE_LIMITS.appointments &&
    data.transactions.length <= SAMPLE_LIMITS.transactions &&
    data.invoices.length <= SAMPLE_LIMITS.invoices
  );
}
