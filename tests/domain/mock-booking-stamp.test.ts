import { describe, expect, it } from "vitest";
import { DEMO_DIRECTORY } from "@/lib/data/mock/directory";
import { mockSource } from "@/lib/data/mock/source";

describe("Fuente demo: marca del formulario de reserva", () => {
  it("un médico publicado recibe la marca fija 'demo' (en demo no se comprueba)", async () => {
    const publicado = DEMO_DIRECTORY.find((d) => d.published)!;
    expect(await mockSource.getBookingFormStamp(publicado.slug)).toBe("demo");
  });

  it("un médico inexistente no recibe marca", async () => {
    expect(await mockSource.getBookingFormStamp("no-existe-nadie")).toBeNull();
  });
});
