import { describe, expect, it } from "vitest";
import { canIssueReceipt, receiptDocument, receiptHref, receiptNumber } from "@/lib/domain/receipts";
import {
  REMINDER_HOURS_BEFORE,
  reminderMessage,
  reminderScheduledAt,
  reminderState,
} from "@/lib/domain/reminders";
import type { Appointment, Transaction } from "@/lib/domain/types";

const transaccion = (cambios: Partial<Transaction> = {}): Transaction => ({
  id: "tx_1234",
  doctorId: "d1",
  appointmentId: "a1",
  patientId: "p1",
  amount: { amount: 85000, currency: "MXN" },
  status: "paid",
  method: "card",
  createdAt: "2025-12-31T23:00:00.000Z",
  settledAt: "2026-01-02T10:00:00.000Z",
  ...cambios,
});

describe("canIssueReceipt", () => {
  it("solo permite recibo para pagos liquidados", () => {
    expect(canIssueReceipt(transaccion())).toBe(true);
    expect(canIssueReceipt(transaccion({ status: "pending" }))).toBe(false);
    expect(canIssueReceipt(transaccion({ status: "refunded" }))).toBe(false);
  });
});

describe("receiptNumber", () => {
  it("usa el año de liquidación y rellena la secuencia a 6 dígitos", () => {
    expect(receiptNumber(transaccion())).toBe("REC-2026-001234");
  });
  it("usa el año de creación si aún no se liquida", () => {
    expect(receiptNumber(transaccion({ settledAt: null }))).toBe("REC-2025-001234");
  });
  it("ignora las letras del id al calcular la secuencia", () => {
    expect(receiptNumber(transaccion({ id: "tx_a1b2c3" }))).toBe("REC-2026-000123");
  });
  it("con un id sin dígitos produce secuencia 000000", () => {
    expect(receiptNumber(transaccion({ id: "abc" }))).toBe("REC-2026-000000");
  });
  it("es estable para la misma transacción", () => {
    expect(receiptNumber(transaccion())).toBe(receiptNumber(transaccion()));
  });
});

describe("receiptHref", () => {
  it("apunta a /receipts/<id>", () => {
    expect(receiptHref(transaccion())).toBe("/receipts/tx_1234");
  });
});

describe("receiptDocument", () => {
  it("genera la entrada de la carpeta del paciente", () => {
    expect(receiptDocument(transaccion(), "a1")).toEqual({
      id: "receipt_tx_1234",
      patientId: "p1",
      name: "Recibo REC-2026-001234",
      category: "receipt",
      mimeType: "application/pdf",
      size: 0,
      createdAt: "2026-01-02T10:00:00.000Z",
      source: "receipt",
      appointmentId: "a1",
      transactionId: "tx_1234",
    });
  });
  it("usa la fecha de creación cuando no hay liquidación", () => {
    expect(receiptDocument(transaccion({ settledAt: null }), "a1").createdAt).toBe("2025-12-31T23:00:00.000Z");
  });
});

const cita = (cambios: Partial<Appointment> = {}): Appointment => ({
  id: "a1",
  doctorId: "d1",
  patientId: "p1",
  consultationTypeId: "c1",
  startsAt: "2026-06-10T16:00:00.000Z",
  endsAt: "2026-06-10T16:30:00.000Z",
  status: "scheduled",
  modality: "in_person",
  channel: "online",
  ...cambios,
} as Appointment);

describe("reminderState", () => {
  const inicio = Date.parse("2026-06-10T16:00:00.000Z");
  it("una cita cancelada no tiene recordatorio, aunque ya se haya enviado", () => {
    const c = cita({
      status: "cancelled",
      reminder: { channel: "whatsapp", sentAt: "2026-06-09T16:00:00.000Z", confirmedAt: "2026-06-09T17:00:00.000Z" },
    });
    expect(reminderState(c, new Date(inicio - 3_600_000 * 48))).toBe("none");
  });
  it("confirmada cuando el paciente respondió", () => {
    const c = cita({
      reminder: { channel: "whatsapp", sentAt: "2026-06-09T16:00:00.000Z", confirmedAt: "2026-06-09T17:00:00.000Z" },
    });
    expect(reminderState(c, new Date(inicio))).toBe("confirmed");
  });
  it("enviada si hay recordatorio sin confirmar", () => {
    const c = cita({ reminder: { channel: "whatsapp", sentAt: "2026-06-09T16:00:00.000Z" } });
    expect(reminderState(c, new Date(inicio))).toBe("sent");
  });
  it("programada si faltan más de 24 h", () => {
    expect(reminderState(cita(), new Date(inicio - 25 * 3_600_000))).toBe("scheduled");
  });
  it("ninguna justo a las 24 h (el envío ya no es futuro)", () => {
    expect(reminderState(cita(), new Date(inicio - 24 * 3_600_000))).toBe("none");
  });
  it("ninguna si la cita es en menos de 24 h y no se envió", () => {
    expect(reminderState(cita(), new Date(inicio - 3_600_000))).toBe("none");
  });
});

describe("reminderScheduledAt", () => {
  it("es 24 horas antes del inicio", () => {
    expect(REMINDER_HOURS_BEFORE).toBe(24);
    expect(reminderScheduledAt(cita()).toISOString()).toBe("2026-06-09T16:00:00.000Z");
  });
});

describe("reminderMessage", () => {
  it("incluye nombre, médico, fecha, hora, lugar e instrucciones de respuesta", () => {
    const texto = reminderMessage({
      patientFirstName: "Ana",
      doctorName: "Dra. Prueba",
      date: "10 de junio",
      time: "10:00",
      place: "Consultorio Demo",
    });
    expect(texto).toContain("Hola Ana");
    expect(texto).toContain("con Dra. Prueba el 10 de junio a las 10:00 en Consultorio Demo.");
    expect(texto).toContain("Responde 1 para confirmar o 2");
  });
});
