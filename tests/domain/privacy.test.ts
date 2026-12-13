import { describe, expect, it } from "vitest";
import {
  LEGACY_NOTICE_VERSION,
  PRIVACY_CONSENT_RETENTION_YEARS,
  PRIVACY_NOTICE_VERSION,
  currentConsent,
  noticeVersionLabel,
  sortConsents,
  type PrivacyConsent,
} from "@/lib/domain/privacy";

function consent(id: string, occurredAt: string, event: PrivacyConsent["event"]): PrivacyConsent {
  return {
    id,
    patientId: "p1",
    appointmentId: null,
    event,
    occurredAt,
    noticeVersion: "legacy",
    channel: "online_booking",
    verification: "unverified",
  };
}

describe("sortConsents", () => {
  it("orders newest first and breaks ties by id desc without mutating", () => {
    const input = [
      consent("a", "2026-01-01T00:00:00Z", "granted"),
      consent("c", "2026-02-01T00:00:00Z", "granted"),
      consent("b", "2026-02-01T00:00:00Z", "revoked"),
    ];
    expect(sortConsents(input).map((e) => e.id)).toEqual(["c", "b", "a"]);
    expect(input.map((e) => e.id)).toEqual(["a", "c", "b"]);
  });
});

describe("currentConsent", () => {
  it("is null when empty or the latest is revoked", () => {
    expect(currentConsent([])).toBeNull();
    expect(currentConsent([consent("a", "2026-01-01T00:00:00Z", "revoked")])).toBeNull();
    expect(
      currentConsent([
        consent("a", "2026-01-01T00:00:00Z", "granted"),
        consent("b", "2026-02-01T00:00:00Z", "revoked"),
      ]),
    ).toBeNull();
  });
  it("returns the granted event after a revocation", () => {
    const granted = consent("c", "2026-03-01T00:00:00Z", "granted");
    expect(currentConsent([consent("b", "2026-02-01T00:00:00Z", "revoked"), granted])).toBe(granted);
  });
  it("breaks a date tie by id", () => {
    const t = "2026-02-01T00:00:00Z";
    expect(currentConsent([consent("1", t, "revoked"), consent("2", t, "granted")])?.id).toBe("2");
    expect(currentConsent([consent("1", t, "granted"), consent("2", t, "revoked")])).toBeNull();
  });
});

describe("noticeVersionLabel", () => {
  it("labels months, legacy, revisions and unknown formats", () => {
    expect(noticeVersionLabel("2026-12")).toBe("diciembre de 2026");
    expect(noticeVersionLabel("2027-03")).toBe("marzo de 2027");
    expect(noticeVersionLabel("legacy")).toBe("anterior a diciembre de 2026");
    expect(noticeVersionLabel("2026-12-2")).toBe("diciembre de 2026 (revisión 2)");
    expect(noticeVersionLabel("2026-13")).toBe("2026-13");
    expect(noticeVersionLabel("otra cosa")).toBe("otra cosa");
  });
});

describe("constantes del consentimiento", () => {
  it("la versión vigente tiene el formato AAAA-MM[-n] y no es legacy", () => {
    expect(PRIVACY_NOTICE_VERSION).toMatch(/^[0-9]{4}-[0-9]{2}(-[0-9]+)?$/);
    expect(PRIVACY_NOTICE_VERSION).not.toBe(LEGACY_NOTICE_VERSION);
    expect(LEGACY_NOTICE_VERSION).toBe("legacy");
  });
  it("el plazo de conservación es de 5 años (espejo de privacy_consent_retention en SQL)", () => {
    expect(PRIVACY_CONSENT_RETENTION_YEARS).toBe(5);
  });
});

describe("sortConsents: más casos", () => {
  it("con lista vacía devuelve una lista vacía nueva", () => {
    const vacia: PrivacyConsent[] = [];
    const r = sortConsents(vacia);
    expect(r).toEqual([]);
    expect(r).not.toBe(vacia);
  });
  it("ordena por instante real, no por el texto de la fecha (zonas distintas)", () => {
    const a = consent("a", "2026-03-01T10:00:00+05:00", "granted"); // 05:00Z
    const b = consent("b", "2026-03-01T06:00:00Z", "granted");
    expect(sortConsents([a, b]).map((e) => e.id)).toEqual(["b", "a"]);
  });
  it("es estable ante el orden de entrada", () => {
    const t = "2026-02-01T00:00:00Z";
    const evs = [consent("1", t, "granted"), consent("3", t, "granted"), consent("2", t, "revoked")];
    expect(sortConsents(evs).map((e) => e.id)).toEqual(["3", "2", "1"]);
    expect(sortConsents([...evs].reverse()).map((e) => e.id)).toEqual(["3", "2", "1"]);
  });
});

describe("currentConsent: más casos", () => {
  it("con un solo granted devuelve ese evento", () => {
    const g = consent("a", "2026-01-01T00:00:00Z", "granted");
    expect(currentConsent([g])).toBe(g);
  });
  it("no depende del orden de la lista de entrada", () => {
    const viejo = consent("a", "2026-01-01T00:00:00Z", "granted");
    const nuevo = consent("b", "2026-02-01T00:00:00Z", "revoked");
    expect(currentConsent([nuevo, viejo])).toBeNull();
    expect(currentConsent([viejo, nuevo])).toBeNull();
  });
  it("granted, revoked y granted de nuevo: vale el último granted", () => {
    const ultimo = consent("c", "2026-03-01T00:00:00Z", "granted");
    expect(
      currentConsent([ultimo, consent("b", "2026-02-01T00:00:00Z", "revoked"), consent("a", "2026-01-01T00:00:00Z", "granted")]),
    ).toBe(ultimo);
  });
});

describe("noticeVersionLabel: más casos", () => {
  it("cubre los doce meses", () => {
    const meses = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
    meses.forEach((mes, i) => {
      expect(noticeVersionLabel(`2027-${String(i + 1).padStart(2, "0")}`)).toBe(`${mes} de 2027`);
    });
  });
  it("el mes 00 y el texto vacío se devuelven tal cual", () => {
    expect(noticeVersionLabel("2026-00")).toBe("2026-00");
    expect(noticeVersionLabel("")).toBe("");
  });
});
