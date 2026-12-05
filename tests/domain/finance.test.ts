import { describe, expect, it } from "vitest";
import {
  activityDate,
  filterTransactions,
  financeSummary,
  pendingPayments,
  periodRanges,
  revenueByConsultation,
  revenueByMethod,
} from "@/lib/domain/finance";
import { pago } from "../helpers/factories";

const now = new Date("2026-06-15T18:00:00Z");
const iso = (d: Date) => d.toISOString();

describe("periodRanges", () => {
  it("'month': mes en curso contra el mismo tramo del anterior", () => {
    const r = periodRanges("month", now, "UTC");
    expect(iso(r.current.from)).toBe("2026-06-01T00:00:00.000Z");
    expect(iso(r.previous.from)).toBe("2026-05-01T00:00:00.000Z");
  });

  it("'last_month': mes anterior completo contra el anterior a ese", () => {
    const r = periodRanges("last_month", now, "UTC");
    expect([iso(r.current.from), iso(r.current.to)]).toEqual(["2026-05-01T00:00:00.000Z", "2026-06-01T00:00:00.000Z"]);
    expect([iso(r.previous.from), iso(r.previous.to)]).toEqual(["2026-04-01T00:00:00.000Z", "2026-05-01T00:00:00.000Z"]);
  });

  it("'90d': 90 días de calendario hasta ahora y una ventana previa de igual duración", () => {
    const r = periodRanges("90d", now, "UTC");
    expect(iso(r.current.from)).toBe("2026-03-18T00:00:00.000Z");
    expect(r.current.to).toEqual(now);
    expect(r.previous.to).toEqual(r.current.from);
    expect(r.current.to.getTime() - r.current.from.getTime()).toBe(r.current.from.getTime() - r.previous.from.getTime());
  });

  it("'last_month' en Tijuana (mayo empieza en horario de verano)", () => {
    const r = periodRanges("last_month", now, "America/Tijuana");
    expect(iso(r.current.from)).toBe("2026-05-01T07:00:00.000Z");
    expect(iso(r.current.to)).toBe("2026-06-01T07:00:00.000Z");
    expect(iso(r.previous.from)).toBe("2026-04-01T07:00:00.000Z");
  });

  it("'last_month' en enero retrocede a diciembre del año anterior", () => {
    const r = periodRanges("last_month", new Date("2026-01-10T12:00:00Z"), "UTC");
    expect(iso(r.current.from)).toBe("2025-12-01T00:00:00.000Z");
  });
});

describe("activityDate", () => {
  it("usa la fecha de cobro si existe y si no la de registro", () => {
    expect(activityDate(pago("a", 1, "paid", "2026-06-02T00:00:00Z", { createdAt: "2026-06-01T00:00:00Z" }))).toBe("2026-06-02T00:00:00Z");
    expect(activityDate(pago("b", 1, "pending", null, { createdAt: "2026-06-01T00:00:00Z" }))).toBe("2026-06-01T00:00:00Z");
  });
});

describe("financeSummary", () => {
  const pagos = [
    pago("a", 100_001, "paid", "2026-06-02T10:00:00Z"),
    pago("b", 50_000, "paid", "2026-06-05T10:00:00Z"),
    pago("c", 30_000, "paid", "2026-05-05T10:00:00Z"),
    pago("d", 20_000, "refunded", "2026-06-06T10:00:00Z"),
    pago("e", 40_000, "pending", null, { createdAt: "2026-06-01T10:00:00Z" }),
    pago("f", 10_000, "pending", null, { createdAt: "2026-06-14T10:00:00Z" }),
    pago("g", 5_000, "failed", "2026-06-03T10:00:00Z"),
  ];
  const resumen = financeSummary(pagos, periodRanges("month", now, "UTC"), now);

  it("ingresos con variación contra el periodo previo", () => {
    expect(resumen.revenue.current).toBe(150_001);
    expect(resumen.revenue.previous).toBe(30_000);
    expect(resumen.revenue.change).toBeCloseTo(4.0, 3);
  });
  it("ticket promedio en céntimos enteros (redondeado)", () => {
    expect(resumen.paidCount).toBe(2);
    expect(resumen.averageTicket).toBe(75_001); // 150001 / 2 = 75000.5
  });
  it("reembolsos y pendientes (con vencidos de más de 7 días)", () => {
    expect(resumen.refunds).toEqual({ amount: 20_000, count: 1 });
    expect(resumen.pending).toEqual({ amount: 50_000, count: 2, overdueCount: 1 });
  });
  it("sin cobros: ticket 0 y variación null", () => {
    const vacio = financeSummary([], periodRanges("month", now, "UTC"), now);
    expect(vacio.averageTicket).toBe(0);
    expect(vacio.revenue.change).toBeNull();
  });
});

describe("pendingPayments", () => {
  it("ordena del más antiguo al más reciente y marca vencidos con más de 7 días", () => {
    const lista = pendingPayments(
      [
        pago("nuevo", 1, "pending", null, { createdAt: "2026-06-14T18:00:00Z" }),
        pago("limite", 1, "pending", null, { createdAt: "2026-06-08T18:00:00Z" }), // 7 días exactos
        pago("viejo", 1, "pending", null, { createdAt: "2026-06-07T17:00:00Z" }), // 8 días
        pago("cobrado", 1, "paid", "2026-06-01T00:00:00Z"),
      ],
      now,
    );
    expect(lista.map((p) => [p.transaction.id, p.ageDays, p.overdue])).toEqual([
      ["viejo", 8, true],
      ["limite", 7, false],
      ["nuevo", 0, false],
    ]);
  });
});

describe("desgloses", () => {
  const ventana = { from: new Date("2026-06-01T00:00:00Z"), to: now };
  const pagos = [
    pago("a", 60_000, "paid", "2026-06-02T10:00:00Z", { method: "cash", appointmentId: "c1" }),
    pago("b", 30_000, "paid", "2026-06-03T10:00:00Z", { method: "card", appointmentId: "c2" }),
    pago("c", 10_000, "paid", "2026-06-04T10:00:00Z", { method: "cash", appointmentId: "c3" }),
    pago("d", 99_000, "refunded", "2026-06-05T10:00:00Z", { method: "card" }),
    pago("e", 99_000, "paid", "2026-05-05T10:00:00Z", { method: "transfer" }),
  ];

  it("revenueByMethod: monto, cuenta y participación, de mayor a menor", () => {
    const r = revenueByMethod(pagos, ventana);
    expect(r.map((i) => i.key)).toEqual(["cash", "card"]);
    expect(r[0]).toEqual({ key: "cash", amount: 70_000, count: 2, share: 0.7 });
    expect(r[1]!.share).toBeCloseTo(0.3);
  });

  it("revenueByMethod sin cobros: lista vacía", () => {
    expect(revenueByMethod([], ventana)).toEqual([]);
  });

  it("revenueByConsultation agrupa por tipo y manda lo desconocido a 'Otras'", () => {
    const tipos: Record<string, { name: string }> = { c1: { name: "Primera vez" }, c2: { name: "Primera vez" } };
    const r = revenueByConsultation(pagos, ventana, (id) => tipos[id] as never);
    expect(r).toEqual([
      { key: "Primera vez", amount: 90_000, count: 2, share: 0.9 },
      { key: "Otras", amount: 10_000, count: 1, share: 0.1 },
    ]);
  });

  it("participación 0 cuando el total es 0", () => {
    const r = revenueByMethod([pago("z", 0, "paid", "2026-06-02T10:00:00Z")], ventana);
    expect(r).toEqual([{ key: "cash", amount: 0, count: 1, share: 0 }]);
  });
});

describe("filterTransactions", () => {
  const ventana = { from: new Date("2026-06-01T00:00:00Z"), to: now };
  const pagos = [
    pago("a", 1, "paid", "2026-06-02T10:00:00Z", { method: "cash" }),
    pago("b", 1, "paid", "2026-06-09T10:00:00Z", { method: "card" }),
    pago("c", 1, "pending", null, { method: "card", createdAt: "2026-06-05T10:00:00Z" }),
    pago("d", 1, "paid", "2026-05-09T10:00:00Z", { method: "card" }),
  ];
  it("filtra por ventana, estado y método y ordena por actividad descendente", () => {
    expect(filterTransactions(pagos, { window: ventana, status: "all", method: "all" }).map((t) => t.id)).toEqual(["b", "c", "a"]);
    expect(filterTransactions(pagos, { window: ventana, status: "paid", method: "all" }).map((t) => t.id)).toEqual(["b", "a"]);
    expect(filterTransactions(pagos, { window: ventana, status: "all", method: "card" }).map((t) => t.id)).toEqual(["b", "c"]);
    expect(filterTransactions(pagos, { window: ventana, status: "pending", method: "cash" })).toEqual([]);
  });
});
