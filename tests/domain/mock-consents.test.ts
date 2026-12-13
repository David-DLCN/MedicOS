import { describe, expect, it } from "vitest";
import { generateSampleConsents } from "@/lib/data/mock/consents";
import { generateDataset } from "@/lib/data/mock/generate";
import { mockSource } from "@/lib/data/mock/source";
import { DEMO_NOW } from "@/lib/config";
import { LEGACY_NOTICE_VERSION, PRIVACY_NOTICE_VERSION } from "@/lib/domain/privacy";

const base = generateDataset();
const consentimientos = generateSampleConsents(base);

describe("consentimientos de ejemplo del modo demo", () => {
  it("son deterministas: dos llamadas con el mismo conjunto dan lo mismo", () => {
    expect(generateSampleConsents(base)).toEqual(consentimientos);
  });

  it("hay un evento por cada reserva en línea, ligado a su cita, con la versión vigente y sin verificar", () => {
    const enLinea = base.appointments.filter((a) => a.channel === "marketplace");
    expect(enLinea.length).toBeGreaterThan(0);
    for (const cita of enLinea) {
      const evs = consentimientos.filter((c) => c.appointmentId === cita.id);
      expect(evs, cita.id).toHaveLength(1);
      expect(evs[0]).toMatchObject({
        patientId: cita.patientId,
        event: "granted",
        channel: "online_booking",
        noticeVersion: PRIVACY_NOTICE_VERSION,
        verification: "unverified",
      });
    }
  });

  it("los eventos sin cita son legacy, y la demo muestra ambas etiquetas", () => {
    const sinCita = consentimientos.filter((c) => c.appointmentId === null);
    expect(sinCita.length).toBeGreaterThan(0);
    expect(sinCita.every((c) => c.noticeVersion === LEGACY_NOTICE_VERSION)).toBe(true);
    expect(consentimientos.some((c) => c.noticeVersion === PRIVACY_NOTICE_VERSION)).toBe(true);
  });

  it("los ids son únicos, los pacientes existen y ninguna fecha es posterior a la fecha de la demo", () => {
    expect(new Set(consentimientos.map((c) => c.id)).size).toBe(consentimientos.length);
    const pacientes = new Set(base.patients.map((p) => p.id));
    for (const c of consentimientos) {
      expect(pacientes.has(c.patientId)).toBe(true);
      expect(Date.parse(c.occurredAt)).toBeLessThanOrEqual(DEMO_NOW.getTime());
    }
  });

  it("no hay consentimiento antes de que exista el paciente (salvo el legacy, que es su fecha de alta)", () => {
    const alta = new Map(base.patients.map((p) => [p.id, Date.parse(p.createdAt)]));
    for (const c of consentimientos) expect(Date.parse(c.occurredAt)).toBeGreaterThanOrEqual(alta.get(c.patientId)!);
  });
});

describe("mockSource.listConsentsForPatient", () => {
  it("devuelve los eventos del paciente, el más reciente primero, y es repetible", async () => {
    const porPaciente = new Map<string, number>();
    for (const c of consentimientos) porPaciente.set(c.patientId, (porPaciente.get(c.patientId) ?? 0) + 1);
    const [multiple] = [...porPaciente.entries()].filter(([, n]) => n > 1).map(([id]) => id);
    const conUno = [...porPaciente.entries()].find(([, n]) => n >= 1)![0];
    for (const id of [multiple ?? conUno, conUno]) {
      const lista = await mockSource.listConsentsForPatient(id);
      expect(lista.length).toBe(porPaciente.get(id));
      expect(lista.every((c) => c.patientId === id)).toBe(true);
      const fechas = lista.map((c) => Date.parse(c.occurredAt));
      expect(fechas).toEqual([...fechas].sort((a, b) => b - a));
      expect(await mockSource.listConsentsForPatient(id)).toEqual(lista);
    }
  });

  it("un paciente sin eventos o un id desconocido da una lista vacía", async () => {
    const con = new Set(consentimientos.map((c) => c.patientId));
    const sin = base.patients.find((p) => !con.has(p.id));
    expect(sin).toBeDefined();
    expect(await mockSource.listConsentsForPatient(sin!.id)).toEqual([]);
    expect(await mockSource.listConsentsForPatient("no-existe")).toEqual([]);
  });
});
