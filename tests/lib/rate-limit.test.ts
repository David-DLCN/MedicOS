import { describe, expect, it } from "vitest";
import { rateLimitSeconds } from "@/lib/data/supabase/rate-limit";

describe("rateLimitSeconds", () => {
  it("devuelve los segundos del detalle cuando el error es rate_limited", () => {
    expect(rateLimitSeconds({ message: "rate_limited", details: "42" })).toBe(42);
  });
  it("acepta el mensaje con espacios alrededor y el detalle con espacios", () => {
    expect(rateLimitSeconds({ message: " rate_limited ", details: " 7 " })).toBe(7);
  });
  it("acota por arriba a 600 segundos", () => {
    expect(rateLimitSeconds({ message: "rate_limited", details: "99999" })).toBe(600);
    expect(rateLimitSeconds({ message: "rate_limited", details: "600" })).toBe(600);
  });
  it("acota por abajo a 1 segundo con cero o negativos", () => {
    expect(rateLimitSeconds({ message: "rate_limited", details: "0" })).toBe(1);
    expect(rateLimitSeconds({ message: "rate_limited", details: "-30" })).toBe(1);
  });
  it("con detalle no numérico, vacío o ausente espera el mínimo (1 segundo)", () => {
    expect(rateLimitSeconds({ message: "rate_limited", details: "pronto" })).toBe(1);
    expect(rateLimitSeconds({ message: "rate_limited", details: "" })).toBe(1);
    expect(rateLimitSeconds({ message: "rate_limited", details: null })).toBe(1);
    expect(rateLimitSeconds({ message: "rate_limited" })).toBe(1);
  });
  it("redondea hacia abajo un detalle con decimales", () => {
    expect(rateLimitSeconds({ message: "rate_limited", details: "12.9" })).toBe(12);
  });
  it("devuelve null con cualquier otro error", () => {
    expect(rateLimitSeconds({ message: "not_found", details: "10" })).toBeNull();
    expect(rateLimitSeconds({ message: "rate_limited_extra", details: "10" })).toBeNull();
    expect(rateLimitSeconds({ message: "", details: "10" })).toBeNull();
  });
  it("devuelve null si no hay error", () => {
    expect(rateLimitSeconds(null)).toBeNull();
  });
});
