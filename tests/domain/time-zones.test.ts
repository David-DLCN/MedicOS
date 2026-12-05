import { readFileSync, existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MX_CITY_OPTIONS } from "@/lib/catalogs/mx-locations";
import {
  CLINIC_TIME_ZONES,
  DEFAULT_TIME_ZONE,
  intlTimeZone,
  isClinicTimeZone,
  timeZoneForCity,
  timeZoneLabel,
} from "@/lib/domain/time-zones";
import { offsetMinutes } from "@/lib/domain/dates";

describe("timeZoneForCity", () => {
  it("deduce la zona de Tijuana desde 'Tijuana, B.C.'", () => {
    expect(timeZoneForCity("Tijuana, B.C.")).toBe("America/Tijuana");
  });

  it("distingue Matamoros de Coahuila (zona de Monterrey) de Matamoros de Tamaulipas (frontera)", () => {
    expect(timeZoneForCity("Matamoros, COAH")).toBe("America/Monterrey");
    expect(timeZoneForCity("Matamoros, TAMPS")).toBe("America/Matamoros");
  });

  it("distingue Ciudad Juárez de Chihuahua capital", () => {
    expect(timeZoneForCity("Ciudad Juárez, CHIH")).toBe("America/Ciudad_Juarez");
    expect(timeZoneForCity("Chihuahua, CHIH")).toBe("America/Chihuahua");
  });

  it("'Juárez, N.L.' no se confunde con Ciudad Juárez", () => {
    expect(timeZoneForCity("Juárez, N.L.")).toBe("America/Monterrey");
  });

  it("Sonora no cambia de hora y Sinaloa sigue a Mazatlán", () => {
    expect(timeZoneForCity("Hermosillo, SON")).toBe("America/Hermosillo");
    expect(timeZoneForCity("Culiacán, SIN")).toBe("America/Mazatlan");
  });

  it("Bahía de Banderas (Nayarit) usa su propia zona; Tepic usa Mazatlán", () => {
    expect(timeZoneForCity("Bahía de Banderas, NAY")).toBe("America/Bahia_Banderas");
    expect(timeZoneForCity("Tepic, NAY")).toBe("America/Mazatlan");
  });

  it("Cancún usa su zona de UTC-5 y Mérida la suya", () => {
    expect(timeZoneForCity("Cancún, Q. ROO")).toBe("America/Cancun");
    expect(timeZoneForCity("Mérida, YUC")).toBe("America/Merida");
  });

  it("tolera espacios sobrantes", () => {
    expect(timeZoneForCity("  Tijuana,   B.C.  ")).toBe("America/Tijuana");
  });

  it("ciudad desconocida, sin estado o vacía: zona por defecto", () => {
    expect(timeZoneForCity("Atlantis, XX")).toBe(DEFAULT_TIME_ZONE);
    expect(timeZoneForCity("Tijuana")).toBe(DEFAULT_TIME_ZONE);
    expect(timeZoneForCity("")).toBe(DEFAULT_TIME_ZONE);
  });

  it("toda ciudad del catálogo da una zona permitida", () => {
    for (const option of MX_CITY_OPTIONS) {
      expect(isClinicTimeZone(timeZoneForCity(option.value)), option.value).toBe(true);
    }
  });
});

describe("isClinicTimeZone y etiquetas", () => {
  it("acepta las 12 zonas y rechaza otras", () => {
    expect(CLINIC_TIME_ZONES).toHaveLength(12);
    for (const zone of CLINIC_TIME_ZONES) expect(isClinicTimeZone(zone.id)).toBe(true);
    expect(isClinicTimeZone("UTC")).toBe(false);
    expect(isClinicTimeZone("America/New_York")).toBe(false);
    expect(isClinicTimeZone(null)).toBe(false);
    expect(isClinicTimeZone(42)).toBe(false);
  });

  it("timeZoneLabel nombra la ciudad o UTC", () => {
    expect(timeZoneLabel("America/Tijuana")).toBe("hora de Tijuana");
    expect(timeZoneLabel("America/Ciudad_Juarez")).toBe("hora de Ciudad Juárez");
    expect(timeZoneLabel("UTC")).toBe("hora UTC");
  });

  it("intlTimeZone devuelve el nombre tal cual cuando Intl lo conoce", () => {
    expect(intlTimeZone("America/Tijuana")).toBe("America/Tijuana");
    expect(intlTimeZone("UTC")).toBe("UTC");
  });
});

describe("reglas de cada zona frente a la base de datos de zonas del sistema (Intl)", () => {
  const enero = new Date("2026-01-15T18:00:00Z");
  const julio = new Date("2026-07-15T18:00:00Z");
  const casos: [string, number, number][] = [
    ["America/Tijuana", -480, -420],
    ["America/Hermosillo", -420, -420],
    ["America/Mazatlan", -420, -420],
    ["America/Ciudad_Juarez", -420, -360],
    ["America/Ojinaga", -360, -300],
    ["America/Chihuahua", -360, -360],
    ["America/Matamoros", -360, -300],
    ["America/Monterrey", -360, -360],
    ["America/Bahia_Banderas", -360, -360],
    ["America/Mexico_City", -360, -360],
    ["America/Merida", -360, -360],
    ["America/Cancun", -300, -300],
  ];
  it.each(casos)("%s: offset en enero %i y en julio %i", (zona, invierno, verano) => {
    expect(offsetMinutes(enero, zona as never)).toBe(invierno);
    expect(offsetMinutes(julio, zona as never)).toBe(verano);
  });

  it("el catálogo declara exactamente estas 12 zonas", () => {
    expect(CLINIC_TIME_ZONES.map((z) => z.id).sort()).toEqual(casos.map((c) => c[0]).sort());
  });
});

// Comparación con zone1970.tab (sin red, solo si el sistema la tiene).
const TAB = "/usr/share/zoneinfo/zone1970.tab";
describe.skipIf(!existsSync(TAB))("timeZoneForCity frente a zone1970.tab", () => {
  const regiones = new Map<string, string>();
  if (existsSync(TAB)) {
    for (const line of readFileSync(TAB, "utf8").split("\n")) {
      const cols = line.split("\t");
      if (cols[0]?.split(",").includes("MX") && cols[2]) regiones.set(cols[2], cols[3] ?? "");
    }
  }

  it("las 12 zonas del catálogo existen en zone1970.tab como zonas de México", () => {
    for (const zone of CLINIC_TIME_ZONES) {
      // Hermosillo y Mazatlán aparecen en zone1970.tab; Merida, Cancun, etc. también.
      expect(regiones.has(zone.id), zone.id).toBe(true);
    }
  });

  it("estados que zone1970.tab describe de forma inequívoca", () => {
    const esperado: Record<string, string> = {
      "Tijuana, B.C.": "America/Tijuana", // Baja California
      "Mexicali, B.C.": "America/Tijuana",
      "La Paz, B.C.S.": "America/Mazatlan", // Baja California Sur
      "Culiacán, SIN": "America/Mazatlan", // Sinaloa
      "Hermosillo, SON": "America/Hermosillo", // Sonora
      "Cancún, Q. ROO": "America/Cancun", // Quintana Roo
      "Mérida, YUC": "America/Merida", // Campeche, Yucatán
      "Campeche, CAMP": "America/Merida",
      "Durango, DGO": "America/Monterrey", // Durango
      "Saltillo, COAH": "America/Monterrey", // Coahuila (most areas)
      "Monterrey, N.L.": "America/Monterrey",
      "Ciudad Victoria, TAMPS": "America/Monterrey", // Tamaulipas (most areas)
      "Chihuahua, CHIH": "America/Chihuahua", // Chihuahua (most areas)
      "Ciudad Juárez, CHIH": "America/Ciudad_Juarez", // Chihuahua (US border - west)
      "Reynosa, TAMPS": "America/Matamoros", // US border
      "Matamoros, TAMPS": "America/Matamoros",
      "Nuevo Laredo, TAMPS": "America/Matamoros",
      "Piedras Negras, COAH": "America/Matamoros",
      "Guadalajara, JAL": "America/Mexico_City", // Central Mexico
      "Puebla, PUE": "America/Mexico_City",
    };
    for (const [ciudad, zona] of Object.entries(esperado)) {
      expect(timeZoneForCity(ciudad), ciudad).toBe(zona);
      expect(regiones.has(zona)).toBe(true);
    }
    expect(regiones.get("America/Ciudad_Juarez")).toMatch(/Chihuahua/);
    expect(regiones.get("America/Matamoros")).toMatch(/US border/);
  });

  // Hallazgo para `dominio`: zone1970.tab no lista Zacatecas en la zona de
  // Monterrey ("Durango; Coahuila, Nuevo León, Tamaulipas"); Zacatecas es
  // "Central Mexico" (America/Mexico_City). Hoy ambas son UTC-6 fijo, así que no
  // cambia ningún horario, pero la regla del plan es seguir zone1970.tab.
  it.fails("Zacatecas pertenece a 'Central Mexico' (America/Mexico_City)", () => {
    expect(regiones.get("America/Monterrey")).not.toMatch(/Zacatecas/);
    expect(timeZoneForCity("Zacatecas, ZAC")).toBe("America/Mexico_City");
  });
});
