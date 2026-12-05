import { describe, expect, it } from "vitest";
import {
  ACTIVE_WINDOW_DAYS,
  matchesQuery,
  matchesSegment,
  normalizeSearch,
  sortSummaries,
  summarizePatients,
  type PatientSummary,
} from "@/lib/domain/patients";
import { cita, pago, paciente } from "../helpers/factories";

const now = new Date("2026-06-15T18:00:00Z");

describe("summarizePatients", () => {
  const pacientes = [
    paciente("p1", { createdAt: "2026-06-02T10:00:00Z" }),
    paciente("p2", { createdAt: "2025-01-02T10:00:00Z" }),
    paciente("p3", { createdAt: "2025-01-02T10:00:00Z" }),
  ];
  const citas = [
    cita("a", "2026-06-01T10:00:00Z", "completed", { patientId: "p1" }),
    cita("b", "2026-06-10T10:00:00Z", "completed", { patientId: "p1" }),
    cita("c", "2026-06-12T10:00:00Z", "no_show", { patientId: "p1" }),
    cita("d", "2026-06-20T10:00:00Z", "confirmed", { patientId: "p1" }),
    cita("e", "2026-06-18T10:00:00Z", "scheduled", { patientId: "p1" }),
    cita("f", "2026-06-25T10:00:00Z", "cancelled", { patientId: "p1" }),
    cita("g", "2026-06-10T10:00:00Z", "scheduled", { patientId: "p1" }), // en el pasado: no es la próxima
    cita("h", "2026-01-10T10:00:00Z", "completed", { patientId: "p2" }),
  ];
  const pagos = [
    pago("t1", 80_000, "paid", "2026-06-01T10:00:00Z", { patientId: "p1" }),
    pago("t2", 20_000, "pending", null, { patientId: "p1" }),
    pago("t3", 99_000, "refunded", "2026-06-02T10:00:00Z", { patientId: "p1" }),
  ];
  const [s1, s2, s3] = summarizePatients({ now, timeZone: "UTC", patients: pacientes, appointments: citas, transactions: pagos });

  it("cuenta visitas, inasistencias y última visita", () => {
    expect(s1!.completedVisits).toBe(2);
    expect(s1!.noShows).toBe(1);
    expect(s1!.lastVisit).toBe("2026-06-10T10:00:00Z");
  });
  it("próxima cita: la abierta más cercana en el futuro", () => {
    expect(s1!.nextAppointment?.id).toBe("e");
  });
  it("montos pagados y pendientes", () => {
    expect(s1!.totalPaid).toBe(80_000);
    expect(s1!.pendingAmount).toBe(20_000);
  });
  it("activo y nuevo", () => {
    expect(s1!.isActive).toBe(true);
    expect(s1!.isNew).toBe(true);
    expect(s2!.isActive).toBe(false); // última visita hace más de 90 días
    expect(s2!.isNew).toBe(false);
  });
  it("paciente sin historial", () => {
    expect(s3).toMatchObject({ completedVisits: 0, lastVisit: null, nextAppointment: null, totalPaid: 0, isActive: false });
  });

  it("'nuevo' depende del mes del consultorio", () => {
    const limite = [paciente("n", { createdAt: "2026-06-01T03:00:00Z" })]; // 31 de mayo en Tijuana
    const utc = summarizePatients({ now, timeZone: "UTC", patients: limite, appointments: [], transactions: [] });
    const tj = summarizePatients({ now, timeZone: "America/Tijuana", patients: limite, appointments: [], transactions: [] });
    expect(utc[0]!.isNew).toBe(true);
    expect(tj[0]!.isNew).toBe(false);
  });

  it("la ventana de actividad es de 90 días", () => {
    expect(ACTIVE_WINDOW_DAYS).toBe(90);
    const dentro = summarizePatients({
      now, timeZone: "UTC", patients: [paciente("x")],
      appointments: [cita("z", "2026-03-20T10:00:00Z", "completed", { patientId: "x" })], transactions: [],
    });
    const fuera = summarizePatients({
      now, timeZone: "UTC", patients: [paciente("x")],
      appointments: [cita("z", "2026-03-10T10:00:00Z", "completed", { patientId: "x" })], transactions: [],
    });
    expect(dentro[0]!.isActive).toBe(true);
    expect(fuera[0]!.isActive).toBe(false);
  });
});

describe("matchesSegment", () => {
  const base = { isActive: true, isNew: false } as PatientSummary;
  it("filtra por segmento", () => {
    expect(matchesSegment(base, "all")).toBe(true);
    expect(matchesSegment(base, "active")).toBe(true);
    expect(matchesSegment(base, "new")).toBe(false);
    expect(matchesSegment(base, "inactive")).toBe(false);
    expect(matchesSegment({ ...base, isActive: false, isNew: true } as PatientSummary, "inactive")).toBe(true);
    expect(matchesSegment({ ...base, isNew: true } as PatientSummary, "new")).toBe(true);
  });
});

describe("búsqueda", () => {
  it("normalizeSearch quita acentos, mayúsculas y espacios", () => {
    expect(normalizeSearch("  García NÚÑEZ ")).toBe("garcia nunez");
  });

  const p = paciente("p1", { firstName: "José", lastName: "García", email: "jose@ejemplo.test", phone: "81 1234 5678" });
  it("matchesQuery ignora acentos y exige todos los términos", () => {
    expect(matchesQuery(p, "garcia")).toBe(true);
    expect(matchesQuery(p, "jose garcia")).toBe(true);
    expect(matchesQuery(p, "garcia pedro")).toBe(false);
  });
  it("busca por correo y por teléfono sin espacios", () => {
    expect(matchesQuery(p, "jose@ejemplo")).toBe(true);
    expect(matchesQuery(p, "8112345678")).toBe(true);
  });
  it("consulta vacía coincide con todos", () => {
    expect(matchesQuery(p, "   ")).toBe(true);
  });
});

describe("sortSummaries", () => {
  const resumen = (apellido: string, nombre: string, visitas: number, ultima: string | null) =>
    ({ patient: paciente(`${apellido}${nombre}`, { lastName: apellido, firstName: nombre }), completedVisits: visitas, lastVisit: ultima }) as PatientSummary;
  const lista = [
    resumen("Zúñiga", "Ana", 2, "2026-06-01T00:00:00Z"),
    resumen("Álvarez", "Luis", 5, null),
    resumen("Álvarez", "Beto", 5, "2026-06-10T00:00:00Z"),
  ];
  it("por nombre (apellido y nombre, en español)", () => {
    expect(sortSummaries(lista, "name").map((s) => s.patient.id)).toEqual(["ÁlvarezBeto", "ÁlvarezLuis", "ZúñigaAna"]);
  });
  it("por visitas (desempata por nombre)", () => {
    expect(sortSummaries(lista, "visits").map((s) => s.patient.id)).toEqual(["ÁlvarezBeto", "ÁlvarezLuis", "ZúñigaAna"]);
  });
  it("por visita reciente (sin visita al final)", () => {
    expect(sortSummaries(lista, "recent").map((s) => s.patient.id)).toEqual(["ÁlvarezBeto", "ZúñigaAna", "ÁlvarezLuis"]);
  });
  it("no modifica la lista original", () => {
    const copia = [...lista];
    sortSummaries(lista, "visits");
    expect(lista).toEqual(copia);
  });
});
