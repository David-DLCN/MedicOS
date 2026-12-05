import { describe, expect, it } from "vitest";
import type { BusyInterval } from "@/lib/domain/booking";
import { availableDays, nextAvailable, slotStep } from "@/lib/domain/availability";
import { wallClock } from "@/lib/domain/dates";
import type { TimeZone } from "@/lib/domain/time-zones";

const now = new Date("2026-02-01T00:00:00Z");
const base = {
  durationMinutes: 30,
  busy: [] as BusyInterval[],
  now,
  noticeMinutes: 0,
  horizonDays: 400,
};

/** Horas de reloj ("09:00") de los horarios de un día. */
function relojes(slots: Date[], tz: TimeZone) {
  return slots.map((s) => {
    const w = wallClock(s, tz);
    return `${String(w.hour).padStart(2, "0")}:${String(w.minute).padStart(2, "0")}`;
  });
}

const DOMINGO_09_14 = { "0": [["09:00", "14:00"]] as [string, string][] };

describe("slotStep", () => {
  it("15 min para citas cortas y 30 min para el resto", () => {
    expect(slotStep(10)).toBe(15);
    expect(slotStep(15)).toBe(15);
    expect(slotStep(16)).toBe(30);
    expect(slotStep(60)).toBe(30);
  });
});

describe("availableDays: domingo de cambio de horario", () => {
  const tz: TimeZone = "America/Tijuana";
  const opciones = (from: string) => ({
    ...base,
    schedule: DOMINGO_09_14,
    from: new Date(from),
    days: 1,
    timeZone: tz,
  });

  const normal = availableDays(opciones("2026-03-15T20:00:00Z"))[0]!;
  const esperado = ["09:00", "09:30", "10:00", "10:30", "11:00", "11:30", "12:00", "12:30", "13:00", "13:30"];

  it("un domingo normal da 10 horarios de reloj de 09:00 a 13:30", () => {
    expect(relojes(normal.slots, tz)).toEqual(esperado);
  });

  it("domingo 8 de marzo (primavera): mismos horarios de reloj", () => {
    const dia = availableDays(opciones("2026-03-08T20:00:00Z"))[0]!;
    expect(dia.isoDate).toBe("2026-03-08");
    expect(relojes(dia.slots, tz)).toEqual(esperado);
    expect(dia.slots[0]!.toISOString()).toBe("2026-03-08T16:00:00.000Z");
  });

  it("domingo 1 de noviembre (otoño): mismos horarios de reloj", () => {
    const dia = availableDays(opciones("2026-11-01T20:00:00Z"))[0]!;
    expect(dia.isoDate).toBe("2026-11-01");
    expect(relojes(dia.slots, tz)).toEqual(esperado);
    expect(dia.slots[0]!.toISOString()).toBe("2026-11-01T17:00:00.000Z");
  });

  // Solicitud a `dominio` (severidad baja): con un horario que cruza la hora inexistente
  // (p. ej. 01:00-04:00 el domingo de primavera), 02:00 y 03:00 de reloj dan el mismo
  // instante y el widget recibiría horarios repetidos. Basta deduplicar por instante en
  // `availableDays`. Al corregir, cambiar `it.fails` por `it`.
  it("un horario que cruza la hora inexistente (01:00-04:00) no repite instantes", () => {
    const dia = availableDays({
      ...opciones("2026-03-08T20:00:00Z"),
      schedule: { "0": [["01:00", "04:00"]] },
    })[0]!;
    const unicos = new Set(dia.slots.map((s) => s.getTime()));
    expect(unicos.size).toBe(dia.slots.length);
  });

  it("recorre varios días seguidos con la fecha del calendario del consultorio", () => {
    const dias = availableDays({
      ...opciones("2026-03-06T20:00:00Z"),
      schedule: { "6": [["09:00", "10:00"]], "0": [["09:00", "10:00"]], "1": [["09:00", "10:00"]] },
      days: 4,
    });
    expect(dias.map((x) => x.isoDate)).toEqual(["2026-03-06", "2026-03-07", "2026-03-08", "2026-03-09"]);
    expect(dias.map((x) => x.slots.length)).toEqual([0, 2, 2, 2]);
    expect(dias[1]!.slots[0]!.toISOString()).toBe("2026-03-07T17:00:00.000Z");
    expect(dias[2]!.slots[0]!.toISOString()).toBe("2026-03-08T16:00:00.000Z");
    expect(dias[3]!.slots[0]!.toISOString()).toBe("2026-03-09T16:00:00.000Z");
  });
});

describe("availableDays: reglas generales", () => {
  const tz: TimeZone = "America/Monterrey";
  const lunes = { "1": [["09:00", "11:00"]] as [string, string][] };
  const from = new Date("2026-06-08T15:00:00Z"); // lunes 8 de junio, 09:00 en Monterrey
  const unDia = (extra: object = {}) =>
    availableDays({ ...base, schedule: lunes, from, days: 1, timeZone: tz, ...extra })[0]!;

  it("la última cita debe terminar a la hora de cierre", () => {
    expect(relojes(unDia().slots, tz)).toEqual(["09:00", "09:30", "10:00", "10:30"]);
    expect(relojes(unDia({ durationMinutes: 60 }).slots, tz)).toEqual(["09:00", "09:30", "10:00"]);
  });

  it("citas de 15 min generan una rejilla de 15 min", () => {
    expect(relojes(unDia({ durationMinutes: 15 }).slots, tz)).toHaveLength(8);
  });

  it("un día sin horario devuelve la lista vacía", () => {
    const martes = availableDays({ ...base, schedule: lunes, from: new Date("2026-06-09T15:00:00Z"), days: 1, timeZone: tz })[0]!;
    expect(martes.slots).toEqual([]);
  });

  it("el aviso mínimo oculta los horarios demasiado próximos", () => {
    const ahora = new Date("2026-06-08T15:00:00Z"); // 09:00 local
    const dia = unDia({ now: ahora, noticeMinutes: 60 });
    expect(relojes(dia.slots, tz)).toEqual(["10:00", "10:30"]);
  });

  it("el horizonte oculta los horarios demasiado lejanos", () => {
    const ahora = new Date("2026-06-08T15:00:00Z");
    const dia = unDia({ now: ahora, horizonDays: 0 });
    expect(relojes(dia.slots, tz)).toEqual(["09:00"]);
  });

  it("quita los horarios que chocan con una cita ocupada", () => {
    const busy = [{ startsAt: "2026-06-08T15:30:00Z", endsAt: "2026-06-08T16:30:00Z" }];
    const dia = unDia({ busy });
    // Ocupado 09:30-10:30: sobreviven 09:00 (termina 09:30, justo al borde) y 10:30.
    expect(relojes(dia.slots, tz)).toEqual(["09:00", "10:30"]);
  });

  it("una cita de 60 min no cabe si choca con lo que sigue", () => {
    const busy = [{ startsAt: "2026-06-08T16:00:00Z", endsAt: "2026-06-08T16:30:00Z" }];
    const dia = unDia({ busy, durationMinutes: 60 });
    expect(relojes(dia.slots, tz)).toEqual(["09:00"]);
  });

  it("varios rangos en el mismo día se concatenan en orden", () => {
    const dia = unDia({ schedule: { "1": [["09:00", "10:00"], ["16:00", "17:00"]] } });
    expect(relojes(dia.slots, tz)).toEqual(["09:00", "09:30", "16:00", "16:30"]);
  });

  it("date es el inicio del día en el consultorio", () => {
    expect(unDia().date.toISOString()).toBe("2026-06-08T06:00:00.000Z");
  });
});

describe("nextAvailable", () => {
  const tz: TimeZone = "America/Monterrey";
  const opts = {
    ...base,
    schedule: { "3": [["10:00", "11:00"]] as [string, string][] },
    from: new Date("2026-06-08T15:00:00Z"), // lunes
    days: 7,
    timeZone: tz,
  };

  it("devuelve el primer horario libre", () => {
    expect(nextAvailable(opts)?.toISOString()).toBe("2026-06-10T16:00:00.000Z");
  });

  it("salta los ocupados", () => {
    const busy = [{ startsAt: "2026-06-10T16:00:00Z", endsAt: "2026-06-10T16:30:00Z" }];
    expect(nextAvailable({ ...opts, busy })?.toISOString()).toBe("2026-06-10T16:30:00.000Z");
  });

  it("devuelve null si no hay nada en la ventana", () => {
    expect(nextAvailable({ ...opts, days: 2 })).toBeNull();
  });
});
