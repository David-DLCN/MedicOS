import type { Appointment, AppointmentStatus, Patient, PaymentMethod, PaymentStatus, Transaction } from "@/lib/domain/types";

/** Fábricas de datos ficticios para las pruebas de dominio. */
export function paciente(id: string, extra: Partial<Patient> = {}): Patient {
  return {
    id,
    doctorId: "med-1",
    firstName: "Ana",
    lastName: "López",
    dateOfBirth: "1990-05-10",
    email: `${id}@ejemplo.test`,
    phone: "81 1234 5678",
    createdAt: "2026-01-01T12:00:00Z",
    ...extra,
  };
}

export function cita(
  id: string,
  startsAt: string,
  status: AppointmentStatus = "completed",
  extra: Partial<Appointment> = {},
): Appointment {
  const end = new Date(Date.parse(startsAt) + 30 * 60_000).toISOString();
  return {
    id,
    doctorId: "med-1",
    patientId: "p1",
    consultationTypeId: "tipo-1",
    startsAt,
    endsAt: end,
    status,
    modality: "in_person",
    channel: "phone",
    ...extra,
  };
}

export function pago(
  id: string,
  amount: number,
  status: PaymentStatus,
  settledAt: string | null,
  extra: Partial<Transaction> = {},
): Transaction {
  const method: PaymentMethod = "cash";
  return {
    id,
    doctorId: "med-1",
    appointmentId: "c1",
    patientId: "p1",
    amount: { amount, currency: "MXN" },
    status,
    method,
    createdAt: settledAt ?? "2026-01-01T12:00:00Z",
    settledAt,
    ...extra,
  };
}
