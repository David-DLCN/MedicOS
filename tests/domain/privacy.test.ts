import { describe, expect, it } from "vitest";
import cases from "../fixtures/consent-state-cases.json";
import {
  LEGACY_NOTICE_VERSION,
  PRIVACY_CONSENT_RETENTION_YEARS,
  PRIVACY_NOTICE_VERSION,
  CONSENT_TRUST,
  PRIVACY_CONSENT_RESTORE_POLICY,
  consentState,
  consentTrust,
  currentConsent,
  purgeableConsents,
  type RestorePolicy,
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

function clinicGrant(id: string, occurredAt: string): PrivacyConsent {
  return { ...consent(id, occurredAt, "granted"), channel: "in_clinic", noticeVersion: "2026-12" };
}

describe("sortConsents", () => {
  it("orders newest first; at the same time revoked goes before granted (R4), then id desc; no mutation", () => {
    const input = [
      consent("a", "2026-01-01T00:00:00Z", "granted"),
      consent("c", "2026-02-01T00:00:00Z", "granted"),
      consent("b", "2026-02-01T00:00:00Z", "revoked"),
    ];
    expect(sortConsents(input).map((e) => e.id)).toEqual(["b", "c", "a"]);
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
    // a grant restores a revocation only with enough trust (in the clinic, default policy)
    const granted = clinicGrant("c", "2026-03-01T00:00:00Z");
    expect(currentConsent([consent("b", "2026-02-01T00:00:00Z", "revoked"), granted])).toBe(granted);
  });
  it("on a date tie the revocation prevails, whatever the id", () => {
    const t = "2026-02-01T00:00:00Z";
    expect(currentConsent([consent("1", t, "revoked"), consent("2", t, "granted")])).toBeNull();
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
    expect(sortConsents(evs).map((e) => e.id)).toEqual(["2", "3", "1"]);
    expect(sortConsents([...evs].reverse()).map((e) => e.id)).toEqual(["2", "3", "1"]);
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
    const ultimo = clinicGrant("c", "2026-03-01T00:00:00Z");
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

// ---------------------------------------------------------------------------
// ADR 006: trust, state with resistance, purge. Fictional data only.
// ---------------------------------------------------------------------------

const POLICIES: RestorePolicy[] = ["in_clinic", "verified", "any_booking"];

interface FixtureEvent {
  id: string;
  event: string;
  channel: string;
  verification: string;
  notice_version: string;
  occurred_at: string;
}

function fromFixture(e: FixtureEvent): PrivacyConsent {
  return {
    id: e.id,
    patientId: "p1",
    appointmentId: null,
    event: e.event as PrivacyConsent["event"],
    occurredAt: e.occurred_at,
    noticeVersion: e.notice_version,
    channel: e.channel as PrivacyConsent["channel"],
    verification: e.verification as PrivacyConsent["verification"],
  };
}

function ev(
  id: string,
  occurredAt: string,
  kind: "online" | "verified" | "legacy" | "clinic" | "revoke",
): PrivacyConsent {
  const base = { id, patientId: "p1", appointmentId: null, occurredAt };
  switch (kind) {
    case "online":
      return { ...base, event: "granted", channel: "online_booking", verification: "unverified", noticeVersion: "2026-12" };
    case "verified":
      return { ...base, event: "granted", channel: "online_booking", verification: "verified", noticeVersion: "2026-12" };
    case "legacy":
      return { ...base, event: "granted", channel: "online_booking", verification: "unverified", noticeVersion: "legacy" };
    case "clinic":
      return { ...base, event: "granted", channel: "in_clinic", verification: "unverified", noticeVersion: "2026-12" };
    case "revoke":
      return { ...base, event: "revoked", channel: "in_clinic", verification: "unverified", noticeVersion: "2026-12" };
  }
}

describe("constantes de la política", () => {
  it("la política provisional es in_clinic y la confianza va de 0 a 3", () => {
    expect(PRIVACY_CONSENT_RESTORE_POLICY).toBe("in_clinic");
    expect(CONSENT_TRUST).toEqual({ legacy: 0, online: 1, verified: 2, inClinic: 3 });
  });
});

describe("consentTrust (A1)", () => {
  it("da 3, 2, 1 y 0 según el canal, la verificación y la versión", () => {
    expect(consentTrust(ev("a", "2026-01-01T00:00:00Z", "clinic"))).toBe(3);
    expect(consentTrust(ev("a", "2026-01-01T00:00:00Z", "verified"))).toBe(2);
    expect(consentTrust(ev("a", "2026-01-01T00:00:00Z", "online"))).toBe(1);
    expect(consentTrust(ev("a", "2026-01-01T00:00:00Z", "legacy"))).toBe(0);
  });
  it("una revocación en consultorio vale 3", () => {
    expect(consentTrust(ev("a", "2026-01-01T00:00:00Z", "revoke"))).toBe(3);
  });
  it("lanza invalid_consent_trust en las combinaciones que prohíben los check", () => {
    const base = ev("a", "2026-01-01T00:00:00Z", "online");
    expect(() => consentTrust({ ...base, channel: "in_clinic", noticeVersion: "legacy" })).toThrow("invalid_consent_trust");
    expect(() => consentTrust({ ...base, channel: "in_clinic", verification: "verified" })).toThrow("invalid_consent_trust");
    expect(() => consentTrust({ ...base, noticeVersion: "legacy", verification: "verified" })).toThrow("invalid_consent_trust");
  });
  it("lanza ante un canal o una verificación desconocidos", () => {
    const base = ev("a", "2026-01-01T00:00:00Z", "online");
    expect(() => consentTrust({ ...base, channel: "whatsapp" as never })).toThrow("invalid_consent_trust");
    expect(() => consentTrust({ ...base, verification: "maybe" as never })).toThrow("invalid_consent_trust");
  });
});

describe("consentState: juego de casos compartido (A2, A3, A4, A26)", () => {
  for (const c of cases.state_cases) {
    for (const policy of POLICIES) {
      it(`${c.id} [${c.ref}] con ${policy}`, () => {
        const state = consentState(c.events.map(fromFixture), policy);
        const want = c.expected[policy];
        expect(state.status).toBe(want.status);
        expect(state.deciding?.id ?? null).toBe(want.deciding);
      });
    }
  }
  it("el resultado no depende del orden de entrada", () => {
    for (const c of cases.state_cases) {
      const events = c.events.map(fromFixture);
      for (const policy of POLICIES) {
        expect(consentState([...events].reverse(), policy).deciding?.id).toBe(consentState(events, policy).deciding?.id);
      }
    }
  });
});

describe("consentState: tabla del ADR 006 §3 (política provisional)", () => {
  const t = (n: number) => `2026-0${n}-01T10:00:00Z`;
  it("en línea y en línea: consiente con el segundo", () => {
    const s = consentState([ev("1", t(1), "online"), ev("2", t(2), "online")], "in_clinic");
    expect([s.status, s.deciding?.id]).toEqual(["granted", "2"]);
  });
  it("consultorio y en línea: decide el de consultorio", () => {
    const s = consentState([ev("1", t(1), "clinic"), ev("2", t(2), "online")], "in_clinic");
    expect([s.status, s.deciding?.id]).toEqual(["granted", "1"]);
  });
  it("revocación y en línea: revocó, la reserva queda sin efecto y se lista", () => {
    const s = consentState([ev("1", t(1), "revoke"), ev("2", t(2), "online")], "in_clinic");
    expect([s.status, s.deciding?.id, s.ignoredAfterRevocation]).toEqual(["revoked", "1", ["2"]]);
  });
  it("revocación y consultorio: consiente; lo en línea intermedio sigue listado como sin efecto", () => {
    const s = consentState([ev("1", t(1), "revoke"), ev("2", t(2), "online"), ev("3", t(3), "clinic")], "in_clinic");
    expect([s.status, s.deciding?.id, s.ignoredAfterRevocation]).toEqual(["granted", "3", ["2"]]);
  });
  it("sin eventos: none y sin evento que decide", () => {
    expect(consentState([], "in_clinic")).toEqual({ status: "none", deciding: null, ignoredAfterRevocation: [] });
  });
  it("con any_booking nada queda sin efecto tras la revocación", () => {
    expect(consentState([ev("1", t(1), "revoke"), ev("2", t(2), "online")], "any_booking").ignoredAfterRevocation).toEqual([]);
  });
});

describe("consentState: política desconocida (R1)", () => {
  it("lanza invalid_consent_policy, también sin eventos", () => {
    expect(() => consentState([], "nunca" as never)).toThrow("invalid_consent_policy");
    expect(() => consentState([ev("1", "2026-01-01T00:00:00Z", "online")], "nunca" as never)).toThrow("invalid_consent_policy");
    expect(() => purgeableConsents([], "2026-01-01T00:00:00Z", "nunca" as never)).toThrow("invalid_consent_policy");
    expect(() => currentConsent([], "nunca" as never)).toThrow("invalid_consent_policy");
  });
});

describe("misma precisión que SQL (A26, R4)", () => {
  it("trunca los microsegundos a milisegundos sin redondear", () => {
    const g = ev("1", "2026-12-01T10:00:00.000999Z", "clinic");
    const r = ev("2", "2026-12-01T10:00:00.000100Z", "revoke");
    // same millisecond: grant first, revocation prevails whatever the microseconds
    expect(consentState([g, r], "in_clinic").status).toBe("revoked");
    expect(sortConsents([g, r]).map((e) => e.id)).toEqual(["2", "1"]);
    expect(sortConsents([r, g]).map((e) => e.id)).toEqual(["2", "1"]);
  });
  it("acepta fracciones de 1 a 9 dígitos y desfases", () => {
    const a = ev("1", "2026-12-01T10:00:00.5Z", "online");
    const b = ev("2", "2026-12-01T10:00:00.500999+00:00", "online");
    const c = ev("3", "2026-12-01T05:00:00.501-05:00", "online");
    expect(sortConsents([a, b, c]).map((e) => e.id)).toEqual(["3", "2", "1"]);
  });
  it("lanza ante una fecha inválida", () => {
    expect(() => sortConsents([ev("1", "no es fecha", "online"), ev("2", "2026-01-01T00:00:00Z", "online")])).toThrow(
      "invalid_consent_time",
    );
  });
});

describe("currentConsent con política", () => {
  it("sin política usa la provisional: revocación y en línea posterior dan null", () => {
    const events = [ev("1", "2026-01-01T00:00:00Z", "revoke"), ev("2", "2026-02-01T00:00:00Z", "online")];
    expect(currentConsent(events)).toBeNull();
    expect(currentConsent(events, "any_booking")?.id).toBe("2");
  });
  it("con consultorio y en línea posterior devuelve el de consultorio", () => {
    const events = [ev("1", "2026-01-01T00:00:00Z", "clinic"), ev("2", "2026-02-01T00:00:00Z", "online")];
    expect(currentConsent(events)?.id).toBe("1");
  });
});

describe("purgeableConsents: juego de casos compartido (A18, A20)", () => {
  for (const c of cases.purge_cases) {
    for (const policy of POLICIES) {
      it(`${c.id} [${c.ref}] con ${policy}`, () => {
        const got = purgeableConsents(c.events.map(fromFixture), c.cutoff, policy);
        expect([...got].sort()).toEqual([...c.expected_purgeable[policy]].sort());
      });
    }
  }
});

describe("invariante de la purga (A19, propiedades)", () => {
  // Deterministic generator (mulberry32): no extra dependency, reproducible failures.
  function rng(seed: number): () => number {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const KINDS = ["online", "verified", "legacy", "clinic", "revoke"] as const;

  it("quitar los purgables no cambia el estado, con las tres políticas (3000 historiales)", () => {
    const rand = rng(20261218);
    const day = 86_400_000;
    const start = Date.parse("2020-01-01T00:00:00Z");
    for (let i = 0; i < 3000; i++) {
      const n = Math.floor(rand() * 9);
      const events: PrivacyConsent[] = [];
      for (let j = 0; j < n; j++) {
        // few distinct days so ties (same ms) are frequent
        const at = new Date(start + Math.floor(rand() * 6) * 400 * day).toISOString();
        const kind = KINDS[Math.floor(rand() * KINDS.length)];
        events.push(ev(`id-${String(j).padStart(2, "0")}`, at, kind));
      }
      const cutoff = new Date(start + Math.floor(rand() * 7) * 400 * day).toISOString();
      for (const policy of POLICIES) {
        const before = consentState(events, policy);
        const purged = new Set(purgeableConsents(events, cutoff, policy));
        const after = consentState(
          events.filter((e) => !purged.has(e.id)),
          policy,
        );
        expect(after.status, `seed case ${i} ${policy}`).toBe(before.status);
        expect(after.deciding?.id ?? null, `seed case ${i} ${policy}`).toBe(before.deciding?.id ?? null);
      }
    }
  });
});

describe("currentConsent: base del aviso 'Ficha creada' (?nueva=1)", () => {
  const legacy = consent("l", "2026-01-01T00:00:00Z", "granted");
  const enLinea: PrivacyConsent = { ...consent("o", "2026-01-01T00:00:00Z", "granted"), noticeVersion: PRIVACY_NOTICE_VERSION };
  const verificado: PrivacyConsent = { ...enLinea, id: "v", verification: "verified" };

  it("un consentimiento vigente de cualquier confianza (heredado, en línea, verificado) no es nulo", () => {
    expect(currentConsent([legacy])).toBe(legacy);
    expect(currentConsent([enLinea])).toBe(enLinea);
    expect(currentConsent([verificado])).toBe(verificado);
  });
  it("tras una revocación, las reservas en línea posteriores no lo restauran (sigue nulo)", () => {
    const revocacion = consent("r", "2026-02-01T00:00:00Z", "revoked");
    const reserva: PrivacyConsent = { ...enLinea, id: "p", occurredAt: "2026-03-01T00:00:00Z" };
    const reservaVerificada: PrivacyConsent = { ...verificado, id: "q", occurredAt: "2026-04-01T00:00:00Z" };
    expect(currentConsent([legacy, revocacion, reserva, reservaVerificada])).toBeNull();
  });
  it("coincide con el estado de la tarjeta: nulo si y solo si el estado no es granted", () => {
    const casos: PrivacyConsent[][] = [
      [],
      [legacy],
      [legacy, consent("r", "2026-02-01T00:00:00Z", "revoked")],
      [consent("r", "2026-02-01T00:00:00Z", "revoked"), clinicGrant("c", "2026-03-01T00:00:00Z")],
    ];
    for (const eventos of casos) {
      const estado = consentState(eventos, PRIVACY_CONSENT_RESTORE_POLICY);
      expect(currentConsent(eventos) === null).toBe(estado.status !== "granted");
    }
  });
});
