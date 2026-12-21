import "server-only";
/**
 * Live data source. Queries run with the signed-in doctor's session, so Row
 * Level Security (supabase/migrations) limits every result to their own data.
 */
import type { DataSource, DateRange, PublicLinkResult, SelfInvoiceView } from "@/lib/data/types";
import { integrations } from "@/lib/data/mock/seed";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { ID } from "@/lib/domain/types";
import { isValidSlug, normalizeSchedule, type BookingView, type PublicDoctor } from "@/lib/domain/booking";
import type { ActivityEntry, ActivityPage } from "@/lib/domain/activity";
import {
  toAppointment,
  toCalendarEvent,
  toClinic,
  toConsultationType,
  toDoctor,
  toInvoice,
  toPatient,
  toPrivacyConsent,
  toActivityEntry,
  toPublicClinic,
  toTimeZone,
  toTransaction,
} from "./mappers";
import { rateLimitSeconds } from "./rate-limit";
import { isUuid } from "@/lib/data/ids";
import { MAX_DUPLICATE_CANDIDATES, createPatientErrorFields } from "@/lib/domain/patient-input";

/** PostgREST returns at most 1 000 rows per request: page through everything. */
const PAGE = 1000;

/* eslint-disable @typescript-eslint/no-explicit-any -- PostgREST builders and rows are untyped here */
type Query = any;
type Row = Record<string, any>;
/* eslint-enable @typescript-eslint/no-explicit-any */

async function fetchAll<T>(build: (from: number, to: number) => Query, map: (row: Row) => T) {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await build(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    rows.push(...((data ?? []) as Row[]).map(map));
    if (!data || data.length < PAGE) return rows;
  }
}

function chunk<T>(items: T[], size: number) {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, i * size + size));
}

async function single<T>(query: Query, map: (row: Row) => T): Promise<T | null> {
  const { data, error } = await query.maybeSingle();
  if (error) throw new Error(error.message);
  return data ? map(data) : null;
}

/** access_log ids are positive bigint: digits only, never above 2^63 - 1. */
const LOG_ID = /^\d{1,19}$/;
const BIGINT_MAX = BigInt("9223372036854775807");
const isLogId = (value: string): boolean => LOG_ID.test(value) && BigInt(value) <= BIGINT_MAX;
/** Upper bound for one page of the access log (the UI asks for ACTIVITY_PAGE_SIZE). */
const MAX_ACTIVITY_LIMIT = 200;
const EMPTY_ACTIVITY: ActivityPage = { entries: [], nextCursor: null };

/** Display names of the given patients ("First Last"); missing ones are simply absent. */
async function patientNames(db: Query, ids: string[]): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  for (const batch of chunk(ids, 150)) {
    const { data, error } = await db.from("patients").select("id, first_name, last_name").in("id", batch);
    if (error) throw new Error(error.message);
    for (const row of (data ?? []) as Row[]) names.set(row.id, `${row.first_name} ${row.last_name}`.trim());
  }
  return names;
}

function rangeFilter(query: Query, column: string, range?: DateRange) {
  return range ? query.gte(column, range.from.toISOString()).lt(column, range.to.toISOString()) : query;
}

export const supabaseSource: DataSource = {
  async getPracticeContext() {
    const db = await createSupabaseServerClient();
    const { data: doctorRow, error } = await db.from("doctors").select("*, clinics(*)").maybeSingle();
    if (error) throw new Error(error.message);
    if (!doctorRow) return null;
    const { data: types, error: typesError } = await db
      .from("consultation_types")
      .select("*")
      .order("price_amount", { ascending: false });
    if (typesError) throw new Error(typesError.message);
    return {
      doctor: toDoctor(doctorRow),
      clinic: toClinic((doctorRow as Row).clinics),
      consultationTypes: ((types ?? []) as Row[]).map(toConsultationType),
    };
  },
  async listPatients() {
    const db = await createSupabaseServerClient();
    return fetchAll((from, to) => db.from("patients").select("*").order("id").range(from, to), toPatient);
  },
  async getPatient(id) {
    const db = await createSupabaseServerClient();
    return single(db.from("patients").select("*").eq("id", id), toPatient);
  },
  async listAppointments(range) {
    const db = await createSupabaseServerClient();
    return fetchAll(
      (from, to) => rangeFilter(db.from("appointments").select("*"), "starts_at", range).order("id").range(from, to),
      toAppointment,
    );
  },
  async getAppointment(id) {
    const db = await createSupabaseServerClient();
    return single(db.from("appointments").select("*").eq("id", id), toAppointment);
  },
  async listAppointmentsForPatient(patientId) {
    const db = await createSupabaseServerClient();
    return fetchAll(
      (from, to) => db.from("appointments").select("*").eq("patient_id", patientId).order("id").range(from, to),
      toAppointment,
    );
  },
  async listTransactionsForAppointments(appointmentIds: ID[]) {
    if (appointmentIds.length === 0) return [];
    const db = await createSupabaseServerClient();
    // Keep each "in (...)" list short enough for the request URL.
    const batches = await Promise.all(
      chunk(appointmentIds, 150).map((ids) =>
        fetchAll(
          (from, to) => db.from("transactions").select("*").in("appointment_id", ids).order("id").range(from, to),
          toTransaction,
        ),
      ),
    );
    return batches.flat();
  },
  async getTransaction(id) {
    const db = await createSupabaseServerClient();
    return single(db.from("transactions").select("*").eq("id", id), toTransaction);
  },
  async listTransactions(range) {
    const db = await createSupabaseServerClient();
    return fetchAll(
      (from, to) => rangeFilter(db.from("transactions").select("*"), "created_at", range).order("id").range(from, to),
      toTransaction,
    );
  },
  async listDocumentsForPatient() {
    // Stored documents move to Supabase Storage in a later step; uploads stay in the browser for now.
    return [];
  },
  async listConsentsForPatient(patientId) {
    // A non-uuid id cannot match any row: no query.
    if (!isUuid(patientId)) return [];
    const db = await createSupabaseServerClient();
    // RLS limits rows to the doctor's own practice; newest first (occurred_at desc, id desc, as in SQL).
    return fetchAll(
      (from, to) =>
        db
          .from("privacy_consents")
          .select("id, patient_id, appointment_id, event, occurred_at, notice_version, channel, verification")
          .eq("patient_id", patientId)
          .order("occurred_at", { ascending: false })
          .order("id", { ascending: false })
          .range(from, to),
      toPrivacyConsent,
    );
  },
  async getInvoiceForTransaction(transactionId) {
    const db = await createSupabaseServerClient();
    return single(db.from("invoices").select("*").eq("transaction_id", transactionId), toInvoice);
  },
  async listInvoices() {
    const db = await createSupabaseServerClient();
    return fetchAll((from, to) => db.from("invoices").select("*").order("id").range(from, to), toInvoice);
  },
  async listIntegrations() {
    return integrations;
  },
  async listCalendarEvents(range) {
    const db = await createSupabaseServerClient();
    // Overlap: starts before the range ends and ends after it starts.
    return fetchAll(
      (from, to) =>
        db
          .from("calendar_events")
          .select("*")
          .lt("starts_at", range.to.toISOString())
          .gt("ends_at", range.from.toISOString())
          .order("starts_at")
          .range(from, to),
      toCalendarEvent,
    );
  },
  async listActivity(query): Promise<ActivityPage> {
    // Same semantics as queryActivity (lib/domain/activity.ts); invalid input -> empty page.
    const limit = Math.floor(query.limit);
    if (!Number.isFinite(limit) || limit < 1) return EMPTY_ACTIVITY;
    if (query.before !== undefined && !isLogId(query.before)) return EMPTY_ACTIVITY;
    if (query.patientId !== undefined && !isUuid(query.patientId)) return EMPTY_ACTIVITY;
    const pageSize = Math.min(limit, MAX_ACTIVITY_LIMIT);

    const db = await createSupabaseServerClient();
    let request: Query = db
      .from("access_log")
      .select("id, occurred_at, action, entity, entity_id, patient_id, origin, actor_user_id, changed_fields");
    if (query.kind === "views") request = request.eq("action", "view");
    else if (query.kind === "changes") request = request.neq("action", "view");
    if (query.patientId !== undefined) request = request.eq("patient_id", query.patientId);
    if (query.before !== undefined) request = request.lt("id", query.before);
    const { data, error } = await request.order("id", { ascending: false }).limit(pageSize + 1);
    if (error) throw new Error(error.message);

    const rows = ((data ?? []) as Row[]).slice(0, pageSize + 1);
    const page = rows.slice(0, pageSize);
    // Cursor from the raw rows, so a line dropped by the mapper never breaks pagination.
    const last = page[page.length - 1];
    const nextCursor = rows.length > pageSize && last ? String(last.id) : null;

    const { data: auth } = await db.auth.getUser();
    const patientIds = [...new Set(page.map((row) => row.patient_id).filter((id): id is string => typeof id === "string"))];
    const names = await patientNames(db, patientIds);
    const entries = page
      .map((row) => toActivityEntry(row, auth.user?.id ?? null, names))
      .filter((entry): entry is ActivityEntry => entry !== null);
    return { entries, nextCursor };
  },
  async recordView(entity, id) {
    // A non-uuid id cannot match any row (the page shows "not found" on its own).
    if (!isUuid(id)) return;
    const db = await createSupabaseServerClient();
    const { error } = await db.rpc("record_view", { p_entity: entity, p_id: id });
    // Fail closed: no detail screen without its log line.
    if (error) throw new Error(`record_view failed: ${error.message}`);
  },
  async createPatient(input, acknowledged) {
    // Only well-formed ids reach the uuid[] cast; create_patient only compares them with the
    // session doctor's own records, so an id of another practice is inert.
    // Same cap as create_patient (too_many_acknowledged above 20).
    const confirmed = [...new Set(acknowledged.filter(isUuid))].slice(0, MAX_DUPLICATE_CANDIDATES);
    const db = await createSupabaseServerClient();
    // Never a consent parameter: the record is created "without consent recorded" (ADR 006).
    const { data, error } = await db.rpc("create_patient", {
      p_first_name: input.firstName,
      p_last_name: input.lastName,
      p_date_of_birth: input.birthDate,
      p_phone: input.phone,
      p_email: input.email,
      p_acknowledged: confirmed,
    });
    if (error) {
      const fields = createPatientErrorFields(error.message);
      if (fields) return { status: "invalid", fields };
      // Only the code: never the patient's data.
      throw new Error(
        error.message === "not_allowed" || error.message === "too_many_acknowledged"
          ? error.message
          : `create_patient failed: ${error.code ?? "unknown"}`,
      );
    }
    const rows = (data ?? []) as Row[];
    const created = rows.find((row) => row.outcome === "created");
    if (created && typeof created.patient_id === "string") return { status: "created", patientId: created.patient_id };
    const duplicates = rows.filter((row) => row.outcome === "duplicate");
    if (duplicates.length > 0 && duplicates.length === rows.length) {
      return {
        status: "duplicate",
        candidates: duplicates.map((row) => ({
          id: row.patient_id,
          firstName: row.first_name,
          lastName: row.last_name,
          createdAt: new Date(row.created_at).toISOString(),
        })),
      };
    }
    throw new Error("create_patient returned no outcome");
  },
  async getSelfInvoiceView(token): Promise<PublicLinkResult<SelfInvoiceView>> {
    if (!isUuid(token)) return { status: "not_found" };
    const db = await createSupabaseServerClient();
    const { data, error } = await db.rpc("self_invoice_context", { p_token: token }).maybeSingle();
    const wait = rateLimitSeconds(error);
    if (wait !== null) return { status: "rate_limited", retryAfterSeconds: wait };
    if (error) throw new Error(error.message);
    if (!data) return { status: "not_found" };
    const row = data as Row;
    const value: SelfInvoiceView = {
      transactionId: row.transaction_id,
      amount: { amount: row.amount, currency: row.currency },
      method: row.method,
      serviceStartsAt: new Date(row.service_starts_at).toISOString(),
      consultationName: row.consultation_name,
      doctorTitle: row.doctor_title,
      doctorName: row.doctor_name,
      specialty: row.specialty,
      clinicName: row.clinic_name,
      timeZone: toTimeZone(row.clinic_time_zone, "self_invoice_context"),
      issuer: {
        name: row.issuer_legal_name,
        rfc: row.issuer_rfc,
        taxRegime: row.issuer_tax_regime,
        postalCode: row.issuer_postal_code,
      },
      patientEmail: row.patient_email,
      invoice: row.invoice_folio
        ? {
            folio: row.invoice_folio,
            uuid: row.invoice_uuid,
            issuedAt: new Date(row.invoice_issued_at).toISOString(),
            receiverRfc: row.invoice_receiver_rfc,
          }
        : null,
    };
    return { status: "ok", value };
  },
  async listPublicDoctors(filters) {
    const db = await createSupabaseServerClient();
    const { data, error } = await db.rpc("public_doctors", {
      p_specialty: filters.specialty ?? null,
      p_city: filters.city ?? null,
    });
    if (error) throw new Error(error.message);
    return ((data ?? []) as Row[]).map((row) => ({
      slug: row.slug,
      title: row.title,
      fullName: row.full_name,
      specialty: row.specialty,
      bio: row.bio,
      clinicName: row.clinic_name,
      city: row.city,
      minPrice: row.min_price === null ? null : { amount: row.min_price, currency: row.currency },
      offersVideo: row.offers_video === true,
    }));
  },
  async getPublicDoctor(slug): Promise<PublicDoctor | null> {
    if (!/^[a-z0-9-]{3,60}$/.test(slug)) return null;
    const db = await createSupabaseServerClient();
    const { data, error } = await db.rpc("public_doctor", { p_slug: slug });
    if (error) throw new Error(error.message);
    if (!data) return null;
    const row = data as Row;
    return {
      slug: row.slug,
      title: row.title,
      fullName: row.fullName,
      specialty: row.specialty,
      bio: row.bio,
      licenseNumber: row.licenseNumber,
      published: row.published === true,
      clinic: toPublicClinic(row.clinic, "public_doctor"),
      schedule: normalizeSchedule(row.schedule),
      noticeMinutes: row.noticeMinutes,
      horizonDays: row.horizonDays,
      consultationTypes: ((row.consultationTypes ?? []) as Row[]).map((t) => ({
        id: t.id,
        name: t.name,
        durationMinutes: t.durationMinutes,
        price: { amount: t.price, currency: t.currency },
        modality: t.modality,
      })),
    };
  },
  async listBusyTimes(slug, range) {
    const db = await createSupabaseServerClient();
    const { data, error } = await db.rpc("public_busy", {
      p_slug: slug,
      p_from: range.from.toISOString(),
      p_to: range.to.toISOString(),
    });
    if (error) throw new Error(error.message);
    return ((data ?? []) as Row[]).map((row) => ({
      startsAt: new Date(row.starts_at).toISOString(),
      endsAt: new Date(row.ends_at).toISOString(),
    }));
  },
  async getBooking(token): Promise<PublicLinkResult<BookingView>> {
    if (!isUuid(token)) return { status: "not_found" };
    const db = await createSupabaseServerClient();
    const { data, error } = await db.rpc("booking_view", { p_token: token });
    const wait = rateLimitSeconds(error);
    if (wait !== null) return { status: "rate_limited", retryAfterSeconds: wait };
    if (error) throw new Error(error.message);
    if (!data) return { status: "not_found" };
    const row = data as Row;
    const value: BookingView = {
      status: row.status,
      startsAt: new Date(row.startsAt).toISOString(),
      endsAt: new Date(row.endsAt).toISOString(),
      modality: row.modality,
      consultationName: row.consultationName,
      price: { amount: row.price, currency: row.currency },
      patientFirstName: row.patientFirstName,
      doctor: row.doctor,
      clinic: toPublicClinic(row.clinic, "booking_view"),
      cancelUntil: new Date(row.cancelUntil).toISOString(),
    };
    return { status: "ok", value };
  },
  async getBookingFormStamp(slug) {
    // Same slug rule as parseBookingInput: a malformed slug never reaches the database.
    if (!isValidSlug(slug)) return null;
    const db = await createSupabaseServerClient();
    const { data, error } = await db.rpc("booking_form_stamp", { p_slug: slug });
    if (error) throw new Error(error.message);
    return typeof data === "string" && data !== "" ? data : null;
  },
};
