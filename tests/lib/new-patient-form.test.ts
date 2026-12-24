import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { MAX_DUPLICATE_CANDIDATES } from "@/lib/domain/patient-input";

// El estado que devolvería la acción: se fija aquí para pintar el aviso sin navegador (los datos
// demo no llegan al tope de coincidencias, así que e2e no puede mostrar esa variante).
const estado = vi.hoisted(() => ({ value: {} as unknown }));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useActionState: () => [estado.value, () => {}, false],
}));
vi.mock("@/features/patients/actions", () => ({ createPatientAction: vi.fn() }));

import { NewPatientForm } from "@/features/patients/new-patient-form";

function aviso(coincidencias: number): string {
  estado.value = {
    duplicates: Array.from({ length: coincidencias }, (_, i) => ({
      id: `ficha-${i}`,
      firstName: "Ficha",
      lastName: "Ficticia",
      createdAt: "2026-01-15T18:00:00Z",
    })),
  };
  return renderToStaticMarkup(createElement(NewPatientForm, { timeZone: "America/Monterrey", today: "2026-12-24" }));
}

describe("aviso de posible ficha repetida", () => {
  it("con una coincidencia dice cuántas hay, en singular", () => {
    expect(aviso(1)).toContain("Ya hay 1 ficha con este celular y fecha de nacimiento.");
  });

  it("por debajo del tope dice la cifra exacta", () => {
    const html = aviso(MAX_DUPLICATE_CANDIDATES - 1);
    expect(html).toContain(`Ya hay ${MAX_DUPLICATE_CANDIDATES - 1} fichas con este celular y fecha de nacimiento.`);
    expect(html).not.toContain("al menos");
  });

  it("en el tope dice que hay al menos 20 y que se muestran las más recientes", () => {
    const html = aviso(MAX_DUPLICATE_CANDIDATES);
    expect(html).toContain("Hay al menos 20 fichas con este celular y fecha de nacimiento. Se muestran las más recientes.");
    expect(html).not.toContain("Ya hay 20");
  });
});
