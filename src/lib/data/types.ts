/**
 * Contract every data source (demo or Supabase) implements. Screens only use
 * the functions re-exported by lib/data/repository.ts.
 */
import type {
  Appointment,
  CalendarEvent,
  Clinic,
  ConsultationType,
  Doctor,
  ID,
  Integration,
  Invoice,
  ISODateTime,
  Money,
  Patient,
  PatientDocument,
  PaymentMethod,
  Transaction,
} from "@/lib/domain/types";
import type { BookingView, BusyInterval, PublicDoctor, PublicDoctorSummary } from "@/lib/domain/booking";
import type { TimeZone } from "@/lib/domain/time-zones";
import type { ActivityPage, ActivityQuery, ViewableEntity } from "@/lib/domain/activity";
import type { PrivacyConsent } from "@/lib/domain/privacy";
import type { PersonField } from "@/lib/domain/booking-input";
import type { NewPatientInput } from "@/lib/domain/patient-input";

export interface DateRange {
  from: Date;
  to: Date;
}

export interface PracticeContext {
  doctor: Doctor;
  clinic: Clinic;
  /** All consultation types, including inactive ones (needed to name past appointments). */
  consultationTypes: ConsultationType[];
}

/** Everything the public self-invoice page needs, looked up by its token. */
export interface SelfInvoiceView {
  transactionId: ID;
  amount: Money;
  method: PaymentMethod;
  serviceStartsAt: string;
  consultationName: string;
  doctorTitle: string;
  doctorName: string;
  specialty: string;
  clinicName: string;
  /** Clinic time zone: dates on the page are shown in it. */
  timeZone: TimeZone;
  issuer: { name: string; rfc: string; taxRegime: string; postalCode: string };
  patientEmail: string;
  invoice: { folio: string; uuid: string; issuedAt: string; receiverRfc: string } | null;
}

/**
 * Result of opening a public link (token in the URL). The database limits how
 * often one link can be opened (ADR 003): when paused, nothing about the link
 * is returned, only how long to wait.
 */
export type PublicLinkResult<T> =
  | { status: "ok"; value: T }
  | { status: "not_found" }
  | { status: "rate_limited"; retryAfterSeconds: number };

/** An existing record of the same practice that looks like the patient being created (T-032). */
export interface DuplicateCandidate {
  id: ID;
  firstName: string;
  lastName: string;
  createdAt: ISODateTime;
}

/** Outcome of a manual patient creation (T-032). */
export type CreatePatientResult =
  | { status: "created"; patientId: ID }
  | { status: "duplicate"; candidates: DuplicateCandidate[] }
  /** The database rejected a field (e.g. a birth date after today in the clinic's time zone). */
  | { status: "invalid"; fields: Partial<Record<PersonField, string>> }
  /** Demo: valid and confirmed, but nothing is stored. */
  | { status: "not_saved" };

export interface DataSource {
  /** Null when the signed-in user has not set up a practice yet (live mode). */
  getPracticeContext(): Promise<PracticeContext | null>;
  listPatients(): Promise<Patient[]>;
  getPatient(id: ID): Promise<Patient | null>;
  listAppointments(range?: DateRange): Promise<Appointment[]>;
  getAppointment(id: ID): Promise<Appointment | null>;
  listAppointmentsForPatient(patientId: ID): Promise<Appointment[]>;
  listTransactionsForAppointments(appointmentIds: ID[]): Promise<Transaction[]>;
  getTransaction(id: ID): Promise<Transaction | null>;
  listTransactions(range?: DateRange): Promise<Transaction[]>;
  listDocumentsForPatient(patientId: ID): Promise<PatientDocument[]>;
  /** Privacy consent events of a patient, newest first (ADR 005). Empty if none or not visible. */
  listConsentsForPatient(patientId: ID): Promise<PrivacyConsent[]>;
  getInvoiceForTransaction(transactionId: ID): Promise<Invoice | null>;
  listInvoices(): Promise<Invoice[]>;
  listIntegrations(): Promise<Integration[]>;
  getSelfInvoiceView(token: string): Promise<PublicLinkResult<SelfInvoiceView>>;
  /** Busy time imported from other calendars (.ics), overlapping the range. */
  listCalendarEvents(range: DateRange): Promise<CalendarEvent[]>;
  /** Access log of the practice (newest first), filtered and paginated by id cursor. */
  listActivity(query: ActivityQuery): Promise<ActivityPage>;
  /**
   * Records that the signed-in user opened a detail screen. Fails closed: if it
   * cannot be recorded it throws, so the page is not shown without a log line.
   */
  recordView(entity: ViewableEntity, id: ID): Promise<void>;
  /**
   * Manual patient creation (T-032). Validates again, warns about probable duplicates of the
   * practice (unless every one is in `acknowledged`) and creates. Never records consent.
   */
  createPatient(input: NewPatientInput, acknowledged: readonly ID[]): Promise<CreatePatientResult>;

  // Patient-facing (no login). Only public data; the database decides what is visible.
  listPublicDoctors(filters: DirectoryFilters): Promise<PublicDoctorSummary[]>;
  getPublicDoctor(slug: string): Promise<PublicDoctor | null>;
  listBusyTimes(slug: string, range: DateRange): Promise<BusyInterval[]>;
  getBooking(token: string): Promise<PublicLinkResult<BookingView>>;
  /** Signed form stamp for the booking page (ADR 004); null if the doctor is not bookable. */
  getBookingFormStamp(slug: string): Promise<string | null>;
}

export interface DirectoryFilters {
  specialty?: string;
  city?: string;
}
