/**
 * Core domain model for MedicOS.
 *
 * These types are the contract between the UI and the data layer. The mock
 * data and, later, the Supabase repositories must both produce exactly these
 * shapes, so the UI never needs to know where data comes from.
 *
 * Conventions:
 * - IDs are opaque strings (UUIDs once persisted).
 * - Timestamps are ISO-8601 strings in UTC.
 * - Money is always stored in minor units (cents) together with its currency.
 */

import type { DoctorWebsite } from "./booking";
import type { TimeZone } from "./time-zones";

export type ID = string;
export type ISODateTime = string;
export type ISODate = string; // YYYY-MM-DD

export interface Money {
  /** Amount in minor units (e.g. cents). */
  amount: number;
  /** ISO-4217 currency code. */
  currency: string;
}

// ---------------------------------------------------------------------------
// Providers
// ---------------------------------------------------------------------------

/** A clinic or independent practice. One doctor may belong to one clinic for now. */
export interface Clinic {
  id: ID;
  name: string;
  city: string;
  /** Street address shown to patients on the public page. */
  address: string;
  /** IANA zone of the clinic ("UTC" in the demo); every date is read on its clock. */
  timeZone: TimeZone;
}

export type ConsultationModality = "in_person" | "video";

/** A bookable service offered by a doctor (future marketplace "product"). */
export interface ConsultationType {
  id: ID;
  doctorId: ID;
  name: string;
  durationMinutes: number;
  price: Money;
  modality: ConsultationModality;
  /** Inactive types stay for history but are no longer offered. Defaults to true. */
  active?: boolean;
}

/** Fiscal data printed on receipts and CFDI invoices (Mexico, SAT). */
export interface DoctorBilling {
  /** Legal name the invoices are issued under (as registered with the SAT). */
  legalName: string;
  /** RFC of the issuer. */
  taxId: string;
  /** SAT fiscal regime, e.g. "612". */
  taxRegime: string;
  /** Postal code of the fiscal address (required by CFDI 4.0). */
  postalCode: string;
  /** Cédula profesional. */
  licenseNumber: string;
  address: string;
}

export interface Doctor {
  id: ID;
  clinicId: ID;
  fullName: string;
  /** Honorific shown in the UI, e.g. "Dra." */
  title: string;
  specialty: string;
  email: string;
  phone: string;
  billing: DoctorBilling;
  /** Public page and online booking settings. */
  website: DoctorWebsite;
}

// ---------------------------------------------------------------------------
// Patients (synthetic only — no clinical records in the MVP)
// ---------------------------------------------------------------------------

export interface Patient {
  id: ID;
  /** Doctor that owns this patient relationship (tenancy boundary). */
  doctorId: ID;
  firstName: string;
  lastName: string;
  dateOfBirth: ISODate;
  email: string;
  phone: string;
  createdAt: ISODateTime;
}

// ---------------------------------------------------------------------------
// Appointments
// ---------------------------------------------------------------------------

export type AppointmentStatus =
  | "scheduled" // booked, awaiting confirmation
  | "confirmed"
  | "completed"
  | "cancelled"
  | "no_show";

/**
 * Where the booking came from. "marketplace" is the future MedicOS booking flow;
 * "doctoralia" are bookings synced from Doctoralia (Docplanner Integrations API).
 */
export type BookingChannel = "marketplace" | "doctoralia" | "phone" | "walk_in";

export interface Appointment {
  id: ID;
  doctorId: ID;
  patientId: ID;
  consultationTypeId: ID;
  startsAt: ISODateTime;
  endsAt: ISODateTime;
  status: AppointmentStatus;
  modality: ConsultationModality;
  channel: BookingChannel;
  /** Booking id in the external system it was synced from (e.g. Doctoralia). */
  externalBookingId?: string;
  /** Automatic WhatsApp reminder sent before the appointment, if any. */
  reminder?: AppointmentReminder;
}

export interface AppointmentReminder {
  channel: "whatsapp";
  sentAt: ISODateTime;
  /** When the patient confirmed by replying to the reminder. */
  confirmedAt?: ISODateTime;
}

// ---------------------------------------------------------------------------
// Payments
// ---------------------------------------------------------------------------

export type PaymentStatus = "paid" | "pending" | "refunded" | "failed";
export type PaymentMethod = "card" | "apple_pay" | "cash" | "transfer";

/**
 * A payment for a single consultation. Kept provider-agnostic on purpose:
 * Stripe / Stripe Connect / Shopify identifiers would live in a separate
 * provider-specific table, not here.
 */
export interface Transaction {
  id: ID;
  doctorId: ID;
  appointmentId: ID;
  patientId: ID;
  amount: Money;
  status: PaymentStatus;
  method: PaymentMethod;
  createdAt: ISODateTime;
  /** When the money was actually received (paid / refunded transactions). */
  settledAt: ISODateTime | null;
  /** Unguessable token for the patient's public self-invoice link (live mode). */
  invoiceToken?: string;
}

// ---------------------------------------------------------------------------
// Integrations (concept only in the MVP)
// ---------------------------------------------------------------------------

export type IntegrationCategory = "payments" | "scheduling" | "communication" | "accounting";
export type IntegrationStatus = "available" | "planned";

export interface Integration {
  id: ID;
  name: string;
  category: IntegrationCategory;
  description: string;
  status: IntegrationStatus;
}

// ---------------------------------------------------------------------------
// Patient documents
// ---------------------------------------------------------------------------

export type DocumentCategory = "results" | "prescription" | "imaging" | "report" | "receipt" | "other";

/** Where a document comes from: sample data, a generated receipt, or a file the doctor uploaded. */
export type DocumentSource = "sample" | "receipt" | "upload";

export interface PatientDocument {
  id: ID;
  patientId: ID;
  name: string;
  category: DocumentCategory;
  /** MIME type of the file (any type is accepted). */
  mimeType: string;
  /** Size in bytes. */
  size: number;
  createdAt: ISODateTime;
  source: DocumentSource;
  /** Consultation the document relates to, if any. */
  appointmentId?: ID;
  /** For receipts: the transaction it documents. */
  transactionId?: ID;
}

// ---------------------------------------------------------------------------
// CFDI invoices (Mexico, SAT)
// ---------------------------------------------------------------------------

/** Fiscal data of the person or company the invoice is issued to. */
export interface CfdiReceiver {
  rfc: string;
  /** Name exactly as in the receiver's constancia de situación fiscal. */
  name: string;
  taxRegime: string;
  postalCode: string;
  /** c_UsoCFDI, usually D01 for medical fees. */
  cfdiUse: string;
  email: string;
}

export interface Invoice {
  id: ID;
  transactionId: ID;
  patientId: ID;
  /** Series + sequential folio, e.g. "A-1024". */
  folio: string;
  /** Folio fiscal (UUID) assigned when the PAC stamps the CFDI. */
  uuid: string;
  issuedAt: ISODateTime;
  receiver: CfdiReceiver;
  /** Total of the consultation (minor units). */
  subtotal: Money;
  /** ISR withheld when the receiver is a company (persona moral), minor units. */
  isrWithheld: number;
}

/** Whether a consultation type is still offered to patients. */
export function isActiveType(type: ConsultationType) {
  return type.active !== false;
}

// ---------------------------------------------------------------------------
// External calendar events (imported .ics): busy time, not appointments
// ---------------------------------------------------------------------------

export interface CalendarEvent {
  id: ID;
  title: string;
  location: string;
  startsAt: ISODateTime;
  endsAt: ISODateTime;
  allDay: boolean;
  source: string;
}
