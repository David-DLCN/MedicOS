import { describe, expect, it } from "vitest";
import { IcsError, parseIcs } from "@/lib/calendar/ics";

const from = new Date("2026-01-01T00:00:00Z");
const to = new Date("2027-01-01T00:00:00Z");

function calendario(eventos: string[]) {
  return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Prueba//ES", ...eventos, "END:VCALENDAR"].join("\r\n");
}
function evento(lineas: string[]) {
  return ["BEGIN:VEVENT", ...lineas, "END:VEVENT"].join("\r\n");
}

describe("parseIcs: horas sin zona (flotantes)", () => {
  const flotante = calendario([
    evento(["UID:a1", "SUMMARY:Comida", "DTSTART:20260715T093000", "DTEND:20260715T103000"]),
  ]);

  it("en Tijuana en verano (PDT) 09:30 es 16:30Z", () => {
    const r = parseIcs(flotante, { from, to, timeZone: "America/Tijuana" });
    expect(r.events).toHaveLength(1);
    expect(r.events[0]).toMatchObject({
      uid: "a1",
      title: "Comida",
      startsAt: "2026-07-15T16:30:00.000Z",
      endsAt: "2026-07-15T17:30:00.000Z",
      allDay: false,
    });
  });

  it("en Tijuana en invierno (PST) 09:30 es 17:30Z", () => {
    const ics = flotante.replaceAll("20260715", "20260115");
    const r = parseIcs(ics, { from, to, timeZone: "America/Tijuana" });
    expect(r.events[0]!.startsAt).toBe("2026-01-15T17:30:00.000Z");
  });

  it("el mismo archivo en Monterrey (UTC-6 fijo) da 15:30Z", () => {
    const r = parseIcs(flotante, { from, to, timeZone: "America/Monterrey" });
    expect(r.events[0]!.startsAt).toBe("2026-07-15T15:30:00.000Z");
  });

  it("el domingo de primavera 09:30 es 16:30Z (ya en verano)", () => {
    const ics = flotante.replaceAll("20260715", "20260308");
    const r = parseIcs(ics, { from, to, timeZone: "America/Tijuana" });
    expect(r.events[0]!.startsAt).toBe("2026-03-08T16:30:00.000Z");
  });

  it("en UTC la hora flotante se queda igual", () => {
    expect(parseIcs(flotante, { from, to, timeZone: "UTC" }).events[0]!.startsAt).toBe("2026-07-15T09:30:00.000Z");
  });
});

describe("parseIcs: otros tipos de hora", () => {
  it("las horas en UTC ('Z') son exactas sin importar la zona", () => {
    const ics = calendario([evento(["UID:u", "SUMMARY:Junta", "DTSTART:20260715T160000Z", "DTEND:20260715T170000Z"])]);
    const r = parseIcs(ics, { from, to, timeZone: "America/Tijuana" });
    expect(r.events[0]!.startsAt).toBe("2026-07-15T16:00:00.000Z");
  });

  it("evento de día completo cubre el día del consultorio", () => {
    const ics = calendario([evento(["UID:d", "SUMMARY:Congreso", "DTSTART;VALUE=DATE:20260715", "DTEND;VALUE=DATE:20260716"])]);
    const r = parseIcs(ics, { from, to, timeZone: "America/Tijuana" });
    expect(r.events[0]).toMatchObject({
      allDay: true,
      startsAt: "2026-07-15T07:00:00.000Z",
      endsAt: "2026-07-16T07:00:00.000Z",
    });
  });

  it("día completo sin DTEND dura un día", () => {
    const ics = calendario([evento(["UID:d2", "DTSTART;VALUE=DATE:20260715"])]);
    const r = parseIcs(ics, { from, to, timeZone: "UTC" });
    expect(r.events[0]!.endsAt).toBe("2026-07-16T00:00:00.000Z");
  });

  it("título vacío se llama 'Evento' y se recortan espacios", () => {
    const ics = calendario([evento(["UID:t", "DTSTART:20260715T100000Z", "DTEND:20260715T110000Z", "LOCATION: Sala 2 "])]);
    const e = parseIcs(ics, { from, to, timeZone: "UTC" }).events[0]!;
    expect(e.title).toBe("Evento");
    expect(e.location).toBe("Sala 2");
  });

  it("TZID con VTIMEZONE propio se respeta", () => {
    const ics = calendario([
      [
        "BEGIN:VTIMEZONE",
        "TZID:Zona/Prueba",
        "BEGIN:STANDARD",
        "DTSTART:19700101T000000",
        "TZOFFSETFROM:-0500",
        "TZOFFSETTO:-0500",
        "END:STANDARD",
        "END:VTIMEZONE",
      ].join("\r\n"),
      evento(["UID:z", "SUMMARY:Con zona", "DTSTART;TZID=Zona/Prueba:20260715T100000", "DTEND;TZID=Zona/Prueba:20260715T110000"]),
    ]);
    const r = parseIcs(ics, { from, to, timeZone: "America/Tijuana" });
    expect(r.events[0]!.startsAt).toBe("2026-07-15T15:00:00.000Z");
  });
});

describe("parseIcs: ventana, límites y errores", () => {
  const dos = calendario([
    evento(["UID:1", "SUMMARY:Dentro", "DTSTART:20260715T100000Z", "DTEND:20260715T110000Z"]),
    evento(["UID:2", "SUMMARY:Fuera", "DTSTART:20250715T100000Z", "DTEND:20250715T110000Z"]),
  ]);

  it("descarta lo que cae fuera de la ventana y lo cuenta", () => {
    const r = parseIcs(dos, { from, to, timeZone: "UTC" });
    expect(r.events.map((e) => e.uid)).toEqual(["1"]);
    expect(r.skipped).toBe(1);
    expect(r.truncated).toBe(false);
  });

  it("maxEvents trunca y marca truncated", () => {
    const muchos = calendario(
      [1, 2, 3].map((n) => evento([`UID:m${n}`, "SUMMARY:x", `DTSTART:2026071${n}T100000Z`, `DTEND:2026071${n}T110000Z`])),
    );
    const r = parseIcs(muchos, { from, to, timeZone: "UTC", maxEvents: 2 });
    expect(r.events).toHaveLength(2);
    expect(r.truncated).toBe(true);
    expect(r.skipped).toBe(1);
  });

  it("devuelve los eventos ordenados por inicio", () => {
    const ics = calendario([
      evento(["UID:b", "DTSTART:20260716T100000Z", "DTEND:20260716T110000Z"]),
      evento(["UID:a", "DTSTART:20260715T100000Z", "DTEND:20260715T110000Z"]),
    ]);
    expect(parseIcs(ics, { from, to, timeZone: "UTC" }).events.map((e) => e.uid)).toEqual(["a", "b"]);
  });

  it("un fin anterior al inicio se corrige al inicio", () => {
    const ics = calendario([evento(["UID:r", "DTSTART:20260715T100000Z", "DTEND:20260715T090000Z"])]);
    const e = parseIcs(ics, { from, to, timeZone: "UTC" }).events[0]!;
    expect(e.endsAt).toBe(e.startsAt);
  });

  it("rechaza texto que no es un calendario", () => {
    expect(() => parseIcs("hola mundo", { from, to, timeZone: "UTC" })).toThrow(IcsError);
    expect(() => parseIcs("BEGIN:VEVENT\r\nEND:VEVENT", { from, to, timeZone: "UTC" })).toThrow(IcsError);
  });
});

describe("parseIcs: eventos repetidos", () => {
  it("expande una regla semanal a la misma hora de reloj a través del cambio de horario", () => {
    const ics = calendario([
      evento([
        "UID:s",
        "SUMMARY:Guardia",
        "DTSTART:20260303T090000",
        "DTEND:20260303T100000",
        "RRULE:FREQ=WEEKLY;COUNT=3",
      ]),
    ]);
    const r = parseIcs(ics, { from, to, timeZone: "America/Tijuana" });
    expect(r.events.map((e) => e.startsAt)).toEqual([
      "2026-03-03T17:00:00.000Z", // PST
      "2026-03-10T16:00:00.000Z", // PDT (después del 8 de marzo)
      "2026-03-17T16:00:00.000Z",
    ]);
  });

  it("respeta EXDATE", () => {
    const ics = calendario([
      evento([
        "UID:e",
        "DTSTART:20260706T100000Z",
        "DTEND:20260706T110000Z",
        "RRULE:FREQ=DAILY;COUNT=3",
        "EXDATE:20260707T100000Z",
      ]),
    ]);
    const r = parseIcs(ics, { from, to, timeZone: "UTC" });
    expect(r.events.map((e) => e.startsAt.slice(0, 10))).toEqual(["2026-07-06", "2026-07-08"]);
  });

  it("una ocurrencia movida (RECURRENCE-ID) reemplaza a la original", () => {
    const ics = calendario([
      evento(["UID:x", "SUMMARY:Serie", "DTSTART:20260706T100000Z", "DTEND:20260706T110000Z", "RRULE:FREQ=DAILY;COUNT=2"]),
      evento([
        "UID:x",
        "SUMMARY:Movida",
        "RECURRENCE-ID:20260707T100000Z",
        "DTSTART:20260707T150000Z",
        "DTEND:20260707T160000Z",
      ]),
    ]);
    const r = parseIcs(ics, { from, to, timeZone: "UTC" });
    expect(r.events.map((e) => [e.title, e.startsAt])).toEqual([
      ["Serie", "2026-07-06T10:00:00.000Z"],
      ["Movida", "2026-07-07T15:00:00.000Z"],
    ]);
  });

  it("una excepción sin evento maestro se conserva como evento suelto", () => {
    const ics = calendario([
      evento(["UID:h", "SUMMARY:Huérfana", "RECURRENCE-ID:20260707T100000Z", "DTSTART:20260707T150000Z", "DTEND:20260707T160000Z"]),
    ]);
    expect(parseIcs(ics, { from, to, timeZone: "UTC" }).events).toHaveLength(1);
  });
});
