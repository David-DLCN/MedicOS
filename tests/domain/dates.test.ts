import { describe, expect, it } from "vitest";
import {
  addDays,
  addMonths,
  ageOn,
  atClockTime,
  fromWallClock,
  isSameDay,
  isWithin,
  localHour,
  localWeekday,
  offsetMinutes,
  parseISODate,
  startOfDay,
  startOfMonth,
  startOfWeek,
  toISODate,
  wallClock,
} from "@/lib/domain/dates";

const iso = (d: Date) => d.toISOString();
const d = (s: string) => new Date(s);
const min = (h: number, m = 0) => h * 60 + m;

describe("horario de verano: Tijuana en 2026", () => {
  const tz = "America/Tijuana";

  it("el 8 de marzo (día de 23 h) empieza a las 08:00Z y el 9 a las 07:00Z", () => {
    expect(iso(startOfDay(d("2026-03-08T20:00:00Z"), tz))).toBe("2026-03-08T08:00:00.000Z");
    expect(iso(startOfDay(d("2026-03-09T20:00:00Z"), tz))).toBe("2026-03-09T07:00:00.000Z");
    const horas = (d("2026-03-09T07:00:00Z").getTime() - d("2026-03-08T08:00:00Z").getTime()) / 3_600_000;
    expect(horas).toBe(23);
  });

  it("09:00 del 8 de marzo ya es hora de verano: 16:00Z", () => {
    expect(iso(atClockTime("2026-03-08", min(9), tz))).toBe("2026-03-08T16:00:00.000Z");
  });

  it("02:30 del 8 de marzo no existe: se lee como 03:30 local (10:30Z)", () => {
    expect(iso(atClockTime("2026-03-08", min(2, 30), tz))).toBe("2026-03-08T10:30:00.000Z");
  });

  it("el 1 de noviembre (día de 25 h) empieza a las 07:00Z y el 2 a las 08:00Z", () => {
    expect(iso(startOfDay(d("2026-11-01T20:00:00Z"), tz))).toBe("2026-11-01T07:00:00.000Z");
    expect(iso(startOfDay(d("2026-11-02T20:00:00Z"), tz))).toBe("2026-11-02T08:00:00.000Z");
    const horas = (d("2026-11-02T08:00:00Z").getTime() - d("2026-11-01T07:00:00Z").getTime()) / 3_600_000;
    expect(horas).toBe(25);
  });

  it("01:30 del 1 de noviembre ocurre dos veces: gana el primer instante (08:30Z)", () => {
    expect(iso(atClockTime("2026-11-01", min(1, 30), tz))).toBe("2026-11-01T08:30:00.000Z");
  });

  it("después del cambio de otoño, 09:00 es hora estándar (17:00Z)", () => {
    expect(iso(atClockTime("2026-11-01", min(9), tz))).toBe("2026-11-01T17:00:00.000Z");
  });

  it("addDays suma días de calendario: misma hora de reloj a través del cambio", () => {
    const antes = d("2026-03-07T17:00:00Z"); // 09:00 PST
    const despues = addDays(antes, 1, tz);
    expect(iso(despues)).toBe("2026-03-08T16:00:00.000Z"); // 09:00 PDT, solo 23 h después
    expect(wallClock(despues, tz).hour).toBe(9);
  });

  it("addDays conserva segundos y milisegundos", () => {
    const base = d("2026-06-10T17:00:12.345Z");
    expect(iso(addDays(base, 2, tz))).toBe("2026-06-12T17:00:12.345Z");
  });

  it("offsetMinutes cambia de -480 a -420 al pasar el cambio", () => {
    expect(offsetMinutes(d("2026-03-08T09:59:00Z"), tz)).toBe(-480);
    expect(offsetMinutes(d("2026-03-08T10:00:00Z"), tz)).toBe(-420);
    expect(offsetMinutes(d("2026-11-01T08:59:00Z"), tz)).toBe(-420);
    expect(offsetMinutes(d("2026-11-01T09:00:00Z"), tz)).toBe(-480);
  });

  it("startOfWeek (lunes) y startOfMonth respetan el cambio", () => {
    // Domingo 8 de marzo a las 12:00 PDT -> lunes 2 de marzo 00:00 PST
    expect(iso(startOfWeek(d("2026-03-08T19:00:00Z"), tz))).toBe("2026-03-02T08:00:00.000Z");
    // Marzo empieza en PST, abril en PDT
    expect(iso(startOfMonth(d("2026-03-20T12:00:00Z"), tz))).toBe("2026-03-01T08:00:00.000Z");
    expect(iso(startOfMonth(d("2026-04-20T12:00:00Z"), tz))).toBe("2026-04-01T07:00:00.000Z");
  });
});

describe("otras zonas", () => {
  it("Ciudad Juárez: 09:00 del 8 de marzo es 15:00Z (MDT)", () => {
    expect(iso(atClockTime("2026-03-08", min(9), "America/Ciudad_Juarez"))).toBe("2026-03-08T15:00:00.000Z");
  });

  it("Ciudad Juárez: 09:00 en enero es 16:00Z (MST)", () => {
    expect(iso(atClockTime("2026-01-15", min(9), "America/Ciudad_Juarez"))).toBe("2026-01-15T16:00:00.000Z");
  });

  it.each(["America/Monterrey", "America/Chihuahua"] as const)(
    "%s: 09:00 en enero y en julio es 15:00Z (UTC-6 fijo)",
    (tz) => {
      expect(iso(atClockTime("2026-01-15", min(9), tz))).toBe("2026-01-15T15:00:00.000Z");
      expect(iso(atClockTime("2026-07-15", min(9), tz))).toBe("2026-07-15T15:00:00.000Z");
    },
  );

  it("Hermosillo: 09:00 en enero y en julio es 16:00Z (UTC-7 fijo)", () => {
    expect(iso(atClockTime("2026-01-15", min(9), "America/Hermosillo"))).toBe("2026-01-15T16:00:00.000Z");
    expect(iso(atClockTime("2026-07-15", min(9), "America/Hermosillo"))).toBe("2026-07-15T16:00:00.000Z");
  });

  it("Matamoros sigue el horario de verano de EE. UU. y Monterrey no", () => {
    expect(iso(atClockTime("2026-07-15", min(9), "America/Matamoros"))).toBe("2026-07-15T14:00:00.000Z");
    expect(iso(atClockTime("2026-07-15", min(9), "America/Monterrey"))).toBe("2026-07-15T15:00:00.000Z");
  });
});

describe("UTC (la demo)", () => {
  const tz = "UTC";

  it("las funciones se comportan como el calendario UTC", () => {
    const x = d("2026-03-08T13:45:30.250Z");
    expect(iso(startOfDay(x, tz))).toBe("2026-03-08T00:00:00.000Z");
    expect(iso(addDays(x, 1, tz))).toBe("2026-03-09T13:45:30.250Z");
    expect(iso(addDays(x, -90, tz))).toBe(iso(new Date(x.getTime() - 90 * 86_400_000)));
    expect(iso(startOfMonth(x, tz))).toBe("2026-03-01T00:00:00.000Z");
    expect(iso(addMonths(x, 1, tz))).toBe("2026-04-01T00:00:00.000Z");
    expect(iso(addMonths(x, -3, tz))).toBe("2025-12-01T00:00:00.000Z");
    expect(iso(startOfWeek(x, tz))).toBe("2026-03-02T00:00:00.000Z");
    expect(toISODate(x, tz)).toBe("2026-03-08");
    expect(localHour(x, tz)).toBe(13);
    expect(localWeekday(x, tz)).toBe(0);
    expect(offsetMinutes(x, tz)).toBe(0);
    expect(iso(atClockTime("2026-03-08", min(9, 15), tz))).toBe("2026-03-08T09:15:00.000Z");
  });

  it("atClockTime con 1440 minutos es el inicio del día siguiente", () => {
    expect(iso(atClockTime("2026-12-31", 1440, tz))).toBe("2027-01-01T00:00:00.000Z");
  });

  it("fromWallClock desborda como Date.UTC (día 32, mes 13)", () => {
    expect(iso(fromWallClock({ year: 2026, month: 1, day: 32 }, tz))).toBe("2026-02-01T00:00:00.000Z");
    expect(iso(fromWallClock({ year: 2026, month: 13, day: 1 }, tz))).toBe("2027-01-01T00:00:00.000Z");
  });

  it("medianoche en wallClock se lee como hora 0, no 24", () => {
    expect(wallClock(d("2026-05-05T00:00:00Z"), tz).hour).toBe(0);
  });
});

describe("el calendario depende de la zona", () => {
  it("la misma instancia cae en días distintos según la zona", () => {
    const x = d("2026-04-01T05:00:00Z");
    expect(toISODate(x, "UTC")).toBe("2026-04-01");
    expect(toISODate(x, "America/Tijuana")).toBe("2026-03-31");
    expect(localHour(x, "America/Tijuana")).toBe(22);
    expect(localWeekday(x, "America/Tijuana")).toBe(2); // martes
  });

  it("isSameDay compara en la zona del consultorio", () => {
    const a = d("2026-04-01T05:00:00Z");
    const b = d("2026-04-01T20:00:00Z");
    expect(isSameDay(a, b, "UTC")).toBe(true);
    expect(isSameDay(a, b, "America/Tijuana")).toBe(false);
  });

  it("addMonths siempre da el día 1 y cruza años", () => {
    expect(iso(addMonths(d("2026-01-31T12:00:00Z"), 1, "UTC"))).toBe("2026-02-01T00:00:00.000Z");
    expect(iso(addMonths(d("2026-11-15T12:00:00Z"), 3, "UTC"))).toBe("2027-02-01T00:00:00.000Z");
  });
});

describe("isWithin", () => {
  const from = d("2026-01-01T00:00:00Z");
  const to = d("2026-02-01T00:00:00Z");
  it("incluye el inicio y excluye el final", () => {
    expect(isWithin("2026-01-01T00:00:00Z", from, to)).toBe(true);
    expect(isWithin("2026-01-31T23:59:59Z", from, to)).toBe(true);
    expect(isWithin("2026-02-01T00:00:00Z", from, to)).toBe(false);
    expect(isWithin("2025-12-31T23:59:59Z", from, to)).toBe(false);
  });
  it("null no está dentro", () => {
    expect(isWithin(null, from, to)).toBe(false);
  });
});

describe("parseISODate", () => {
  it("lee una fecha válida como el inicio del día en la zona", () => {
    expect(iso(parseISODate("2026-03-08", "America/Tijuana")!)).toBe("2026-03-08T08:00:00.000Z");
    expect(iso(parseISODate("2026-02-28", "UTC")!)).toBe("2026-02-28T00:00:00.000Z");
    expect(iso(parseISODate("2028-02-29", "UTC")!)).toBe("2028-02-29T00:00:00.000Z");
  });

  it.each([
    "2026-02-30",
    "2026-13-01",
    "2026-00-10",
    "2026-04-31",
    "2027-02-29",
    "2026-1-5",
    "26-01-01",
    "2026-01-01T00:00:00Z",
    " 2026-01-01",
    "hoy",
    "",
  ])("rechaza %j", (valor) => {
    expect(parseISODate(valor, "UTC")).toBeNull();
  });

  it("rechaza null y undefined", () => {
    expect(parseISODate(null, "UTC")).toBeNull();
    expect(parseISODate(undefined, "UTC")).toBeNull();
  });
});

describe("ageOn", () => {
  const tz = "America/Monterrey";
  const nacimiento = "1990-05-10";

  it("el día anterior al cumpleaños aún no cumple", () => {
    expect(ageOn(nacimiento, atClockTime("2026-05-09", min(12), tz), tz)).toBe(35);
  });

  it("en el día del cumpleaños ya cumple (incluso a las 00:00 locales)", () => {
    expect(ageOn(nacimiento, atClockTime("2026-05-10", 0, tz), tz)).toBe(36);
    expect(ageOn(nacimiento, atClockTime("2026-05-10", min(23, 59), tz), tz)).toBe(36);
  });

  it("usa el calendario del consultorio, no el UTC", () => {
    // 11 de mayo 03:00Z sigue siendo 10 de mayo 21:00 en Monterrey.
    expect(ageOn(nacimiento, d("2026-05-11T03:00:00Z"), tz)).toBe(36);
    // 10 de mayo 03:00Z es 9 de mayo 21:00 en Monterrey.
    expect(ageOn(nacimiento, d("2026-05-10T03:00:00Z"), tz)).toBe(35);
    expect(ageOn(nacimiento, d("2026-05-10T03:00:00Z"), "UTC")).toBe(36);
  });

  it("mes anterior al cumpleaños y mes posterior", () => {
    expect(ageOn(nacimiento, d("2026-04-30T18:00:00Z"), tz)).toBe(35);
    expect(ageOn(nacimiento, d("2026-06-01T18:00:00Z"), tz)).toBe(36);
  });

  it("recién nacido: 0 años", () => {
    expect(ageOn("2026-05-01", d("2026-05-20T18:00:00Z"), tz)).toBe(0);
  });
});
