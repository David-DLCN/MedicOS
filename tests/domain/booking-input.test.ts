import { describe, expect, it } from "vitest";
import {
  BOOKING_LIMITS,
  isPlausibleMxPhone,
  isValidBookingEmail,
  isValidPersonName,
  normalizePersonName,
  parseBookingInput,
} from "@/lib/domain/booking-input";

const TYPE = "11111111-2222-4333-8444-555555555555";
const valid = {
  slug: "dra-lucia-herrera",
  typeId: TYPE,
  startsAt: "2026-12-20T15:00:00.000Z",
  firstName: "María José",
  lastName: "De la Garza-Ruiz",
  birthDate: "1990-05-17",
  phone: "81 1234 5678",
  email: "Ana@Example.com",
  consent: "on",
  stamp: "v1.1.abc",
};
const TODAY = "2026-12-13";

describe("nombres", () => {
  it.each([
    ["María José", "María José"],
    ["O'Connor", "O'Connor"],
    ["O’Connor", "O’Connor"],
    ["De la Garza-Ruiz", "De la Garza-Ruiz"],
    ["Ma. Guadalupe", "Ma. Guadalupe"],
    ["Núñez", "Núñez"],
    ["  Ana   Sofía ", "Ana Sofía"],
    ["José", "José"],
  ])("acepta %j", (input, expected) => {
    const n = normalizePersonName(input);
    expect(n).toBe(expected);
    expect(isValidPersonName(n)).toBe(true);
  });

  it.each([
    "Ana2",
    "<b>Ana",
    "ana@x",
    "a/b",
    "Ana\nLópez",
    "A",
    "A".repeat(81),
    "   ",
    "-Ana",
    ".Ana",
    "'Ana",
    "李雷",
    "Ana😀",
  ])("rechaza %j", (input) => {
    expect(isValidPersonName(normalizePersonName(input))).toBe(false);
  });

  it("acepta 80 caracteres y rechaza 81", () => {
    expect(isValidPersonName("A".repeat(80))).toBe(true);
    expect(isValidPersonName("A".repeat(81))).toBe(false);
  });
});

describe("celular", () => {
  it.each([
    ["+520123456789", false],
    ["+521111111111", false],
    ["+52812345678", false],
    ["+528112345678", true],
    ["+5281123456789", false],
    ["8112345678", false],
  ])("%s", (phone, ok) => expect(isPlausibleMxPhone(phone)).toBe(ok));
});

describe("correo", () => {
  it.each([
    ["ana@example.com", true],
    ["a.b+c_d%e-f@mail.example.mx", true],
    [`${"a".repeat(64)}@example.com`, true],
    [`${"a".repeat(65)}@example.com`, false],
    ["ana@example", false],
    ["ana @example.com", false],
    ["ana@exa mple.com", false],
    ["ana@@example.com", false],
    ["@example.com", false],
    ["ana@example..com", false],
    ["ana@Example.com", false],
    [`a@${"b".repeat(250)}.com`, false],
  ])("%j", (email, ok) => expect(isValidBookingEmail(email)).toBe(ok));
});

describe("parseBookingInput", () => {
  it("normaliza y devuelve el valor", () => {
    const r = parseBookingInput(valid, TODAY);
    expect(r).toEqual({
      ok: true,
      value: {
        slug: valid.slug,
        typeId: TYPE,
        startsAt: "2026-12-20T15:00:00.000Z",
        firstName: "María José",
        lastName: "De la Garza-Ruiz",
        birthDate: "1990-05-17",
        phone: "+528112345678",
        email: "ana@example.com",
        stamp: "v1.1.abc",
      },
    });
  });

  it("normaliza el instante a UTC", () => {
    const r = parseBookingInput({ ...valid, startsAt: "2026-12-20T09:00:00-06:00" }, TODAY);
    expect(r).toMatchObject({ ok: true, value: { startsAt: "2026-12-20T15:00:00.000Z" } });
  });

  it("correo vacío es válido", () => {
    expect(parseBookingInput({ ...valid, email: "" }, TODAY)).toMatchObject({ ok: true, value: { email: "" } });
  });

  it.each([
    [{ slug: "Mal Slug" }],
    [{ slug: "ab" }],
    [{ typeId: "no-es-uuid" }],
    [{ typeId: "" }],
    [{ startsAt: "mañana" }],
    [{ startsAt: "2026-12-20T15:00:30.000Z" }],
    [{ startsAt: "2026-12-20T15:00:00.500Z" }],
  ])("horario, slug o tipo mal formados: %j", (patch) => {
    expect(parseBookingInput({ ...valid, ...patch }, TODAY)).toEqual({ ok: false, slot: true });
  });

  it.each([
    ["firstName", "Ana2"],
    ["firstName", "A"],
    ["lastName", "<b>"],
    ["birthDate", "2026-12-14"], // mañana
    ["birthDate", "1906-12-12"], // 120 años y 1 día
    ["birthDate", "2001-02-30"],
    ["birthDate", "17/05/1990"],
    ["phone", "0123456789"],
    ["phone", "1111111111"],
    ["phone", "812345678"],
    ["email", "ana@example"],
    ["consent", ""],
    ["consent", "true"],
  ] as const)("campo inválido %s = %j", (field, value) => {
    const r = parseBookingInput({ ...valid, [field]: value }, TODAY);
    expect(r.ok).toBe(false);
    expect(r).toHaveProperty(["fields", field]);
  });

  it("fecha de nacimiento: hoy y 120 años exactos son válidos", () => {
    expect(parseBookingInput({ ...valid, birthDate: TODAY }, TODAY).ok).toBe(true);
    expect(parseBookingInput({ ...valid, birthDate: "1906-12-13" }, TODAY).ok).toBe(true);
  });

  it("29 de febrero como día límite no rompe el cálculo", () => {
    expect(parseBookingInput({ ...valid, birthDate: "1908-02-29" }, "2028-02-29").ok).toBe(true);
    expect(parseBookingInput({ ...valid, birthDate: "1908-02-28" }, "2028-02-29").ok).toBe(false);
  });

  it("junta todos los errores de campo", () => {
    const r = parseBookingInput({ ...valid, firstName: "", phone: "1", consent: "" }, TODAY);
    expect(r.ok).toBe(false);
    if (!r.ok && "fields" in r) expect(Object.keys(r.fields).sort()).toEqual(["consent", "firstName", "phone"]);
  });

  it("faltantes no lanzan", () => {
    expect(parseBookingInput({}, TODAY)).toEqual({ ok: false, slot: true });
  });
});

it("BOOKING_LIMITS espeja el ADR 004", () => {
  expect(BOOKING_LIMITS).toMatchObject({ activePerContact: 3, recentPerPhone: 5, doctorPerHour: 20, doctorPerDay: 60 });
});
