import { describe, expect, it } from "vitest";
import { parseBookingInput } from "@/lib/domain/booking-input";
import { MAX_DUPLICATE_CANDIDATES, createPatientErrorFields, parseNewPatientInput, probableDuplicates } from "@/lib/domain/patient-input";
import {
  celularesInvalidos, celularesValidos, correosInvalidos, correosValidos, nombresInvalidos, nombresValidos,
} from "../fixtures/person-input-cases";
import { paciente } from "../helpers/factories";

const HOY = "2026-12-13";
const base = { firstName: "Lucía", lastName: "Ramírez Ficticia", birthDate: "1988-02-14", phone: "81 5555 0101", email: "" };
/** Los datos de una reserva que no pertenecen a la persona; el alta manual no debe pedirlos. */
const reserva = { slug: "dra-lucia-herrera", typeId: "11111111-2222-4333-8444-555555555555", startsAt: "2026-12-20T15:00:00.000Z", consent: "on", stamp: "v1.1.abc" };

describe("parseNewPatientInput: mismas reglas que la reserva, con textos para el médico", () => {
  const casos: [string, string, string][] = [];
  for (const [v] of nombresValidos) casos.push(["firstName", v, "nombre válido"], ["lastName", v, "apellido válido"]);
  for (const v of nombresInvalidos) casos.push(["firstName", v, "nombre inválido"], ["lastName", v, "apellido inválido"]);
  for (const v of [...celularesValidos, ...celularesInvalidos]) casos.push(["phone", v, "celular"]);
  for (const v of [...correosValidos, ...correosInvalidos]) casos.push(["email", v, "correo"]);

  it.each(casos)("D1 · marca los mismos campos que parseBookingInput: %s = %j (%s)", (campo, valor) => {
    const raw = { ...base, [campo]: valor };
    const alta = parseNewPatientInput(raw, HOY);
    const reservada = parseBookingInput({ ...reserva, ...raw }, HOY);
    expect(alta.ok).toBe(reservada.ok);
    if (!alta.ok && !reservada.ok && "fields" in reservada) {
      const sinConsentimiento = Object.keys(reservada.fields).filter((k) => k !== "consent").sort();
      expect(Object.keys(alta.fields).sort()).toEqual(sinConsentimiento);
    }
  });

  it("D1 · las fechas de nacimiento límite se tratan igual que en la reserva", () => {
    for (const birthDate of ["2026-12-13", "2026-12-14", "1906-12-13", "1906-12-12", "2001-02-30", "17/05/1990", ""]) {
      const alta = parseNewPatientInput({ ...base, birthDate }, HOY);
      const reservada = parseBookingInput({ ...reserva, ...base, birthDate }, HOY);
      expect(alta.ok, birthDate).toBe(reservada.ok);
    }
  });

  it("D1 · todo vacío marca los cuatro campos obligatorios, con texto para el médico y sin marcar el correo", () => {
    const r = parseNewPatientInput({}, HOY);
    expect(r).toEqual({
      ok: false,
      fields: {
        firstName: "Escribe el nombre.",
        lastName: "Escribe los apellidos.",
        birthDate: "Escribe la fecha de nacimiento.",
        phone: "Escribe el celular.",
      },
    });
  });

  it("D1 · los textos de campos inválidos hablan al médico, no al paciente", () => {
    const r = parseNewPatientInput({ ...base, firstName: "Ana2", lastName: "<b>", birthDate: "2026-12-14", phone: "0123456789", email: "ana@example" }, HOY);
    expect(r).toEqual({
      ok: false,
      fields: {
        firstName: "Usa solo letras en el nombre.",
        lastName: "Usa solo letras en los apellidos.",
        birthDate: "Revisa la fecha de nacimiento.",
        phone: "Escribe un celular de 10 dígitos.",
        email: "Ese correo no es válido.",
      },
    });
    for (const texto of Object.values((r as { fields: Record<string, string> }).fields)) expect(texto).not.toMatch(/\btu\b|\btus\b/);
  });

  it.each([
    ["81 1234 5678", "+528112345678"],
    ["8112345678", "+528112345678"],
    ["(81) 1234-5678", "+528112345678"],
    ["+52 81 1234 5678", "+528112345678"],
    ["+528112345678", "+528112345678"],
  ])("D3 · el celular %j queda como %s", (entrada, esperado) => {
    const r = parseNewPatientInput({ ...base, phone: entrada }, HOY);
    expect(r.ok && r.value.phone).toBe(esperado);
  });

  it("D3 · el correo se guarda sin espacios y en minúsculas; sin correo queda vacío", () => {
    const r = parseNewPatientInput({ ...base, email: "  ANA.Prueba@Example.COM " }, HOY);
    expect(r.ok && r.value.email).toBe("ana.prueba@example.com");
    const sin = parseNewPatientInput({ ...base, email: "" }, HOY);
    expect(sin.ok && sin.value.email).toBe("");
  });

  it("D3 · los nombres se normalizan (espacios repetidos y de los extremos)", () => {
    const r = parseNewPatientInput({ ...base, firstName: "  María   José ", lastName: " De la  Garza " }, HOY);
    expect(r.ok && [r.value.firstName, r.value.lastName]).toEqual(["María José", "De la Garza"]);
  });

  it("D4 · no pide consentimiento, ni horario, ni tipo de consulta, ni marca, ni identificador de consultorio", () => {
    const r = parseNewPatientInput(base, HOY);
    expect(r).toEqual({ ok: true, value: { firstName: "Lucía", lastName: "Ramírez Ficticia", birthDate: "1988-02-14", phone: "+528155550101", email: "" } });
    // Y los datos extra de la reserva no cambian el resultado ni se cuelan en el valor.
    const conExtras = parseNewPatientInput({ ...base, ...reserva, doctorId: "otro", consent: "" }, HOY);
    expect(conExtras).toEqual(r);
  });

  it("acepta hoy como fecha de nacimiento y rechaza mañana", () => {
    expect(parseNewPatientInput({ ...base, birthDate: HOY }, HOY).ok).toBe(true);
    expect(parseNewPatientInput({ ...base, birthDate: "2026-12-14" }, HOY).ok).toBe(false);
  });
});

describe("createPatientErrorFields: códigos de la base a campos", () => {
  it.each([
    ["invalid_name", ["firstName", "lastName"]],
    ["invalid_phone", ["phone"]],
    ["invalid_email", ["email"]],
    ["invalid_birth_date", ["birthDate"]],
  ])("X7 · %s marca %j con texto", (codigo, campos) => {
    const fields = createPatientErrorFields(codigo);
    expect(Object.keys(fields ?? {}).sort()).toEqual([...campos].sort());
    for (const texto of Object.values(fields ?? {})) expect(texto).toMatch(/\S/);
  });

  it.each(["not_allowed", "", "permission denied", "toString", "__proto__", "constructor"])("X7 · %j no es un campo y devuelve null", (codigo) => {
    expect(createPatientErrorFields(codigo)).toBeNull();
  });

  it("devuelve una copia: cambiarla no altera las siguientes llamadas", () => {
    const a = createPatientErrorFields("invalid_phone")!;
    a.phone = "otro";
    expect(createPatientErrorFields("invalid_phone")!.phone).not.toBe("otro");
  });
});

describe("probableDuplicates: mismo nacimiento y mismos 10 dígitos de celular", () => {
  const entrada = { phone: "+528112345678", birthDate: "1990-05-10" };

  it("D5 · el celular guardado con espacios, con +52 o sin él coincide con el E.164", () => {
    const pacientes = [
      paciente("p1", { phone: "81 1234 5678" }),
      paciente("p2", { phone: "+52 81 1234 5678" }),
      paciente("p3", { phone: "+528112345678" }),
      paciente("p4", { phone: "(81) 1234-5678" }),
    ];
    expect(probableDuplicates(pacientes, entrada).map((p) => p.id)).toEqual(["p4", "p3", "p2", "p1"]);
  });

  it("D5 · otra fecha de nacimiento u otro celular no coinciden", () => {
    const pacientes = [paciente("p1", { dateOfBirth: "1990-05-11" }), paciente("p2", { phone: "81 1234 5679" }), paciente("p3", { phone: "" })];
    expect(probableDuplicates(pacientes, entrada)).toEqual([]);
  });

  it("D5 · el nombre no cuenta", () => {
    const pacientes = [paciente("p1", { firstName: "Ma.", lastName: "Guadalupe" })];
    expect(probableDuplicates(pacientes, entrada).map((p) => p.id)).toEqual(["p1"]);
  });

  it("D5 · ordena de la más reciente a la más antigua y luego por id descendente", () => {
    const pacientes = [
      paciente("b", { createdAt: "2026-01-02T00:00:00Z" }),
      paciente("z", { createdAt: "2026-01-01T00:00:00Z" }),
      paciente("a", { createdAt: "2026-01-02T00:00:00Z" }),
    ];
    expect(probableDuplicates(pacientes, entrada).map((p) => p.id)).toEqual(["b", "a", "z"]);
  });

  it("D5 · devuelve como máximo 20, los más recientes", () => {
    const pacientes = Array.from({ length: 25 }, (_, i) => paciente(`p${String(i).padStart(2, "0")}`, { createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, 24 - i)).toISOString() }));
    const r = probableDuplicates(pacientes, entrada);
    expect(r).toHaveLength(MAX_DUPLICATE_CANDIDATES);
    expect(r[0].id).toBe("p00");
    expect(r.at(-1)!.id).toBe("p19");
  });

  it("no modifica la lista recibida", () => {
    const pacientes = [paciente("b", { createdAt: "2026-01-02T00:00:00Z" }), paciente("a", { createdAt: "2026-01-01T00:00:00Z" })];
    const copia = structuredClone(pacientes);
    probableDuplicates(pacientes, entrada);
    expect(pacientes).toEqual(copia);
  });
});
