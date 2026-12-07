import { describe, expect, it } from "vitest";
import { encodeDemoBooking } from "@/features/booking/demo-token";
import { generateDataset } from "@/lib/data/mock/generate";
import { DEMO_DIRECTORY } from "@/lib/data/mock/directory";
import { mockSource } from "@/lib/data/mock/source";

const ESTADOS_PERMITIDOS = ["ok", "not_found"];
const cobroPagado = generateDataset().transactions.find((t) => t.status === "paid");

describe("Fuente demo: enlaces públicos sin límite de uso", () => {
  const medico = DEMO_DIRECTORY[0]!;
  const tokenValido = encodeDemoBooking({
    slug: medico.slug,
    typeId: medico.consultationTypes[0]!.id,
    startsAt: "2026-12-10T16:00:00.000Z",
    firstName: "Ana",
  });

  it("getBooking con un token demo válido responde ok", async () => {
    expect((await mockSource.getBooking(tokenValido)).status).toBe("ok");
  });

  it("getBooking con un token inventado responde not_found", async () => {
    expect((await mockSource.getBooking("token-inventado")).status).toBe("not_found");
  });

  it("getBooking nunca responde rate_limited, ni tras muchas llamadas", async () => {
    for (let i = 0; i < 60; i++) {
      const r = await mockSource.getBooking(i % 2 ? tokenValido : `inventado-${i}`);
      expect(ESTADOS_PERMITIDOS).toContain(r.status);
    }
  });

  it("getSelfInvoiceView con un cobro pagado responde ok", async () => {
    expect(cobroPagado).toBeDefined();
    expect((await mockSource.getSelfInvoiceView(cobroPagado!.id)).status).toBe("ok");
  });

  it("getSelfInvoiceView con un token inventado responde not_found", async () => {
    expect((await mockSource.getSelfInvoiceView("token-inventado")).status).toBe("not_found");
  });

  it("getSelfInvoiceView nunca responde rate_limited, ni tras muchas llamadas", async () => {
    for (let i = 0; i < 60; i++) {
      const r = await mockSource.getSelfInvoiceView(i % 2 ? cobroPagado!.id : `inventado-${i}`);
      expect(ESTADOS_PERMITIDOS).toContain(r.status);
    }
  });
});
