import { describe, expect, it } from "vitest";
import { indexById, patientName } from "@/lib/domain/lookup";
import { formatMxPhone, isValidMxPhone, phoneDigits, toE164Mx } from "@/lib/domain/phone";

describe("indexById", () => {
  it("indexa por id y permite buscar en O(1)", () => {
    const mapa = indexById([{ id: "a", n: 1 }, { id: "b", n: 2 }]);
    expect(mapa.get("b")?.n).toBe(2);
    expect(mapa.size).toBe(2);
  });
  it("con una lista vacía devuelve un mapa vacío", () => {
    expect(indexById([]).size).toBe(0);
  });
  it("con ids repetidos gana el último", () => {
    expect(indexById([{ id: "a", n: 1 }, { id: "a", n: 2 }]).get("a")?.n).toBe(2);
  });
});

describe("patientName", () => {
  it("une nombre y apellido", () => {
    expect(patientName({ firstName: "Ana", lastName: "Prueba" })).toBe("Ana Prueba");
  });
  it("devuelve un texto por defecto si el paciente no existe", () => {
    expect(patientName(undefined)).toBe("Paciente desconocido");
  });
});

describe("phoneDigits", () => {
  it("deja solo dígitos", () => {
    expect(phoneDigits("(81) 1234-5678")).toBe("8112345678");
  });
  it("quita el prefijo 52 solo cuando el total es de 12 dígitos", () => {
    expect(phoneDigits("+52 81 1234 5678")).toBe("8112345678");
    expect(phoneDigits("528112345678")).toBe("8112345678");
    expect(phoneDigits("5281123456")).toBe("5281123456"); // 10 dígitos que empiezan con 52 (lada 52x)
  });
  it("devuelve vacío sin dígitos", () => {
    expect(phoneDigits("abc")).toBe("");
  });
});

describe("isValidMxPhone", () => {
  it("acepta 10 dígitos con o sin formato y con +52", () => {
    expect(isValidMxPhone("8112345678")).toBe(true);
    expect(isValidMxPhone("81 1234 5678")).toBe(true);
    expect(isValidMxPhone("+52 81 1234 5678")).toBe(true);
  });
  it("rechaza números cortos, largos o que empiezan con 0", () => {
    expect(isValidMxPhone("811234567")).toBe(false);
    expect(isValidMxPhone("81123456789")).toBe(false);
    expect(isValidMxPhone("0112345678")).toBe(false);
    expect(isValidMxPhone("")).toBe(false);
  });
  it("rechaza otros códigos de país", () => {
    expect(isValidMxPhone("+1 212 555 0100")).toBe(false);
  });
});

describe("toE164Mx", () => {
  it("normaliza a +52 más 10 dígitos", () => {
    expect(toE164Mx("81 1234 5678")).toBe("+528112345678");
    expect(toE164Mx("+528112345678")).toBe("+528112345678");
  });
  it("devuelve null si es inválido", () => {
    expect(toE164Mx("123")).toBeNull();
  });
});

describe("formatMxPhone", () => {
  it("agrupa 2-4-4 para CDMX, Guadalajara y Monterrey", () => {
    expect(formatMxPhone("5512345678")).toBe("55 1234 5678");
    expect(formatMxPhone("3312345678")).toBe("33 1234 5678");
    expect(formatMxPhone("8112345678")).toBe("81 1234 5678");
  });
  it("agrupa 3-3-4 para el resto", () => {
    expect(formatMxPhone("6641234567")).toBe("664 123 4567");
  });
  it("acepta entrada con +52", () => {
    expect(formatMxPhone("+528112345678")).toBe("81 1234 5678");
  });
  it("devuelve la entrada tal cual si no tiene 10 dígitos", () => {
    expect(formatMxPhone("123")).toBe("123");
  });
});
