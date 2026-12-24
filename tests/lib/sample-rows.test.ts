import { describe, expect, it } from "vitest";
import { SAMPLE_LIMITS, SAMPLE_TYPE_NAMES, buildSampleData, withinSampleLimits } from "@/features/onboarding/sample-rows";
import { DEMO_NOW } from "@/lib/config";
import { CLINIC_TIME_ZONES } from "@/lib/domain/time-zones";

// T-036: load_sample_data recibe el juego ficticio con claves de ejemplo y referencias por clave
// (nunca ids de la base ni el médico) y rechaza lo que ya pasó con fecha futura, los topes
// excedidos y los datos que no son del juego demo.
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const juego = () => buildSampleData({ now: new Date(), timeZone: "America/Monterrey" });

describe("buildSampleData: juego apto para load_sample_data", () => {
  // Justo al cumplirse semanas enteras desde DEMO_NOW: el caso en que la zona más adelanta el reloj.
  const momentos = [new Date(DEMO_NOW.getTime() + 6 * WEEK_MS), new Date(DEMO_NOW.getTime() + 6 * WEEK_MS + 3_600_000)];

  it.each(CLINIC_TIME_ZONES.map((z) => z.id))("en %s nada de lo que ya pasó queda después de ahora", (timeZone) => {
    for (const now of momentos) {
      const data = buildSampleData({ now, timeZone });
      const pasado = [
        ...data.patients.map((p) => p.created_at),
        ...data.appointments.flatMap((a) => [a.reminder_sent_at, a.reminder_confirmed_at]),
        ...data.transactions.flatMap((t) => [t.created_at, t.settled_at]),
        ...data.invoices.map((i) => i.issued_at),
      ].filter((v): v is string => v !== null);
      expect(pasado.length).toBeGreaterThan(0);
      for (const v of pasado) expect(Date.parse(v)).toBeLessThanOrEqual(now.getTime());
      for (const a of data.appointments) {
        if (a.reminder_confirmed_at) expect(Date.parse(a.reminder_confirmed_at)).toBeGreaterThanOrEqual(Date.parse(a.reminder_sent_at!));
        expect(Date.parse(a.ends_at)).toBeGreaterThan(Date.parse(a.starts_at));
      }
    }
  });

  it("cabe en los topes de la base", () => {
    const data = juego();
    expect(withinSampleLimits(data)).toBe(true);
    expect(data.patients.length).toBeGreaterThan(0);
    expect(data.appointments.length).toBeLessThanOrEqual(SAMPLE_LIMITS.appointments);
    expect(data.transactions.length).toBeLessThanOrEqual(SAMPLE_LIMITS.transactions);
    expect(data.invoices.length).toBeLessThanOrEqual(SAMPLE_LIMITS.invoices);
    expect(withinSampleLimits({ ...data, patients: [] })).toBe(false);
    expect(withinSampleLimits({ ...data, invoices: Array.from({ length: SAMPLE_LIMITS.invoices + 1 }, () => data.invoices[0]) })).toBe(false);
  });

  it("solo datos del juego demo (celular 0000, correo de example.com, RFC DEMO, folio externo del demo)", () => {
    const data = juego();
    for (const p of data.patients) {
      expect(p.phone).toMatch(/^\+52 [1-9][0-9] 0000 [0-9]{4}$/);
      expect(p.email.toLowerCase()).toMatch(/^([a-z0-9._%+-]{1,64}@example\.com)?$/);
    }
    for (const i of data.invoices) {
      expect(i.receiver_rfc).toMatch(/^DEMO?[0-9]{6}XX[0-9]$/);
      expect(i.receiver_email).toMatch(/^([a-z0-9._%+-]{1,64}@example\.com)?$/);
    }
    for (const a of data.appointments) {
      if (a.external_booking_id !== null) expect(a.external_booking_id).toMatch(/^DOC-[0-9]{7}$/);
    }
  });

  it("sin ids de la base ni médico: solo claves de ejemplo y referencias por clave", () => {
    const data = juego();
    for (const rows of [data.patients, data.appointments, data.transactions, data.invoices]) {
      for (const row of rows) {
        expect(row).not.toHaveProperty("id");
        expect(row).not.toHaveProperty("doctor_id");
        expect(row).not.toHaveProperty("patient_id");
        expect(row.key.length).toBeGreaterThan(0);
        expect(row.key.length).toBeLessThanOrEqual(64);
      }
      expect(new Set(rows.map((r) => r.key)).size).toBe(rows.length);
    }
  });

  it("cada referencia apunta a una fila del juego", () => {
    const data = juego();
    const fichas = new Set(data.patients.map((p) => p.key));
    const citas = new Set(data.appointments.map((a) => a.key));
    const cobros = new Map(data.transactions.map((t) => [t.key, t.status]));
    expect(data.appointments.every((a) => fichas.has(a.patient_key))).toBe(true);
    expect(data.appointments.every((a) => SAMPLE_TYPE_NAMES.includes(a.consultation_type))).toBe(true);
    expect(data.transactions.every((t) => citas.has(t.appointment_key))).toBe(true);
    expect(new Set(data.transactions.map((t) => t.appointment_key)).size).toBe(data.transactions.length);
    expect(data.invoices.every((i) => cobros.get(i.transaction_key) === "paid")).toBe(true);
    expect(new Set(data.invoices.map((i) => i.transaction_key)).size).toBe(data.invoices.length);
  });
});
