import { describe, expect, it } from "vitest";
import {
  clockMinutes,
  fullAddress,
  hasOpeningHours,
  isValidSlug,
  normalizeSchedule,
  slugify,
} from "@/lib/domain/booking";

describe("clockMinutes", () => {
  it("convierte horas válidas a minutos desde medianoche", () => {
    expect(clockMinutes("00:00")).toBe(0);
    expect(clockMinutes("09:30")).toBe(570);
    expect(clockMinutes("23:59")).toBe(1439);
  });
  it("acepta 24:00 como cierre del día", () => {
    expect(clockMinutes("24:00")).toBe(1440);
  });
  it.each(["24:01", "9:00", "09:60", "ab:cd", "", "12:5", "25:00", " 09:00"])(
    "rechaza el valor mal formado %j",
    (value) => {
      expect(clockMinutes(value)).toBeNull();
    },
  );
});

describe("normalizeSchedule", () => {
  it("devuelve vacío con entradas que no son objeto", () => {
    expect(normalizeSchedule(null)).toEqual({});
    expect(normalizeSchedule(undefined)).toEqual({});
    expect(normalizeSchedule("lunes")).toEqual({});
    expect(normalizeSchedule(42)).toEqual({});
  });
  it("conserva rangos válidos", () => {
    expect(normalizeSchedule({ "1": [["09:00", "14:00"]] })).toEqual({ "1": [["09:00", "14:00"]] });
  });
  it("descarta rangos invertidos, vacíos o con horas inválidas", () => {
    const result = normalizeSchedule({
      "1": [["14:00", "09:00"], ["10:00", "10:00"], ["aa:bb", "11:00"], ["09:00", "10:00"]],
    });
    expect(result["1"]).toEqual([["09:00", "10:00"]]);
  });
  it("ordena los rangos por hora de inicio", () => {
    const result = normalizeSchedule({ "2": [["16:00", "19:00"], ["09:00", "14:00"]] });
    expect(result["2"]).toEqual([["09:00", "14:00"], ["16:00", "19:00"]]);
  });
  it("elimina un rango que empieza antes de que termine el anterior", () => {
    const result = normalizeSchedule({ "3": [["09:00", "13:00"], ["12:00", "15:00"]] });
    expect(result["3"]).toEqual([["09:00", "13:00"]]);
  });
  it("conserva rangos contiguos (fin igual al inicio siguiente)", () => {
    const result = normalizeSchedule({ "3": [["09:00", "13:00"], ["13:00", "15:00"]] });
    expect(result["3"]).toEqual([["09:00", "13:00"], ["13:00", "15:00"]]);
  });
  // BUG conocido (solicitud a `dominio`): el filtro compara con el rango anterior de la lista
  // ordenada, no con el último conservado, así que un rango contenido en otro deja pasar uno
  // posterior que sí se traslapa. Cuando se corrija, cambiar `it.fails` por `it`.
  it.fails("no deja pasar rangos que se traslapan con un rango previo descartado o contenido", () => {
    const result = normalizeSchedule({ "3": [["09:00", "18:00"], ["10:00", "11:00"], ["17:00", "19:00"]] });
    expect(result["3"]).toEqual([["09:00", "18:00"]]);
  });
  it("ignora días desconocidos y omite días sin rangos válidos", () => {
    const result = normalizeSchedule({ "7": [["09:00", "10:00"]], x: [["09:00", "10:00"]], "4": [["10:00", "09:00"]] });
    expect(result).toEqual({});
  });
  it("ignora valores que no son arreglos y elementos que no son pares de texto", () => {
    const result = normalizeSchedule({ "1": "09:00-10:00", "2": [[9, 10], "09:00", ["09:00", "10:00"]] });
    expect(result).toEqual({ "2": [["09:00", "10:00"]] });
  });
  it("acepta domingo con clave 0", () => {
    expect(normalizeSchedule({ "0": [["10:00", "12:00"]] })).toEqual({ "0": [["10:00", "12:00"]] });
  });
});

describe("hasOpeningHours", () => {
  it("es falso con horario vacío o días sin rangos", () => {
    expect(hasOpeningHours({})).toBe(false);
    expect(hasOpeningHours({ "1": [] })).toBe(false);
    expect(hasOpeningHours({ "1": undefined })).toBe(false);
  });
  it("es verdadero con al menos un rango", () => {
    expect(hasOpeningHours({ "6": [["09:00", "13:00"]] })).toBe(true);
  });
});

describe("slugify", () => {
  it("quita acentos, puntos y espacios", () => {
    expect(slugify("Dra. Lucía Herrera")).toBe("dra-lucia-herrera");
  });
  it("trata la ñ como n y colapsa símbolos repetidos", () => {
    expect(slugify("  Niño --- & Co!! ")).toBe("nino-co");
  });
  it("limita a 60 caracteres", () => {
    expect(slugify("a".repeat(100))).toHaveLength(60);
  });
  it("devuelve vacío si no hay caracteres utilizables", () => {
    expect(slugify("¡¿?!")).toBe("");
  });
  it("produce siempre slugs válidos cuando hay contenido suficiente", () => {
    expect(isValidSlug(slugify("Dr. José Ángel Pérez"))).toBe(true);
  });
});

describe("isValidSlug", () => {
  it.each(["abc", "dra-lucia", "a1-b2-c3"])("acepta %s", (slug) => {
    expect(isValidSlug(slug)).toBe(true);
  });
  it.each(["ab", "-abc", "abc-", "a--b", "ABC", "a b c", "ñandú", "a".repeat(61), ""])(
    "rechaza %j",
    (slug) => {
      expect(isValidSlug(slug)).toBe(false);
    },
  );
  it("acepta exactamente 60 caracteres", () => {
    expect(isValidSlug("a".repeat(60))).toBe(true);
  });
});

describe("fullAddress", () => {
  it("devuelve solo la ciudad si no hay dirección", () => {
    expect(fullAddress("", "Monterrey, N.L.")).toBe("Monterrey, N.L.");
  });
  it("agrega la ciudad cuando la dirección no la incluye", () => {
    expect(fullAddress("Calle 1 #20", "Monterrey, N.L.")).toBe("Calle 1 #20, Monterrey, N.L.");
  });
  it("no repite la ciudad si ya aparece, sin importar mayúsculas", () => {
    expect(fullAddress("Calle 1, MONTERREY, N.L.", "Monterrey, N.L.")).toBe("Calle 1, MONTERREY, N.L.");
  });
});
