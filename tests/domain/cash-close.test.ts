import { describe, expect, it } from "vitest";
import { cashClose, METHOD_ORDER } from "@/lib/domain/cash-close";
import { cita, pago } from "../helpers/factories";

const dia = new Date("2026-06-15T18:00:00Z");

describe("cashClose", () => {
  const citas = [
    cita("c1", "2026-06-15T15:00:00Z", "completed"),
    cita("c2", "2026-06-15T16:00:00Z", "completed"),
    cita("c3", "2026-06-15T17:00:00Z", "completed"),
    cita("c4", "2026-06-15T19:00:00Z", "cancelled"),
    cita("c5", "2026-06-14T19:00:00Z", "completed"),
  ];
  const pagos = [
    pago("t2", 30_000, "paid", "2026-06-15T17:00:00Z", { method: "card", appointmentId: "c2" }),
    pago("t1", 60_050, "paid", "2026-06-15T15:30:00Z", { method: "cash", appointmentId: "c1" }),
    pago("t3", 20_000, "paid", "2026-06-15T18:30:00Z", { method: "cash", appointmentId: "otra" }),
    pago("t4", 90_000, "paid", "2026-06-14T10:00:00Z", { method: "transfer", appointmentId: "c3" }),
    pago("t5", 15_000, "refunded", "2026-06-15T20:00:00Z", { method: "card" }),
    pago("t6", 10_000, "pending", null, { appointmentId: "c3" }),
    pago("t7", 10_000, "pending", null, { appointmentId: "c5" }),
  ];
  const cierre = cashClose(dia, pagos, citas, "UTC");

  it("lista lo cobrado ese día, del más antiguo al más reciente", () => {
    expect(cierre.collected.map((t) => t.id)).toEqual(["t1", "t2", "t3"]);
    expect(cierre.day.toISOString()).toBe("2026-06-15T00:00:00.000Z");
  });

  it("totales por método en céntimos, con los 4 métodos presentes", () => {
    expect(Object.keys(cierre.byMethod)).toEqual(METHOD_ORDER);
    expect(cierre.byMethod.cash).toEqual({ amount: 80_050, count: 2 });
    expect(cierre.byMethod.card).toEqual({ amount: 30_000, count: 1 });
    expect(cierre.byMethod.transfer).toEqual({ amount: 0, count: 0 });
    expect(cierre.byMethod.apple_pay).toEqual({ amount: 0, count: 0 });
    expect(cierre.totalCollected).toBe(110_050);
  });

  it("efectivo esperado en caja = solo lo cobrado en efectivo", () => {
    expect(cierre.expectedCash).toBe(80_050);
  });

  it("reembolsos del día", () => {
    expect(cierre.refunds).toEqual({ amount: 15_000, count: 1 });
  });

  it("consultas realizadas, prepagadas en otro día y pendientes de ese día", () => {
    expect(cierre.completedAppointments).toBe(3);
    expect(cierre.prepaidEarlier).toBe(1); // t4 cobrado el 14 por c3
    expect(cierre.pendingFromDay.map((t) => t.id)).toEqual(["t6"]);
  });

  it("un día sin movimiento queda en ceros", () => {
    const vacio = cashClose(new Date("2026-06-20T10:00:00Z"), pagos, citas, "UTC");
    expect(vacio.collected).toEqual([]);
    expect(vacio.totalCollected).toBe(0);
    expect(vacio.completedAppointments).toBe(0);
  });

  it("el día del consultorio manda: un cobro de las 23:00 en Tijuana cuenta ese día", () => {
    // 2026-06-16T06:00Z = 15 de junio 23:00 PDT
    const tarde = [pago("n", 5_000, "paid", "2026-06-16T06:00:00Z")];
    expect(cashClose(dia, tarde, [], "America/Tijuana").totalCollected).toBe(5_000);
    expect(cashClose(dia, tarde, [], "UTC").totalCollected).toBe(0);
  });

  it("en el domingo de cambio de horario el día dura 23 h pero cierra completo", () => {
    const tz = "America/Tijuana";
    const antes = [pago("a", 1_000, "paid", "2026-03-08T08:00:00Z")]; // 00:00 PST
    const ultimo = [pago("b", 2_000, "paid", "2026-03-09T06:59:00Z")]; // 23:59 PDT
    const siguiente = [pago("c", 4_000, "paid", "2026-03-09T07:00:00Z")]; // 00:00 del 9
    const domingo = new Date("2026-03-08T20:00:00Z");
    expect(cashClose(domingo, [...antes, ...ultimo, ...siguiente], [], tz).totalCollected).toBe(3_000);
  });
});
