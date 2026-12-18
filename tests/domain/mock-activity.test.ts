import { describe, expect, it } from "vitest";
import { DEMO_NOW } from "@/lib/config";
import { queryActivity, type ActivityEntry } from "@/lib/domain/activity";
import { generateSampleActivity } from "@/lib/data/mock/activity";
import { generateSampleConsents } from "@/lib/data/mock/consents";
import { generateDataset } from "@/lib/data/mock/generate";
import { generateSampleInvoices } from "@/lib/data/mock/invoices";
import { mockSource } from "@/lib/data/mock/source";

const base = generateDataset();
const invoices = generateSampleInvoices(base.transactions, base.patients);
const consents = generateSampleConsents(base);
const conjunto = { ...base, invoices, consents };
const bitacora = generateSampleActivity(conjunto);

const ORIGENES_ACCION: Record<string, string[]> = {
  patient: ["view", "create", "update"],
  appointment: ["view", "create", "update"],
  transaction: ["view", "create", "update"],
  invoice: ["create"],
  consent: ["create"],
};

describe("bitácora de ejemplo del modo demo", () => {
  it("es determinista: dos llamadas con el mismo conjunto dan lo mismo", () => {
    expect(generateSampleActivity(conjunto)).toEqual(bitacora);
  });

  it("no está vacía y cabe en el tope de unas 800 líneas", () => {
    expect(bitacora.length).toBeGreaterThan(50);
    expect(bitacora.length).toBeLessThanOrEqual(800);
  });

  it("los ids son enteros crecientes de 1 a n y siguen el orden del tiempo", () => {
    expect(bitacora.map((e) => e.id)).toEqual(bitacora.map((_, i) => String(i + 1)));
    for (let i = 1; i < bitacora.length; i++) {
      expect(Date.parse(bitacora[i].occurredAt)).toBeGreaterThanOrEqual(Date.parse(bitacora[i - 1].occurredAt));
    }
  });

  it("todas las fechas son de los 30 días anteriores a DEMO_NOW", () => {
    const desde = DEMO_NOW.getTime() - 30 * 86_400_000;
    for (const e of bitacora) {
      const t = Date.parse(e.occurredAt);
      expect(t).toBeLessThanOrEqual(DEMO_NOW.getTime());
      expect(t).toBeGreaterThanOrEqual(desde);
    }
  });

  it("todos los pacientes y entidades existen en el conjunto ficticio y el nombre coincide", () => {
    const pacientes = new Map(base.patients.map((p) => [p.id, `${p.firstName} ${p.lastName}`]));
    const idsPorEntidad: Record<string, Set<string>> = {
      patient: new Set(base.patients.map((p) => p.id)),
      appointment: new Set(base.appointments.map((a) => a.id)),
      transaction: new Set(base.transactions.map((t) => t.id)),
      invoice: new Set(invoices.map((i) => i.id)),
      consent: new Set(consents.map((c) => c.id)),
    };
    for (const e of bitacora) {
      expect(e.patientId && pacientes.has(e.patientId), `paciente de la línea ${e.id}`).toBe(true);
      expect(e.patientName).toBe(pacientes.get(e.patientId as string));
      expect(idsPorEntidad[e.entity].has(e.entityId), `${e.entity} de la línea ${e.id}`).toBe(true);
    }
  });

  it("solo usa combinaciones válidas de acción y entidad, y campos solo en las ediciones", () => {
    for (const e of bitacora) {
      expect(ORIGENES_ACCION[e.entity], `${e.entity}/${e.action}`).toContain(e.action);
      if (e.action === "update") expect(e.changedFields.length).toBeGreaterThan(0);
      else expect(e.changedFields).toEqual([]);
    }
  });

  it("los campos cambiados son nombres de columna, nunca valores", () => {
    const nombres = new Set(bitacora.flatMap((e) => e.changedFields));
    for (const n of nombres) expect(n).toMatch(/^[a-z_]+$/);
    const texto = JSON.stringify(bitacora);
    for (const p of base.patients.slice(0, 50)) {
      expect(texto).not.toContain(p.email);
      expect(texto).not.toContain(p.phone);
    }
  });

  it("incluye lecturas y cambios de varios orígenes, coherentes con el canal de la cita", () => {
    const origenes = new Set(bitacora.map((e) => e.origin));
    for (const o of ["app", "public_booking", "booking_link", "invoice_link"]) expect(origenes.has(o as ActivityEntry["origin"])).toBe(true);
    const canal = new Map(base.appointments.map((a) => [a.id, a.channel]));
    for (const e of bitacora.filter((x) => x.origin === "public_booking" && x.entity === "appointment")) {
      expect(canal.get(e.entityId)).toBe("marketplace");
    }
    for (const e of bitacora.filter((x) => x.origin === "booking_link")) expect(e.entity).toBe("appointment");
    for (const e of bitacora.filter((x) => x.origin === "invoice_link")) expect(e).toMatchObject({ entity: "transaction", action: "view" });
  });

  it("la fuente demo pagina la bitácora: 50 líneas con cursor y la última página sin cursor", async () => {
    const primera = await mockSource.listActivity({ kind: "all", limit: 50 });
    expect(primera.entries).toHaveLength(50);
    expect(primera.nextCursor).not.toBeNull();
    expect(primera.entries[0].id).toBe(String(bitacora.length));
    expect(primera).toEqual(queryActivity(bitacora, { kind: "all", limit: 50 }));
    let cursor: string | null = primera.nextCursor;
    let total = primera.entries.length;
    while (cursor) {
      const p = await mockSource.listActivity({ kind: "all", limit: 50, before: cursor });
      total += p.entries.length;
      cursor = p.nextCursor;
    }
    expect(total).toBe(bitacora.length);
  });

  it("la fuente demo filtra por paciente y por tipo", async () => {
    const paciente = bitacora.find((e) => e.action === "view")!.patientId!;
    const lecturas = await mockSource.listActivity({ kind: "views", patientId: paciente, limit: 500 });
    expect(lecturas.entries.length).toBeGreaterThan(0);
    expect(lecturas.entries.every((e) => e.action === "view" && e.patientId === paciente)).toBe(true);
    const cambios = await mockSource.listActivity({ kind: "changes", limit: 500 });
    expect(cambios.entries.every((e) => e.action !== "view")).toBe(true);
  });

  it("recordView en demo no hace nada y no agrega líneas", async () => {
    const antes = await mockSource.listActivity({ kind: "all", limit: 1 });
    await mockSource.recordView("patient", base.patients[0].id);
    expect(await mockSource.listActivity({ kind: "all", limit: 1 })).toEqual(antes);
  });
});

describe("bitácora de ejemplo: consentimientos", () => {
  it("cada reserva en línea con consentimiento deja una línea create consent con origen public_booking", () => {
    const lineas = bitacora.filter((e) => e.entity === "consent");
    // La bitácora de ejemplo se recorta a las líneas más recientes: cada línea es de un consentimiento con cita.
    const conCita = new Set(consents.filter((c) => c.appointmentId !== null).map((c) => c.id));
    const enLinea = lineas.filter((e) => conCita.has(e.entityId));
    expect(enLinea.length).toBeGreaterThan(0);
    for (const e of enLinea) expect(e).toMatchObject({ action: "create", origin: "public_booking" });
  });

  it("un consentimiento en consultorio (la revocación de ejemplo) deja una línea create consent con origen app", () => {
    const enConsultorio = new Map(consents.filter((c) => c.channel === "in_clinic").map((c) => [c.id, c]));
    const lineas = bitacora.filter((e) => e.entity === "consent" && enConsultorio.has(e.entityId));
    for (const e of lineas) {
      expect(e).toMatchObject({ action: "create", origin: "app", patientId: enConsultorio.get(e.entityId)!.patientId });
      expect(e.occurredAt).toBe(enConsultorio.get(e.entityId)!.occurredAt);
    }
    // Toda línea de consentimiento es de una reserva en línea o de un evento en consultorio.
    const conCita = new Set(consents.filter((c) => c.appointmentId !== null).map((c) => c.id));
    for (const e of bitacora.filter((l) => l.entity === "consent")) {
      expect(conCita.has(e.entityId) || enConsultorio.has(e.entityId), e.entityId).toBe(true);
    }
  });

  it("los consentimientos legacy (de la migración) no dejan línea en la bitácora", () => {
    const legacy = new Set(consents.filter((c) => c.noticeVersion === "legacy").map((c) => c.id));
    expect(legacy.size).toBeGreaterThan(0);
    expect(bitacora.some((e) => e.entity === "consent" && legacy.has(e.entityId))).toBe(false);
  });
});
