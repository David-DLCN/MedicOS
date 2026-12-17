/**
 * Data access layer: the only module screens use to read data.
 *
 * Demo mode (no Supabase settings) reads the fictional dataset; live mode reads
 * the signed-in doctor's data from Supabase. Both implement DataSource
 * (lib/data/types.ts), so no screen changes between modes.
 */
import "server-only";
import { cache } from "react";
import { DEMO_NOW, IS_LIVE } from "@/lib/config";
import type { ID } from "@/lib/domain/types";
import type { ActivityQuery, ViewableEntity } from "@/lib/domain/activity";
import type { NewPatientInput } from "@/lib/domain/patient-input";
import { mockSource } from "./mock/source";
import { supabaseSource } from "./supabase/source";
import type { DataSource, DateRange, DirectoryFilters, PracticeContext } from "./types";

export type {
  CreatePatientResult,
  DateRange,
  DirectoryFilters,
  DuplicateCandidate,
  PracticeContext,
  PublicLinkResult,
  SelfInvoiceView,
} from "./types";
export type {
  ActivityEntry,
  ActivityKind,
  ActivityPage,
  ActivityQuery,
  ViewableEntity,
} from "@/lib/domain/activity";
export type { PrivacyConsent } from "@/lib/domain/privacy";

const source: DataSource = IS_LIVE ? supabaseSource : mockSource;

/** Reference "now": the fixed demo instant, or the real clock in live mode. */
export function getNow(): Date {
  return IS_LIVE ? new Date() : DEMO_NOW;
}

/**
 * Practice of the signed-in doctor, or null if they still need to set it up (live mode).
 * Memoized per request with React `cache()`: the layout, the page and the loaders all
 * ask for it (the clinic time zone comes from here), but Supabase is queried once.
 */
export const findPracticeContext: () => Promise<PracticeContext | null> = cache(() => source.getPracticeContext());

/** Practice context for screens inside the doctor app (the layout guarantees it exists). */
export async function getPracticeContext(): Promise<PracticeContext> {
  const context = await findPracticeContext();
  if (!context) throw new Error("No practice set up for this user");
  return context;
}

export const listPatients = () => source.listPatients();
export const getPatient = (id: ID) => source.getPatient(id);
export const listAppointments = (range?: DateRange) => source.listAppointments(range);
export const getAppointment = (id: ID) => source.getAppointment(id);
export const listAppointmentsForPatient = (patientId: ID) => source.listAppointmentsForPatient(patientId);
export const listTransactionsForAppointments = (ids: ID[]) => source.listTransactionsForAppointments(ids);
export const getTransaction = (id: ID) => source.getTransaction(id);
export const listTransactions = (range?: DateRange) => source.listTransactions(range);
/** Stored documents of a patient (newest first). Receipts are generated, not stored. */
export const listDocumentsForPatient = (patientId: ID) => source.listDocumentsForPatient(patientId);
/** Privacy consent events of a patient, newest first (ADR 005). */
export const listConsentsForPatient = (patientId: ID) => source.listConsentsForPatient(patientId);
export const getInvoiceForTransaction = (transactionId: ID) => source.getInvoiceForTransaction(transactionId);
export const listInvoices = () => source.listInvoices();
export const listIntegrations = () => source.listIntegrations();
export const getSelfInvoiceView = (token: string) => source.getSelfInvoiceView(token);
export const listCalendarEvents = (range: DateRange) => source.listCalendarEvents(range);

/** Access log of the practice (newest first). */
export const listActivity = (query: ActivityQuery) => source.listActivity(query);
/**
 * Records a view of a detail screen. Memoized per request so `generateMetadata`
 * and the page do not record it twice. Throws if it cannot be recorded.
 */
export const recordView: (entity: ViewableEntity, id: ID) => Promise<void> = cache(
  (entity: ViewableEntity, id: ID) => source.recordView(entity, id),
);

/**
 * Manual patient creation (T-032): warns about probable duplicates of the practice, then creates.
 * Never records privacy consent. Not memoized: it writes.
 */
export const createPatient = (input: NewPatientInput, acknowledged: readonly ID[]) =>
  source.createPatient(input, acknowledged);

// Patient-facing (public) data.
export const listPublicDoctors = (filters: DirectoryFilters = {}) => source.listPublicDoctors(filters);
export const getPublicDoctor = (slug: string) => source.getPublicDoctor(slug);
export const listBusyTimes = (slug: string, range: DateRange) => source.listBusyTimes(slug, range);
export const getBooking = (token: string) => source.getBooking(token);
/** Signed stamp for the booking form (ADR 004); null if the doctor does not take online bookings. */
export const getBookingFormStamp = (slug: string) => source.getBookingFormStamp(slug);
