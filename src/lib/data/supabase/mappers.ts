/** Row (snake_case, Postgres) → domain (camelCase) mappers for the Supabase data source. */
import type {
  Appointment,
  CalendarEvent,
  AppointmentStatus,
  BookingChannel,
  Clinic,
  ConsultationModality,
  ConsultationType,
  Doctor,
  Invoice,
  Patient,
  PaymentMethod,
  PaymentStatus,
  Transaction,
} from "@/lib/domain/types";

import { DEFAULT_SCHEDULE, normalizeSchedule } from "@/lib/domain/booking";
import type { ActivityAction, ActivityEntity, ActivityEntry, ActivityOrigin } from "@/lib/domain/activity";
import type { ConsentChannel, ConsentEvent, ConsentVerification, PrivacyConsent } from "@/lib/domain/privacy";
import { DEFAULT_TIME_ZONE, isClinicTimeZone, type ClinicTimeZone } from "@/lib/domain/time-zones";

/* eslint-disable @typescript-eslint/no-explicit-any -- rows come untyped from PostgREST */
type Row = Record<string, any>;

const iso = (value: string | null) => (value === null ? null : new Date(value).toISOString());

/**
 * Clinic time zone from the database. The `clinics_time_zone_allowed` check
 * already limits it to CLINIC_TIME_ZONES; anything else (an older database, a
 * function that does not return it yet) falls back to the default. The log
 * names only where it happened: no clinic, doctor or patient data.
 */
export function toTimeZone(value: unknown, where: string): ClinicTimeZone {
  if (isClinicTimeZone(value)) return value;
  console.warn(`[data] ${where}: clinic time zone missing or not allowed; using ${DEFAULT_TIME_ZONE}.`);
  return DEFAULT_TIME_ZONE;
}

export function toClinic(row: Row): Clinic {
  return {
    id: row.id,
    name: row.name,
    city: row.city,
    address: row.address ?? "",
    timeZone: toTimeZone(row.time_zone, "clinics"),
  };
}

/** `clinic` object returned by public_doctor and booking_view (camelCase JSON). */
export function toPublicClinic(value: unknown, where: string) {
  const clinic: Row = value && typeof value === "object" ? (value as Row) : {};
  return {
    name: String(clinic.name ?? ""),
    city: String(clinic.city ?? ""),
    address: String(clinic.address ?? ""),
    timeZone: toTimeZone(clinic.timeZone, where),
  };
}

export function toDoctor(row: Row): Doctor {
  return {
    id: row.id,
    clinicId: row.clinic_id,
    fullName: row.full_name,
    title: row.title,
    specialty: row.specialty,
    email: row.email,
    phone: row.phone,
    billing: {
      legalName: row.billing_legal_name,
      taxId: row.billing_rfc,
      taxRegime: row.billing_tax_regime,
      postalCode: row.billing_postal_code,
      licenseNumber: row.license_number,
      address: row.billing_address,
    },
    // Columns from the online-booking migration; defaults keep older databases working.
    website: {
      slug: row.slug ?? "",
      bio: row.bio ?? "",
      published: row.published === true,
      schedule: row.schedule ? normalizeSchedule(row.schedule) : DEFAULT_SCHEDULE,
      noticeMinutes: row.booking_notice_minutes ?? 120,
      horizonDays: row.booking_horizon_days ?? 30,
    },
  };
}

export function toConsultationType(row: Row): ConsultationType {
  return {
    id: row.id,
    doctorId: row.doctor_id,
    name: row.name,
    durationMinutes: row.duration_minutes,
    price: { amount: row.price_amount, currency: row.currency },
    modality: row.modality as ConsultationModality,
    active: row.active !== false,
  };
}

export function toPatient(row: Row): Patient {
  return {
    id: row.id,
    doctorId: row.doctor_id,
    firstName: row.first_name,
    lastName: row.last_name,
    dateOfBirth: row.date_of_birth,
    email: row.email,
    phone: row.phone,
    createdAt: iso(row.created_at)!,
  };
}

export function toAppointment(row: Row): Appointment {
  return {
    id: row.id,
    doctorId: row.doctor_id,
    patientId: row.patient_id,
    consultationTypeId: row.consultation_type_id,
    startsAt: iso(row.starts_at)!,
    endsAt: iso(row.ends_at)!,
    status: row.status as AppointmentStatus,
    modality: row.modality as ConsultationModality,
    channel: row.channel as BookingChannel,
    ...(row.external_booking_id ? { externalBookingId: row.external_booking_id } : {}),
    ...(row.reminder_sent_at
      ? {
          reminder: {
            channel: "whatsapp" as const,
            sentAt: iso(row.reminder_sent_at)!,
            ...(row.reminder_confirmed_at ? { confirmedAt: iso(row.reminder_confirmed_at)! } : {}),
          },
        }
      : {}),
  };
}

export function toTransaction(row: Row): Transaction {
  return {
    id: row.id,
    doctorId: row.doctor_id,
    appointmentId: row.appointment_id,
    patientId: row.patient_id,
    amount: { amount: row.amount, currency: row.currency },
    status: row.status as PaymentStatus,
    method: row.method as PaymentMethod,
    createdAt: iso(row.created_at)!,
    settledAt: iso(row.settled_at),
    invoiceToken: row.invoice_token,
  };
}

export function toCalendarEvent(row: Row): CalendarEvent {
  return {
    id: row.id,
    title: row.title,
    location: row.location,
    startsAt: iso(row.starts_at)!,
    endsAt: iso(row.ends_at)!,
    allDay: row.all_day,
    source: row.source,
  };
}

export function toInvoice(row: Row): Invoice {
  return {
    id: row.id,
    transactionId: row.transaction_id,
    patientId: row.patient_id,
    folio: row.folio,
    uuid: row.uuid,
    issuedAt: iso(row.issued_at)!,
    receiver: {
      rfc: row.receiver_rfc,
      name: row.receiver_name,
      taxRegime: row.receiver_tax_regime,
      postalCode: row.receiver_postal_code,
      cfdiUse: row.receiver_cfdi_use,
      email: row.receiver_email,
    },
    subtotal: { amount: row.subtotal_amount, currency: row.currency },
    isrWithheld: row.isr_withheld,
  };
}

const ACTIVITY_ACTIONS: readonly ActivityAction[] = ["view", "create", "update", "delete"];
const ACTIVITY_ENTITIES: readonly ActivityEntity[] = ["patient", "appointment", "transaction", "invoice", "consent"];
const ACTIVITY_ORIGINS: readonly ActivityOrigin[] = ["app", "public_booking", "booking_link", "invoice_link", "system"];

function oneOf<T extends string>(allowed: readonly T[], value: unknown): value is T {
  return typeof value === "string" && (allowed as readonly string[]).includes(value);
}

/**
 * access_log row -> ActivityEntry. `names` maps patient id -> display name
 * (resolved separately; the log never stores names). A value outside the known
 * sets (a newer database) is logged by column only and the line is dropped.
 */
export function toActivityEntry(
  row: Row,
  currentUserId: string | null,
  names: ReadonlyMap<string, string>,
): ActivityEntry | null {
  if (!oneOf(ACTIVITY_ACTIONS, row.action) || !oneOf(ACTIVITY_ENTITIES, row.entity) || !oneOf(ACTIVITY_ORIGINS, row.origin)) {
    console.error("[data] access_log: unknown action, entity or origin; line skipped.");
    return null;
  }
  const patientId: string | null = row.patient_id ?? null;
  return {
    id: String(row.id),
    occurredAt: iso(row.occurred_at)!,
    action: row.action,
    entity: row.entity,
    entityId: row.entity_id,
    patientId,
    origin: row.origin,
    byCurrentUser: currentUserId !== null && row.actor_user_id === currentUserId,
    changedFields: Array.isArray(row.changed_fields) ? row.changed_fields.map(String) : [],
    patientName: patientId ? (names.get(patientId) ?? null) : null,
  };
}

const CONSENT_EVENTS: readonly ConsentEvent[] = ["granted", "revoked"];
const CONSENT_CHANNELS: readonly ConsentChannel[] = ["online_booking", "in_clinic"];
const CONSENT_VERIFICATIONS: readonly ConsentVerification[] = ["unverified", "verified"];

/**
 * privacy_consents row -> PrivacyConsent (ADR 005). Unlike the access log, an
 * unknown catalog value throws: this is the legal record of consent, so a
 * newer database must not be shown as something else nor silently dropped.
 * The message names the column only (no ids, no values).
 */
export function toPrivacyConsent(row: Row): PrivacyConsent {
  if (!oneOf(CONSENT_EVENTS, row.event)) throw new Error("[data] privacy_consents: unknown event");
  if (!oneOf(CONSENT_CHANNELS, row.channel)) throw new Error("[data] privacy_consents: unknown channel");
  if (!oneOf(CONSENT_VERIFICATIONS, row.verification)) throw new Error("[data] privacy_consents: unknown verification");
  if (typeof row.notice_version !== "string" || row.notice_version === "") {
    throw new Error("[data] privacy_consents: missing notice_version");
  }
  return {
    id: row.id,
    patientId: row.patient_id,
    appointmentId: row.appointment_id ?? null,
    event: row.event,
    occurredAt: iso(row.occurred_at)!,
    noticeVersion: row.notice_version,
    channel: row.channel,
    verification: row.verification,
  };
}
