/** Demo data source: the deterministic fictional dataset, no login. */
import type { DataSource, DateRange, PublicLinkResult, SelfInvoiceView } from "@/lib/data/types";
import type { Invoice, PatientDocument } from "@/lib/domain/types";
import { sortConsents, type PrivacyConsent } from "@/lib/domain/privacy";
import { queryActivity, type ActivityEntry } from "@/lib/domain/activity";
import { probableDuplicates } from "@/lib/domain/patient-input";
import { generateSampleActivity } from "./activity";
import { generateSampleConsents } from "./consents";
import { generateSampleDocuments } from "./documents";
import { generateDataset, type MockDataset } from "./generate";
import { generateSampleInvoices } from "./invoices";
import { clinic, consultationTypes, doctor, integrations } from "./seed";
import { DEMO_DIRECTORY, demoBusySlots } from "./directory";
import { decodeDemoBooking } from "@/features/booking/demo-token";
import type { BookingView, BusyInterval, PublicDoctorSummary } from "@/lib/domain/booking";
import { addDays, startOfDay } from "@/lib/domain/dates";
import { DEMO_TIME_ZONE } from "@/lib/domain/time-zones";

let dataset:
  | (MockDataset & {
      documents: PatientDocument[];
      invoices: Invoice[];
      consents: PrivacyConsent[];
      activity: ActivityEntry[];
    })
  | null = null;
function data() {
  if (!dataset) {
    const generated = generateDataset();
    const invoices = generateSampleInvoices(generated.transactions, generated.patients);
    const consents = generateSampleConsents(generated);
    dataset = {
      ...generated,
      documents: generateSampleDocuments(generated.appointments),
      invoices,
      consents,
      activity: generateSampleActivity({ ...generated, invoices, consents }),
    };
  }
  return dataset;
}

function inRange(value: string, range?: DateRange) {
  if (!range) return true;
  const time = Date.parse(value);
  return time >= range.from.getTime() && time < range.to.getTime();
}

export const mockSource: DataSource = {
  async getPracticeContext() {
    return { doctor, clinic, consultationTypes };
  },
  async listPatients() {
    return data().patients;
  },
  async getPatient(id) {
    return data().patients.find((patient) => patient.id === id) ?? null;
  },
  async listAppointments(range) {
    return data().appointments.filter((appointment) => inRange(appointment.startsAt, range));
  },
  async getAppointment(id) {
    return data().appointments.find((appointment) => appointment.id === id) ?? null;
  },
  async listAppointmentsForPatient(patientId) {
    return data().appointments.filter((appointment) => appointment.patientId === patientId);
  },
  async listTransactionsForAppointments(appointmentIds) {
    const ids = new Set(appointmentIds);
    return data().transactions.filter((transaction) => ids.has(transaction.appointmentId));
  },
  async getTransaction(id) {
    return data().transactions.find((transaction) => transaction.id === id) ?? null;
  },
  async listTransactions(range) {
    return data().transactions.filter((transaction) => inRange(transaction.createdAt, range));
  },
  async listDocumentsForPatient(patientId) {
    return data()
      .documents.filter((doc) => doc.patientId === patientId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  },
  async listConsentsForPatient(patientId) {
    return sortConsents(data().consents.filter((consent) => consent.patientId === patientId));
  },
  async getInvoiceForTransaction(transactionId) {
    return data().invoices.find((invoice) => invoice.transactionId === transactionId) ?? null;
  },
  async listInvoices() {
    return data().invoices;
  },
  async listIntegrations() {
    return integrations;
  },
  async listCalendarEvents() {
    // The demo has no imported calendars (imports need an account).
    return [];
  },
  async listActivity(query) {
    return queryActivity(data().activity, query);
  },
  async recordView() {
    // The demo log is fixed: opening a screen does not add lines.
  },
  async createPatient(input, acknowledged) {
    // Real duplicate check against the fictional patients; nothing is stored (shared demo server).
    const confirmed = new Set(acknowledged);
    const matches = probableDuplicates(data().patients, input);
    if (matches.some((patient) => !confirmed.has(patient.id))) {
      return {
        status: "duplicate",
        candidates: matches.map(({ id, firstName, lastName, createdAt }) => ({ id, firstName, lastName, createdAt })),
      };
    }
    return { status: "not_saved" };
  },
  // Public links: the demo never rate-limits (there is no database to protect).
  async getSelfInvoiceView(token): Promise<PublicLinkResult<SelfInvoiceView>> {
    const { transactions, appointments, patients, invoices } = data();
    const transaction = transactions.find((txn) => txn.id === token);
    if (!transaction || transaction.status !== "paid") return { status: "not_found" };
    const appointment = appointments.find((apt) => apt.id === transaction.appointmentId);
    const patient = patients.find((p) => p.id === transaction.patientId);
    if (!appointment || !patient) return { status: "not_found" };
    const invoice = invoices.find((inv) => inv.transactionId === transaction.id);
    const value: SelfInvoiceView = {
      transactionId: transaction.id,
      amount: transaction.amount,
      method: transaction.method,
      serviceStartsAt: appointment.startsAt,
      consultationName: consultationTypes.find((type) => type.id === appointment.consultationTypeId)?.name ?? "Consulta",
      doctorTitle: doctor.title,
      doctorName: doctor.fullName,
      specialty: doctor.specialty,
      clinicName: clinic.name,
      timeZone: clinic.timeZone,
      issuer: {
        name: doctor.billing.legalName,
        rfc: doctor.billing.taxId,
        taxRegime: doctor.billing.taxRegime,
        postalCode: doctor.billing.postalCode,
      },
      patientEmail: patient.email,
      invoice: invoice
        ? { folio: invoice.folio, uuid: invoice.uuid, issuedAt: invoice.issuedAt, receiverRfc: invoice.receiver.rfc }
        : null,
    };
    return { status: "ok", value };
  },
  async listPublicDoctors(filters): Promise<PublicDoctorSummary[]> {
    return DEMO_DIRECTORY.filter(
      (d) => (!filters.specialty || d.specialty === filters.specialty) && (!filters.city || d.clinic.city === filters.city),
    )
      .map((d) => ({
        slug: d.slug,
        title: d.title,
        fullName: d.fullName,
        specialty: d.specialty,
        bio: d.bio,
        clinicName: d.clinic.name,
        city: d.clinic.city,
        minPrice: d.consultationTypes.length
          ? d.consultationTypes.reduce((min, t) => (t.price.amount < min.amount ? t.price : min), d.consultationTypes[0]!.price)
          : null,
        offersVideo: d.consultationTypes.some((t) => t.modality === "video"),
      }))
      .sort((a, b) => a.fullName.localeCompare(b.fullName, "es"));
  },
  async getPublicDoctor(slug) {
    return DEMO_DIRECTORY.find((d) => d.slug === slug) ?? null;
  },
  async listBusyTimes(slug, range): Promise<BusyInterval[]> {
    if (slug === doctor.website.slug) {
      return data()
        .appointments.filter(
          (apt) =>
            apt.status !== "cancelled" &&
            Date.parse(apt.startsAt) < range.to.getTime() &&
            Date.parse(apt.endsAt) > range.from.getTime(),
        )
        .map((apt) => ({ startsAt: apt.startsAt, endsAt: apt.endsAt }));
    }
    if (!DEMO_DIRECTORY.some((d) => d.slug === slug)) return [];
    const busy: BusyInterval[] = [];
    for (let day = startOfDay(range.from, DEMO_TIME_ZONE); day < range.to; day = addDays(day, 1, DEMO_TIME_ZONE)) {
      for (const [start, end] of demoBusySlots(slug, day)) {
        busy.push({ startsAt: new Date(start).toISOString(), endsAt: new Date(end).toISOString() });
      }
    }
    return busy;
  },
  async getBooking(token): Promise<PublicLinkResult<BookingView>> {
    const booking = decodeDemoBooking(token);
    if (!booking) return { status: "not_found" };
    const publicDoctor = DEMO_DIRECTORY.find((d) => d.slug === booking.slug);
    const type = publicDoctor?.consultationTypes.find((t) => t.id === booking.typeId);
    if (!publicDoctor || !type) return { status: "not_found" };
    const starts = new Date(booking.startsAt);
    const value: BookingView = {
      status: "scheduled",
      startsAt: starts.toISOString(),
      endsAt: new Date(starts.getTime() + type.durationMinutes * 60000).toISOString(),
      modality: type.modality,
      consultationName: type.name,
      price: type.price,
      patientFirstName: booking.firstName,
      doctor: {
        slug: publicDoctor.slug,
        title: publicDoctor.title,
        fullName: publicDoctor.fullName,
        specialty: publicDoctor.specialty,
      },
      clinic: publicDoctor.clinic,
      cancelUntil: new Date(starts.getTime() - publicDoctor.noticeMinutes * 60000).toISOString(),
    };
    return { status: "ok", value };
  },
  async getBookingFormStamp(slug) {
    // Demo: fictional stamp, never checked (nothing is stored, nothing is limited).
    return DEMO_DIRECTORY.some((d) => d.slug === slug && d.published) ? "demo" : null;
  },
};
