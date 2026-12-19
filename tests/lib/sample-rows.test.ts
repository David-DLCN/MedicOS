import { describe, expect, it } from "vitest";
import { SAMPLE_PATIENT_MAX, buildSampleRows, withPatientIds } from "@/features/onboarding/sample-rows";
import { DEMO_NOW } from "@/lib/config";
import { consultationTypes as sampleTypes } from "@/lib/data/mock/seed";
import { CLINIC_TIME_ZONES } from "@/lib/domain/time-zones";

// T-034: load_sample_patients rechaza fichas con alta en el futuro, más de 200 filas y datos que no
// sean del juego demo; los ids de las fichas los crea la base y la app reescribe patient_id.
const typeIdByName = new Map(sampleTypes.map((t) => [t.name, "00000000-0000-4000-8000-000000000003"]));
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

describe("buildSampleRows: fichas aptas para load_sample_patients", () => {
  // Justo al cumplirse semanas enteras desde DEMO_NOW: el caso en que la zona más adelanta el reloj.
  const momentos = [new Date(DEMO_NOW.getTime() + 6 * WEEK_MS), new Date(DEMO_NOW.getTime() + 6 * WEEK_MS + 3_600_000)];

  it.each(CLINIC_TIME_ZONES.map((z) => z.id))("en %s ninguna ficha tiene alta posterior a ahora", (timeZone) => {
    for (const now of momentos) {
      const [, patients] = buildSampleRows({ doctorId: "d", typeIdByName, now, timeZone }).find(([t]) => t === "patients")!;
      expect(patients.length).toBeGreaterThan(0);
      expect(patients.length).toBeLessThanOrEqual(SAMPLE_PATIENT_MAX);
      for (const p of patients) {
        expect(typeof p.created_at).toBe("string");
        expect(Date.parse(p.created_at as string)).toBeLessThanOrEqual(now.getTime());
      }
    }
  });

  it("cada ficha trae solo datos del juego demo (celular de la central 0000 y correo de example.com)", () => {
    const [, patients] = buildSampleRows({ doctorId: "d", typeIdByName, now: new Date(), timeZone: "America/Monterrey" }).find(([t]) => t === "patients")!;
    for (const p of patients) {
      expect(p.phone).toMatch(/^\+52 [1-9][0-9] 0000 [0-9]{4}$/);
      expect(String(p.email).toLowerCase()).toMatch(/^([a-z0-9._%+-]{1,64}@example\.com)?$/);
    }
  });

  it("los ids de las fichas son los que referencian las citas", () => {
    const tablas = new Map(buildSampleRows({ doctorId: "d", typeIdByName, now: new Date(), timeZone: "America/Monterrey" }));
    const ids = new Set(tablas.get("patients")!.map((p) => p.id));
    expect(tablas.get("appointments")!.every((a) => ids.has(a.patient_id))).toBe(true);
  });
});

describe("withPatientIds: patient_id de la clave del juego al id de la base", () => {
  const ids = new Map([["k1", "id-1"], ["k2", "id-2"]]);

  it("reescribe patient_id y conserva el resto de la fila", () => {
    const filas = [{ id: "a1", patient_id: "k1", status: "completed" }, { id: "a2", patient_id: "k2" }];
    expect(withPatientIds(filas, ids)).toEqual([{ id: "a1", patient_id: "id-1", status: "completed" }, { id: "a2", patient_id: "id-2" }]);
    expect(filas[0].patient_id).toBe("k1");
  });

  it("devuelve null si una fila apunta a una clave sin id (nada se inserta a medias)", () => {
    expect(withPatientIds([{ patient_id: "k1" }, { patient_id: "k3" }], ids)).toBeNull();
    expect(withPatientIds([{ patient_id: null }], ids)).toBeNull();
  });

  it("deja igual las filas sin patient_id", () => {
    expect(withPatientIds([{ id: "x" }], ids)).toEqual([{ id: "x" }]);
  });

  it("con el juego real, citas, cobros y facturas quedan enlazadas a los ids nuevos", () => {
    const tablas = buildSampleRows({ doctorId: "d", typeIdByName, now: new Date(), timeZone: "America/Monterrey" });
    const fichas = tablas.find(([t]) => t === "patients")![1];
    const nuevos = new Map(fichas.map((f, i) => [f.id as string, `nuevo-${i}`]));
    for (const [tabla, filas] of tablas) {
      if (tabla === "patients") continue;
      const enlazadas = withPatientIds(filas, nuevos);
      expect(enlazadas, tabla).not.toBeNull();
      expect(enlazadas!.every((f) => String(f.patient_id).startsWith("nuevo-")), tabla).toBe(true);
    }
  });
});
