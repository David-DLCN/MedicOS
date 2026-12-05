import { describe, expect, it } from "vitest";
import {
  canInvoice,
  isCompanyRfc,
  isrWithholding,
  isValidRfc,
  normalizeRfc,
  selfInvoicePath,
  validateReceiver,
} from "@/lib/domain/invoicing";
import type { CfdiReceiver, Transaction } from "@/lib/domain/types";

// RFC genéricos de prueba del SAT (no corresponden a personas reales).
const RFC_PERSONA = "XAXX010101000";

const receptor = (cambios: Partial<CfdiReceiver> = {}): CfdiReceiver => ({
  rfc: RFC_PERSONA,
  name: "Paciente de Prueba",
  taxRegime: "612",
  postalCode: "64000",
  cfdiUse: "D01",
  email: "paciente@example.com",
  ...cambios,
});

const transaccion = (cambios: Partial<Transaction> = {}): Transaction => ({
  id: "tx_123",
  doctorId: "d1",
  appointmentId: "a1",
  patientId: "p1",
  amount: { amount: 85000, currency: "MXN" },
  status: "paid",
  method: "card",
  createdAt: "2026-03-01T15:00:00.000Z",
  settledAt: "2026-03-01T15:01:00.000Z",
  ...cambios,
});

describe("normalizeRfc", () => {
  it("quita espacios y guiones y pasa a mayúsculas", () => {
    expect(normalizeRfc("  xaxx 010101-000 ")).toBe("XAXX010101000");
  });
});

describe("isValidRfc", () => {
  it("acepta persona física de 13 caracteres", () => {
    expect(isValidRfc(RFC_PERSONA)).toBe(true);
  });
  it("acepta persona moral de 12 caracteres", () => {
    expect(isValidRfc("ABC010101AB1")).toBe(true);
  });
  it("acepta minúsculas y separadores", () => {
    expect(isValidRfc("xaxx-010101 000")).toBe(true);
  });
  it("acepta Ñ y & en las letras iniciales", () => {
    expect(isValidRfc("ÑAB010101AB1")).toBe(true);
    expect(isValidRfc("A&B010101AB1")).toBe(true);
  });
  it.each([
    ["mes 13", "XAXX011301000"],
    ["mes 00", "XAXX010001000"],
    ["día 32", "XAXX010132000"],
    ["día 00", "XAXX010100000"],
    ["muy corto", "XAXX0101"],
    ["muy largo", "XAXX0101010001"],
    ["vacío", ""],
    ["letras en la fecha", "XAXXAB0101000"],
  ])("rechaza RFC con %s", (_caso, rfc) => {
    expect(isValidRfc(rfc)).toBe(false);
  });
});

describe("isCompanyRfc", () => {
  it("distingue empresa (12) de persona (13)", () => {
    expect(isCompanyRfc("ABC010101AB1")).toBe(true);
    expect(isCompanyRfc(RFC_PERSONA)).toBe(false);
  });
  it("ignora espacios al contar", () => {
    expect(isCompanyRfc(" ABC 010101 AB1 ")).toBe(true);
  });
});

describe("isrWithholding", () => {
  it("retiene 10 % a empresas, en céntimos", () => {
    expect(isrWithholding(100000, "ABC010101AB1")).toBe(10000);
  });
  it("no retiene a personas físicas", () => {
    expect(isrWithholding(100000, RFC_PERSONA)).toBe(0);
  });
  it("redondea a céntimo entero", () => {
    expect(isrWithholding(12345, "ABC010101AB1")).toBe(1235); // 1234.5 -> 1235
    expect(Number.isInteger(isrWithholding(99999, "ABC010101AB1"))).toBe(true);
  });
  it("devuelve 0 con monto 0", () => {
    expect(isrWithholding(0, "ABC010101AB1")).toBe(0);
  });
});

describe("validateReceiver", () => {
  it("no devuelve errores con un receptor completo", () => {
    expect(validateReceiver(receptor())).toEqual({});
  });
  it("marca el RFC inválido", () => {
    expect(validateReceiver(receptor({ rfc: "123" })).rfc).toBeDefined();
  });
  it("exige nombre de al menos 3 caracteres sin contar espacios de los lados", () => {
    expect(validateReceiver(receptor({ name: "  ab  " })).name).toBeDefined();
    expect(validateReceiver(receptor({ name: "Abc" })).name).toBeUndefined();
  });
  it("exige régimen fiscal y uso de CFDI", () => {
    const errores = validateReceiver(receptor({ taxRegime: "", cfdiUse: "" }));
    expect(errores.taxRegime).toBeDefined();
    expect(errores.cfdiUse).toBeDefined();
  });
  it("exige código postal de exactamente 5 dígitos", () => {
    for (const cp of ["6400", "640000", "6400a", ""]) {
      expect(validateReceiver(receptor({ postalCode: cp })).postalCode).toBeDefined();
    }
    expect(validateReceiver(receptor({ postalCode: " 64000 " })).postalCode).toBeUndefined();
  });
  it("rechaza D01 para una empresa y sugiere G03", () => {
    const errores = validateReceiver(receptor({ rfc: "ABC010101AB1", cfdiUse: "D01" }));
    expect(errores.cfdiUse).toContain("G03");
  });
  it("permite G03 para una empresa", () => {
    expect(validateReceiver(receptor({ rfc: "ABC010101AB1", cfdiUse: "G03" }))).toEqual({});
  });
  it("con RFC inválido no agrega además el error de D01", () => {
    const errores = validateReceiver(receptor({ rfc: "ABC0101", cfdiUse: "D01" }));
    expect(errores.cfdiUse).toBeUndefined();
    expect(errores.rfc).toBeDefined();
  });
  it.each(["sin-arroba", "a@b", "a b@c.com", "", "@c.com"])("rechaza el correo %j", (email) => {
    expect(validateReceiver(receptor({ email })).email).toBeDefined();
  });
  it("acumula varios errores a la vez", () => {
    const errores = validateReceiver(receptor({ rfc: "x", name: "", postalCode: "1", email: "x" }));
    expect(Object.keys(errores).sort()).toEqual(["email", "name", "postalCode", "rfc"]);
  });
});

describe("canInvoice", () => {
  it("solo permite facturar consultas pagadas", () => {
    expect(canInvoice(transaccion({ status: "paid" }))).toBe(true);
    for (const status of ["pending", "refunded", "failed"] as const) {
      expect(canInvoice(transaccion({ status: status as Transaction["status"] }))).toBe(false);
    }
  });
});

describe("selfInvoicePath", () => {
  it("usa el token cuando existe", () => {
    expect(selfInvoicePath(transaccion({ invoiceToken: "tok-abc" }))).toBe("/facturar/tok-abc");
  });
  it("usa el id de la transacción en modo demo", () => {
    expect(selfInvoicePath(transaccion())).toBe("/facturar/tx_123");
  });
});
