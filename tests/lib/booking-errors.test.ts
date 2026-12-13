import { describe, expect, it } from "vitest";
import {
  BOOKING_ERRORS,
  BOOKING_GENERIC_ERROR,
  SLOT_CODES,
  bookingErrorOutcome,
} from "@/features/booking/booking-errors";
import { BOOKING_HONEYPOT_FIELD, BOOKING_STAMP_FIELD } from "@/features/booking/form-fields";

const NEW_CODES = [
  "form_expired",
  "too_fast",
  "invalid_name",
  "invalid_phone",
  "invalid_email",
  "invalid_birth_date",
  "invalid_time",
  "too_many_recent_bookings",
  "rate_limited",
];

describe("bookingErrorOutcome: versión del aviso de privacidad", () => {
  it("notice_version_invalid pide actualizar la página, no es un horario ocupado y no se registra en el log", () => {
    expect(bookingErrorOutcome({ message: "notice_version_invalid" })).toEqual({
      message: "El aviso de privacidad se actualizó. Actualiza la página para revisarlo y confirmar tu cita.",
      slotTaken: false,
      log: false,
    });
    expect(SLOT_CODES.has("notice_version_invalid")).toBe(false);
  });
});

describe("bookingErrorOutcome", () => {
  it("traduce cada código nuevo de book_appointment sin escribir en el log", () => {
    for (const code of NEW_CODES) {
      const outcome = bookingErrorOutcome({ message: code, details: code === "rate_limited" ? "3000" : null });
      expect(outcome.message).toBe(BOOKING_ERRORS[code]);
      expect(outcome.message).not.toBe(BOOKING_GENERIC_ERROR);
      expect(outcome.log).toBe(false);
    }
  });

  it("usa los textos del ADR 004 §5", () => {
    expect(bookingErrorOutcome({ message: "form_expired" }).message).toBe(
      "Esta página ya expiró. Actualízala para confirmar tu cita.",
    );
    expect(bookingErrorOutcome({ message: "too_fast" }).message).toBe("Revisa tus datos y vuelve a confirmar.");
    expect(bookingErrorOutcome({ message: "invalid_time" }).message).toBe("Ese horario no está disponible. Elige otro.");
  });

  it("responde lo mismo con los dos topes por contacto", () => {
    const text = "No pudimos agendar esta cita en línea. Llama al consultorio para agendar.";
    expect(bookingErrorOutcome({ message: "too_many_bookings" }).message).toBe(text);
    expect(bookingErrorOutcome({ message: "too_many_recent_bookings" }).message).toBe(text);
  });

  it("reconoce rate_limited con o sin detalle y no muestra los segundos", () => {
    for (const details of ["3000", "86400", null, "basura"]) {
      const outcome = bookingErrorOutcome({ message: " rate_limited ", details });
      expect(outcome).toEqual({ message: BOOKING_ERRORS.rate_limited, slotTaken: false, log: false });
      expect(outcome.message).not.toMatch(/\d/);
    }
  });

  it("devuelve al paciente a elegir horario solo con los códigos de horario", () => {
    for (const code of ["slot_taken", "too_soon", "too_far", "outside_hours", "invalid_time"]) {
      expect(bookingErrorOutcome({ message: code }).slotTaken).toBe(true);
    }
    for (const code of ["form_expired", "too_fast", "rate_limited", "too_many_bookings", "invalid_name"]) {
      expect(bookingErrorOutcome({ message: code }).slotTaken).toBe(false);
    }
    expect([...SLOT_CODES].every((code) => code in BOOKING_ERRORS)).toBe(true);
  });

  it("con un error desconocido responde el genérico y pide escribir en el log", () => {
    expect(bookingErrorOutcome({ message: "connection refused" })).toEqual({
      message: BOOKING_GENERIC_ERROR,
      slotTaken: false,
      log: true,
    });
  });

  it("no confunde propiedades heredadas con códigos", () => {
    expect(bookingErrorOutcome({ message: "toString" }).log).toBe(true);
    expect(bookingErrorOutcome({ message: "__proto__" }).message).toBe(BOOKING_GENERIC_ERROR);
  });
});

describe("campos del formulario", () => {
  it("la marca usa el campo que lee parseBookingInput y la trampa no choca con ningún otro", () => {
    expect(BOOKING_STAMP_FIELD).toBe("stamp");
    const known = ["slug", "typeId", "startsAt", "firstName", "lastName", "birthDate", "phone", "email", "consent", "stamp"];
    expect(known).not.toContain(BOOKING_HONEYPOT_FIELD);
  });
});
