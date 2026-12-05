import { describe, expect, it } from "vitest";
import {
  appointmentsOnDay,
  completedBetween,
  monthToDateRanges,
  monthlySeries,
  newPatientsBetween,
  operationalAlerts,
  overviewMetrics,
  recentTransactions,
  revenueBetween,
  statusBreakdown,
  upcomingAppointments,
} from "@/lib/domain/metrics";
import { cita, pago, paciente } from "../helpers/factories";

const now = new Date("2026-06-15T18:00:00Z");

describe("revenueBetween", () => {
  it("suma solo pagos cobrados dentro de la ventana (en céntimos)", () => {
    const pagos = [
      pago("a", 80_000, "paid", "2026-06-02T10:00:00Z"),
      pago("b", 50_050, "paid", "2026-06-10T10:00:00Z"),
      pago("c", 99_900, "pending", null),
      pago("d", 10_000, "refunded", "2026-06-11T10:00:00Z"),
      pago("e", 70_000, "paid", "2026-05-31T23:59:59Z"),
    ];
    expect(revenueBetween(pagos, new Date("2026-06-01T00:00:00Z"), now)).toBe(130_050);
  });
});

describe("conteos por ventana", () => {
  it("completedBetween y newPatientsBetween respetan el límite superior excluyente", () => {
    const from = new Date("2026-06-01T00:00:00Z");
    const to = new Date("2026-06-15T00:00:00Z");
    const citas = [
      cita("1", "2026-06-01T00:00:00Z"),
      cita("2", "2026-06-15T00:00:00Z"),
      cita("3", "2026-06-05T10:00:00Z", "cancelled"),
    ];
    expect(completedBetween(citas, from, to)).toBe(1);
    const pacientes = [paciente("p1", { createdAt: "2026-06-14T10:00:00Z" }), paciente("p2", { createdAt: "2026-06-15T00:00:00Z" })];
    expect(newPatientsBetween(pacientes, from, to)).toBe(1);
  });
});

describe("monthToDateRanges", () => {
  it("compara el mes en curso con el mismo tiempo transcurrido del anterior", () => {
    const r = monthToDateRanges(now, "UTC");
    expect(r.current.from.toISOString()).toBe("2026-06-01T00:00:00.000Z");
    expect(r.current.to).toEqual(now);
    expect(r.previous.from.toISOString()).toBe("2026-05-01T00:00:00.000Z");
    expect(r.previous.to.toISOString()).toBe("2026-05-15T18:00:00.000Z");
  });

  it("el inicio del mes depende de la zona del consultorio", () => {
    const limite = new Date("2026-04-01T05:00:00Z"); // 31 de marzo, 22:00 en Tijuana
    expect(monthToDateRanges(limite, "UTC").current.from.toISOString()).toBe("2026-04-01T00:00:00.000Z");
    expect(monthToDateRanges(limite, "America/Tijuana").current.from.toISOString()).toBe("2026-03-01T08:00:00.000Z");
  });
});

describe("overviewMetrics", () => {
  const pacientes = [
    paciente("p1", { createdAt: "2026-06-03T10:00:00Z" }),
    paciente("p2", { createdAt: "2026-05-05T10:00:00Z" }),
    paciente("p3", { createdAt: "2025-01-05T10:00:00Z" }),
  ];
  const citas = [
    cita("c1", "2026-06-03T10:00:00Z", "completed", { patientId: "p1" }),
    cita("c2", "2026-06-10T10:00:00Z", "completed", { patientId: "p1" }),
    cita("c3", "2026-05-06T10:00:00Z", "completed", { patientId: "p2" }),
    cita("c4", "2026-01-06T10:00:00Z", "completed", { patientId: "p3" }),
    cita("c5", "2026-06-12T10:00:00Z", "no_show", { patientId: "p3" }),
  ];
  const pagos = [
    pago("t1", 100_000, "paid", "2026-06-03T10:00:00Z"),
    pago("t2", 50_000, "paid", "2026-05-06T10:00:00Z"),
    pago("t3", 25_000, "pending", null),
    pago("t4", 5_000, "pending", null),
  ];
  const m = overviewMetrics({ now, timeZone: "UTC", patients: pacientes, appointments: citas, transactions: pagos });

  it("ingresos del mes contra el mes anterior, con variación relativa", () => {
    expect(m.revenue).toEqual({ current: 100_000, previous: 50_000, change: 1 });
  });
  it("consultas completadas y pacientes nuevos", () => {
    expect(m.completedAppointments).toEqual({ current: 2, previous: 1, change: 1 });
    expect(m.newPatients).toEqual({ current: 1, previous: 1, change: 0 });
  });
  it("pacientes activos: con consulta completada en los últimos 90 días", () => {
    expect(m.activePatients).toBe(2);
  });
  it("pendientes: suma y cuenta", () => {
    expect(m.pending).toEqual({ amount: 30_000, count: 2 });
  });
  it("sin base previa la variación es null", () => {
    const vacio = overviewMetrics({ now, timeZone: "UTC", patients: [], appointments: [], transactions: [] });
    expect(vacio.revenue.change).toBeNull();
    expect(vacio.activePatients).toBe(0);
    expect(vacio.pending).toEqual({ amount: 0, count: 0 });
  });
});

describe("monthlySeries", () => {
  it("devuelve 6 meses terminando en el actual (parcial)", () => {
    const serie = monthlySeries({
      now,
      timeZone: "UTC",
      appointments: [cita("c1", "2026-06-03T10:00:00Z"), cita("c2", "2026-04-03T10:00:00Z")],
      transactions: [pago("t1", 10_000, "paid", "2026-06-03T10:00:00Z"), pago("t2", 20_000, "paid", "2026-01-31T23:00:00Z")],
    });
    expect(serie).toHaveLength(6);
    expect(serie.map((p) => p.month.slice(0, 7))).toEqual(["2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06"]);
    expect(serie.map((p) => p.partial)).toEqual([false, false, false, false, false, true]);
    expect(serie[0]!.revenue).toBe(20_000);
    expect(serie[5]!.revenue).toBe(10_000);
    expect(serie[3]!.completedAppointments).toBe(1);
  });

  it("acepta otro número de meses y asigna un pago de fin de mes según la zona", () => {
    const pagos = [pago("t", 10_000, "paid", "2026-04-01T05:00:00Z")]; // 31 de marzo en Tijuana
    const utc = monthlySeries({ now, timeZone: "UTC", appointments: [], transactions: pagos }, 3);
    const tj = monthlySeries({ now, timeZone: "America/Tijuana", appointments: [], transactions: pagos }, 3);
    expect(utc.map((p) => p.revenue)).toEqual([10_000, 0, 0]); // abril
    expect(tj.map((p) => p.revenue)).toEqual([0, 0, 0]); // marzo queda fuera de 3 meses
    const tj4 = monthlySeries({ now, timeZone: "America/Tijuana", appointments: [], transactions: pagos }, 4);
    expect(tj4[0]!.revenue).toBe(10_000); // marzo
  });
});

describe("listas", () => {
  const citas = [
    cita("a", "2026-06-20T10:00:00Z", "scheduled"),
    cita("b", "2026-06-16T10:00:00Z", "confirmed"),
    cita("c", "2026-06-17T10:00:00Z", "cancelled"),
    cita("d", "2026-06-10T10:00:00Z", "scheduled"),
  ];
  it("upcomingAppointments: abiertas y futuras, ordenadas, con límite", () => {
    expect(upcomingAppointments(citas, now).map((c) => c.id)).toEqual(["b", "a"]);
    expect(upcomingAppointments(citas, now, 1).map((c) => c.id)).toEqual(["b"]);
  });

  it("appointmentsOnDay usa el día del consultorio y ordena por hora", () => {
    const lista = [
      cita("x", "2026-06-16T05:30:00Z"), // 15 de junio 22:30 en Tijuana
      cita("y", "2026-06-16T20:00:00Z"),
      cita("z", "2026-06-16T09:00:00Z"),
    ];
    const dia = new Date("2026-06-16T12:00:00Z");
    expect(appointmentsOnDay(lista, dia, "UTC").map((c) => c.id)).toEqual(["x", "z", "y"]);
    expect(appointmentsOnDay(lista, dia, "America/Tijuana").map((c) => c.id)).toEqual(["z", "y"]);
  });

  it("statusBreakdown cuenta por estado dentro de la ventana", () => {
    const r = statusBreakdown(
      [...citas, cita("e", "2026-06-16T12:00:00Z", "no_show"), cita("f", "2025-01-01T12:00:00Z", "completed")],
      new Date("2026-06-01T00:00:00Z"),
      new Date("2026-07-01T00:00:00Z"),
    );
    expect(r).toEqual({ scheduled: 2, confirmed: 1, completed: 0, cancelled: 1, no_show: 1 });
  });

  it("recentTransactions: más recientes primero y con límite", () => {
    const p = [
      pago("1", 1, "paid", "2026-06-01T00:00:00Z", { createdAt: "2026-06-01T00:00:00Z" }),
      pago("2", 1, "paid", "2026-06-03T00:00:00Z", { createdAt: "2026-06-03T00:00:00Z" }),
      pago("3", 1, "paid", "2026-06-02T00:00:00Z", { createdAt: "2026-06-02T00:00:00Z" }),
    ];
    expect(recentTransactions(p).map((t) => t.id)).toEqual(["2", "3", "1"]);
    expect(recentTransactions(p, 2)).toHaveLength(2);
  });
});

describe("operationalAlerts", () => {
  it("sin datos no hay alertas", () => {
    expect(operationalAlerts({ now, timeZone: "UTC", appointments: [], transactions: [] })).toEqual([]);
  });

  it("citas sin confirmar de hoy a pasado mañana (info)", () => {
    const alertas = operationalAlerts({
      now,
      timeZone: "UTC",
      appointments: [
        cita("1", "2026-06-15T20:00:00Z", "scheduled"),
        cita("2", "2026-06-17T23:00:00Z", "scheduled"),
        cita("3", "2026-06-18T00:00:00Z", "scheduled"), // fuera de la ventana de 3 días
        cita("4", "2026-06-16T10:00:00Z", "confirmed"),
      ],
      transactions: [],
    });
    expect(alertas).toHaveLength(1);
    expect(alertas[0]).toMatchObject({ id: "unconfirmed", severity: "info", title: "2 citas sin confirmar" });
  });

  it("pagos pendientes de más de 7 días (attention) e inasistencias (info)", () => {
    const alertas = operationalAlerts({
      now,
      timeZone: "UTC",
      appointments: [cita("n", "2026-06-12T10:00:00Z", "no_show"), cita("viejo", "2026-05-01T10:00:00Z", "no_show")],
      transactions: [
        pago("viejo", 1000, "pending", null, { createdAt: "2026-06-01T00:00:00Z" }),
        pago("nuevo", 1000, "pending", null, { createdAt: "2026-06-14T00:00:00Z" }),
      ],
    });
    expect(alertas.map((a) => [a.id, a.severity])).toEqual([
      ["overdue", "attention"],
      ["no-shows", "info"],
    ]);
    expect(alertas[0]!.title).toBe("1 pagos pendientes con más de 7 días");
    expect(alertas[1]!.title).toBe("1 inasistencias en los últimos 7 días");
  });
});
