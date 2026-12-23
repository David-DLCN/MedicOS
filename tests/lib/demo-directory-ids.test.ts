import { describe, expect, it } from "vitest";
import { DEMO_DIRECTORY } from "@/lib/data/mock/directory";
import { isUuid } from "@/lib/domain/ids";

// La reserva valida el id del tipo de consulta como uuid (T-010.6). Los médicos del directorio
// no tienen id propio (se identifican por su slug).
describe("ids del directorio de demostración", () => {
  const typeIds = DEMO_DIRECTORY.flatMap((doctor) => doctor.consultationTypes.map((type) => type.id));

  it("cada tipo de consulta de cada médico tiene un id uuid", () => {
    expect(typeIds.length).toBeGreaterThan(0);
    for (const doctor of DEMO_DIRECTORY) {
      expect(doctor.consultationTypes.length, doctor.slug).toBeGreaterThan(0);
      for (const type of doctor.consultationTypes) {
        expect(isUuid(type.id), `${doctor.slug} · ${type.name}: ${type.id}`).toBe(true);
      }
    }
  });

  it("ningún id de tipo de consulta se repite en todo el directorio", () => {
    expect(new Set(typeIds).size).toBe(typeIds.length);
  });

  it("ningún médico comparte slug con otro", () => {
    const slugs = DEMO_DIRECTORY.map((doctor) => doctor.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
  });
});
