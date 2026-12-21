import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import cases from "../fixtures/consent-state-cases.json";
import {
  PRIVACY_CONSENT_RESTORE_POLICY,
  PRIVACY_NOTICE_VERSION,
  consentState,
  consentTrust,
  sortConsents,
  type PrivacyConsent,
  type RestorePolicy,
} from "../../src/lib/domain/privacy";
import { A, B, as, asA, asC, asOwner, bookingArgs, closePool, dbAvailable, errorOf, futureWednesday, widenBookingHorizon, type Session } from "./helpers";

afterAll(closePool);

// Fase A de T-031 (ADR 006): confianza, estado vigente, revocación desde el panel, purga, permisos y catálogo
// (casos A1 a A27 de entregas/T-031-arquitecto.md). Solo datos ficticios.

const A_PATIENT = "a0000000-0000-4000-8000-000000000004";
const B_PATIENT = "b0000000-0000-4000-8000-000000000004";
const B_PATIENT_2 = "b0000000-0000-4000-8000-000000000104";
const B_TYPE = "b0000000-0000-4000-8000-000000000003";
const FANTASMA = "d0000000-0000-4000-8000-000000000999";
const WINTER = futureWednesday(0);
const SLOT = `${WINTER}T17:00:00Z`;
const SLOT_2 = `${WINTER}T18:00:00Z`;
const EXISTENTE = { first: "Paciente", last: "Uno Beta", dob: "1975-03-21", phone: "+526641111111" };
const POLITICAS: RestorePolicy[] = ["in_clinic", "verified", "any_booking"];

type Rol = "anon" | "authenticated";
type EventoJson = { id: string; event: string; channel: string; verification: string; notice_version: string; occurred_at: string };
type CasoEstado = { id: string; ref: string; events: EventoJson[]; expected: Record<RestorePolicy, { status: string; deciding: string | null }> };
type CasoPurga = { id: string; ref: string; cutoff: string; events: EventoJson[]; expected_purgeable: Record<RestorePolicy, string[]> };
const casosEstado = cases.state_cases as CasoEstado[];
const casosPurga = cases.purge_cases as CasoPurga[];

// ---------------------------------------------------------------------------
// Ayudas
// ---------------------------------------------------------------------------

const lit = (valor: string | null) => (valor === null ? "null::text" : `'${valor}'`);
/** Cambia la política de restablecer (como dueño, dentro de la transacción de prueba). */
const fijarRestauracion = (s: Session, valor: string | null) =>
  s.query(`create or replace function public.privacy_consent_restore_policy() returns text language sql stable set search_path = '' as $$ select ${lit(valor)} $$`);
const fijarBorra = (s: Session, valor: boolean | null) =>
  s.query(`create or replace function public.privacy_consent_revocation_erases() returns boolean language sql stable set search_path = '' as $$ select ${valor === null ? "null::boolean" : String(valor)} $$`);
/** Política de reserva (per_booking | reuse_previous | otra). */
const fijarReserva = (s: Session, valor: string) =>
  s.query(`create or replace function public.privacy_consent_policy() returns text language sql stable set search_path = '' as $$ select '${valor}' $$`);

type Fila = { id?: string; doctor?: string; patient?: string; event?: string; channel?: string; verification?: string; version?: string; at?: string; recordedBy?: string | null; appointment?: string | null };

/** Inserta un evento como dueño. Sin hora: hace un día (queda antes de lo que haga la prueba). */
async function sembrar(s: Session, v: Fila) {
  const channel = v.channel ?? "online_booking";
  const version = v.version ?? PRIVACY_NOTICE_VERSION;
  const appointment = v.appointment !== undefined ? v.appointment : channel === "in_clinic" || version === "legacy" ? null : randomUUID();
  const recordedBy = v.recordedBy !== undefined ? v.recordedBy : channel === "in_clinic" ? B.user : null;
  await s.query(
    `insert into public.privacy_consents (id, doctor_id, patient_id, appointment_id, event, occurred_at, notice_version, channel, verification, recorded_by)
     values (coalesce($1::uuid, gen_random_uuid()), $2, $3, $4, $5, coalesce($6::timestamptz, now() - interval '1 day'), $7, $8, $9, $10)`,
    [v.id ?? null, v.doctor ?? B.doctor, v.patient ?? B_PATIENT, appointment, v.event ?? "granted", v.at ?? null, version, channel, v.verification ?? "unverified", recordedBy],
  );
}
const revocacionPrevia = (s: Session) => sembrar(s, { event: "revoked", channel: "in_clinic" });

async function sembrarCaso(s: Session, patient: string, events: EventoJson[], at?: (e: EventoJson) => string) {
  for (const e of events) {
    await sembrar(s, { id: e.id, patient, event: e.event, channel: e.channel, verification: e.verification, version: e.notice_version, at: at ? at(e) : e.occurred_at });
  }
}

/** Ejecuta como dueño y vuelve al rol anterior. */
async function comoDueno<T>(s: Session, rol: Rol | null, fn: () => Promise<T>): Promise<T> {
  await s.query("reset role");
  try {
    return await fn();
  } finally {
    if (rol) await s.query(`set local role ${rol}`);
  }
}

type Huella = { consentimientos: string; bitacora: string; citas: string; pacientes: string };
const huella = (s: Session, rol: Rol | null) =>
  comoDueno(s, rol, async () =>
    (
      await s.rows<Huella>(
        `select (select count(*) from public.privacy_consents)::text as consentimientos,
                (select count(*) from public.access_log)::text as bitacora,
                (select count(*) from public.appointments)::text as citas,
                (select count(*) from public.patients)::text as pacientes`,
      )
    )[0],
  );

type Evento = { id: string; event: string; channel: string; verification: string; notice_version: string; recorded_by: string | null; appointment_id: string | null };
const eventosDe = (s: Session, rol: Rol | null, paciente: string) =>
  comoDueno(s, rol, () =>
    s.rows<Evento>(
      `select id::text, event, channel, verification, notice_version, recorded_by::text, appointment_id::text
       from public.privacy_consents where patient_id = $1 order by date_trunc('milliseconds', occurred_at), (event = 'revoked'), id`,
      [paciente],
    ),
  );

/** Estado vigente según SQL: estado y id del evento que decide. */
const estadoSql = (s: Session, rol: Rol | null, doctor: string, paciente: string) =>
  comoDueno(s, rol, async () => {
    const [r] = await s.rows<{ deciding: string | null; event: string | null }>(
      "select x.id::text as deciding, c.event from (select public.privacy_consent_current($1, $2) as id) x left join public.privacy_consents c on c.id = x.id",
      [doctor, paciente],
    );
    return { status: r.event ?? "none", deciding: r.deciding };
  });

const comoDominio = (s: Session, rol: Rol | null, paciente: string): Promise<PrivacyConsent[]> =>
  comoDueno(s, rol, async () =>
    (
      await s.rows<{ id: string; app: string | null; event: string; at: string; v: string; ch: string; ver: string }>(
        `select id::text, appointment_id::text as app, event,
                to_char(occurred_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as at,
                notice_version as v, channel as ch, verification as ver
         from public.privacy_consents where patient_id = $1`,
        [paciente],
      )
    ).map((r) => ({
      id: r.id,
      patientId: paciente,
      appointmentId: r.app,
      event: r.event as PrivacyConsent["event"],
      occurredAt: r.at,
      noticeVersion: r.v,
      channel: r.ch as PrivacyConsent["channel"],
      verification: r.ver as PrivacyConsent["verification"],
    })),
  );

type Intento = Awaited<ReturnType<Session["try"]>>;
const revocar = (s: Session, paciente: string, version: string | null = PRIVACY_NOTICE_VERSION) =>
  s.try("select public.privacy_consent_revoke($1::uuid, $2::text) as id", [paciente, version]);
const idDe = (r: Intento) => (r.ok ? (r.res.rows[0] as { id: string }).id : null);
const codigo = (r: Intento) => (r.ok ? "ok" : r.message);

const visitante = <T>(fn: (s: Session) => Promise<T>, extraPrepare: (s: Session) => Promise<void> = async () => undefined) =>
  as({ role: "anon" }, fn, async (s) => {
    await widenBookingHorizon(s);
    await extraPrepare(s);
  });
const reservar = (s: Session, extra: Partial<Record<string, unknown>> = {}, startsAt = SLOT) => {
  const { sql, params } = bookingArgs(B.slug, B_TYPE, startsAt, extra);
  return s.try(sql, params);
};

// ---------------------------------------------------------------------------
// A1 · confianza
// ---------------------------------------------------------------------------

describe.skipIf(!dbAvailable())("A1 · privacy_consent_trust", () => {
  const trust = (s: Session, canal: string | null, verificacion: string | null, version: string | null) =>
    s.try("select public.privacy_consent_trust($1, $2, $3)::int as t", [canal, verificacion, version]);

  it("da 3, 2, 1 y 0 según canal, verificación y versión, igual que consentTrust del dominio", () =>
    asOwner(async (s) => {
      const permitidas: [string, string, string, number][] = [
        ["in_clinic", "unverified", PRIVACY_NOTICE_VERSION, 3],
        ["online_booking", "verified", PRIVACY_NOTICE_VERSION, 2],
        ["online_booking", "unverified", PRIVACY_NOTICE_VERSION, 1],
        ["online_booking", "unverified", "legacy", 0],
      ];
      for (const [canal, verificacion, version, esperado] of permitidas) {
        const r = await trust(s, canal, verificacion, version);
        expect(r.ok && (r.res.rows[0] as { t: number }).t, `${canal}/${verificacion}/${version}`).toBe(esperado);
        expect(
          consentTrust({
            id: "x", patientId: "p", appointmentId: null, event: "granted", occurredAt: "2026-01-01T00:00:00Z",
            noticeVersion: version, channel: canal as PrivacyConsent["channel"], verification: verificacion as PrivacyConsent["verification"],
          }),
        ).toBe(esperado);
      }
    }));

  it("las combinaciones que prohíben los check (y los valores desconocidos o nulos) fallan con invalid_consent_trust", () =>
    asOwner(async (s) => {
      const prohibidas: [string | null, string | null, string | null][] = [
        ["in_clinic", "unverified", "legacy"],
        ["in_clinic", "verified", PRIVACY_NOTICE_VERSION],
        ["in_clinic", "verified", "legacy"],
        ["online_booking", "verified", "legacy"],
        ["fax", "unverified", PRIVACY_NOTICE_VERSION],
        ["online_booking", "dudoso", PRIVACY_NOTICE_VERSION],
        [null, "unverified", PRIVACY_NOTICE_VERSION],
        ["online_booking", null, PRIVACY_NOTICE_VERSION],
        ["online_booking", "unverified", null],
      ];
      for (const [canal, verificacion, version] of prohibidas) {
        const r = await trust(s, canal, verificacion, version);
        expect(!r.ok && r.message, `${canal}/${verificacion}/${version}`).toBe("invalid_consent_trust");
      }
    }));
});

// ---------------------------------------------------------------------------
// A2, A3, A4, A26 · estado vigente con el juego compartido
// ---------------------------------------------------------------------------

describe.skipIf(!dbAvailable())("A2 A3 A4 A26 · estado vigente (juego compartido con el dominio)", () => {
  const combinaciones = casosEstado.flatMap((c) => POLITICAS.map((p) => [c.id, c.ref, p, c] as const));

  it.each(combinaciones)("%s [%s] con %s: SQL da el estado esperado y el dominio coincide", (_id, _ref, politica, caso) =>
    asOwner(async (s) => {
      await fijarRestauracion(s, politica);
      await sembrarCaso(s, B_PATIENT, caso.events);
      const esperado = caso.expected[politica];
      expect(await estadoSql(s, null, B.doctor, B_PATIENT)).toEqual(esperado);
      const dominio = consentState(await comoDominio(s, null, B_PATIENT), politica);
      expect({ status: dominio.status, deciding: dominio.deciding?.id ?? null }).toEqual(esperado);
    }));

  it.each(casosEstado.map((c) => [c.id, c.ref, c] as const))("%s [%s]: el orden de SQL es el de sortConsents invertido", (_id, _ref, caso) =>
    asOwner(async (s) => {
      await sembrarCaso(s, B_PATIENT, caso.events);
      const enSql = (await eventosDe(s, null, B_PATIENT)).map((e) => e.id);
      const enDominio = sortConsents(await comoDominio(s, null, B_PATIENT)).map((e) => e.id).reverse();
      expect(enSql).toEqual(enDominio);
    }));

  it("el estado de un paciente no mezcla eventos de otro paciente ni de otro consultorio", () =>
    asOwner(async (s) => {
      await sembrar(s, { patient: B_PATIENT, event: "revoked", channel: "in_clinic" });
      await sembrar(s, { doctor: A.doctor, patient: A_PATIENT, event: "granted" });
      expect((await estadoSql(s, null, B.doctor, B_PATIENT_2)).status).toBe("none");
      expect((await estadoSql(s, null, B.doctor, A_PATIENT)).status).toBe("none");
      expect((await estadoSql(s, null, A.doctor, A_PATIENT)).status).toBe("granted");
    }));
});

// ---------------------------------------------------------------------------
// A5, A6, A13 · políticas
// ---------------------------------------------------------------------------

describe.skipIf(!dbAvailable())("A6 · espejo de la política en el dominio", () => {
  it("PRIVACY_CONSENT_RESTORE_POLICY es igual a privacy_consent_restore_policy() y la revocación no borra", () =>
    asOwner(async (s) => {
      const [{ p, e }] = await s.rows<{ p: string; e: boolean }>("select public.privacy_consent_restore_policy() as p, public.privacy_consent_revocation_erases() as e");
      expect(p).toBe(PRIVACY_CONSENT_RESTORE_POLICY);
      expect(e).toBe(false);
    }));
});

describe.skipIf(!dbAvailable())("A5 · política de restablecer inválida (R1)", () => {
  const invalidas: [string, string | null][] = [["valor desconocido", "otra"], ["nulo", null], ["vacío", ""]];

  it.each(invalidas)("privacy_consent_current falla con invalid_consent_policy (%s), también sin eventos", (_n, valor) =>
    asOwner(async (s) => {
      await fijarRestauracion(s, valor);
      expect(await errorOf(s, "select public.privacy_consent_current($1, $2)", [B.doctor, B_PATIENT])).toBe("invalid_consent_policy");
    }));

  it.each(invalidas)("la revocación falla con invalid_consent_policy (%s) y no escribe nada", (_n, valor) =>
    asA(
      async (s) => {
        const antes = await huella(s, "authenticated");
        expect(codigo(await revocar(s, A_PATIENT))).toBe("invalid_consent_policy");
        expect(await huella(s, "authenticated")).toEqual(antes);
      },
      async (s) => {
        await fijarRestauracion(s, valor);
      },
    ));

  it.each(invalidas)("la purga falla entera con invalid_consent_policy (%s): no borra ni lo vencido de un paciente borrado", (_n, valor) =>
    asOwner(async (s) => {
      await sembrar(s, { patient: FANTASMA, at: new Date(Date.now() - 8 * 365.25 * 86_400_000).toISOString() });
      await sembrar(s, { patient: FANTASMA, at: new Date(Date.now() - 7 * 365.25 * 86_400_000).toISOString() });
      await fijarRestauracion(s, valor);
      const antes = await huella(s, null);
      expect(await errorOf(s, "select public.purge_privacy_consents()")).toBe("invalid_consent_policy");
      expect(await huella(s, null)).toEqual(antes);
    }));

  const reservas: [string, string, Partial<Record<string, unknown>>][] = [
    ["per_booking", "paciente nuevo", {}],
    ["per_booking", "paciente existente", EXISTENTE],
    ["reuse_previous", "paciente nuevo", {}],
    ["reuse_previous", "paciente existente", EXISTENTE],
  ];
  it.each(reservas.flatMap(([reserva, quien, extra]) => invalidas.map(([n, valor]) => [reserva, quien, n, extra, valor] as const)))(
    "toda reserva falla con invalid_consent_policy: %s, %s, política %s, y no escribe nada",
    (reserva, _quien, _n, extra, valor) =>
      visitante(
        async (s) => {
          const antes = await huella(s, "anon");
          expect(codigo(await reservar(s, extra))).toBe("invalid_consent_policy");
          expect(await huella(s, "anon")).toEqual(antes);
        },
        async (s) => {
          await fijarReserva(s, reserva);
          await fijarRestauracion(s, valor);
        },
      ),
  );
});

describe.skipIf(!dbAvailable())("A13 · privacy_consent_revocation_erases distinto de false", () => {
  it.each([["true", true], ["nulo", null]] as const)("la revocación y la purga fallan con invalid_consent_policy (%s) y no escriben", (_n, valor) =>
    asA(
      async (s) => {
        const antes = await huella(s, "authenticated");
        expect(codigo(await revocar(s, A_PATIENT))).toBe("invalid_consent_policy");
        expect(await huella(s, "authenticated")).toEqual(antes);
        await s.query("reset role");
        expect(await errorOf(s, "select public.purge_privacy_consents()")).toBe("invalid_consent_policy");
      },
      async (s) => {
        await fijarBorra(s, valor);
      },
    ));
});

// ---------------------------------------------------------------------------
// A7 a A12, A27 · revocación desde el panel
// ---------------------------------------------------------------------------

describe.skipIf(!dbAvailable())("A7 a A12, A27 · privacy_consent_revoke", () => {
  it("A7 · revocar un paciente propio con consentimiento deja un evento revoked en consultorio, sin cita, con el usuario, y la bitácora", () =>
    asA(
      async (s) => {
        const r = await revocar(s, A_PATIENT);
        const id = idDe(r);
        expect(id).not.toBeNull();
        const evs = await eventosDe(s, "authenticated", A_PATIENT);
        expect(evs.filter((e) => e.event === "revoked")).toEqual([
          { id, event: "revoked", channel: "in_clinic", verification: "unverified", notice_version: PRIVACY_NOTICE_VERSION, recorded_by: A.user, appointment_id: null },
        ]);
        expect((await estadoSql(s, "authenticated", A.doctor, A_PATIENT)).status).toBe("revoked");
        const log = await s.rows<{ origin: string; actor: string; action: string }>(
          "select origin, actor_user_id::text as actor, action from public.access_log where entity = 'consent' and entity_id = $1",
          [id],
        );
        expect(log).toEqual([{ origin: "app", actor: A.user, action: "create" }]);
      },
      (s) => sembrar(s, { doctor: A.doctor, patient: A_PATIENT, version: "legacy" }),
    ));

  it("A7 · la fecha, el canal y el usuario no salen de parámetros: la fecha es la de la base", () =>
    asA(async (s) => {
      const [{ ahora }] = await s.rows<{ ahora: string }>("select now()::text as ahora");
      const id = idDe(await revocar(s, A_PATIENT));
      const [{ at }] = await comoDueno(s, "authenticated", () => s.rows<{ at: string }>("select occurred_at::text as at from public.privacy_consents where id = $1", [id]));
      expect(at).toBe(ahora);
    }));

  it("A8 · revocar dos veces devuelve el mismo id y deja un solo evento", () =>
    asA(async (s) => {
      const id1 = idDe(await revocar(s, A_PATIENT));
      const id2 = idDe(await revocar(s, A_PATIENT));
      expect(id1).not.toBeNull();
      expect(id2).toBe(id1);
      expect((await eventosDe(s, "authenticated", A_PATIENT)).filter((e) => e.event === "revoked")).toHaveLength(1);
    }));

  it("A9 · revocar un paciente sin eventos deja un evento revoked y el estado revocó", () =>
    asA(async (s) => {
      expect(await eventosDe(s, "authenticated", A_PATIENT)).toHaveLength(0);
      const id = idDe(await revocar(s, A_PATIENT));
      expect(id).not.toBeNull();
      expect(await estadoSql(s, "authenticated", A.doctor, A_PATIENT)).toEqual({ status: "revoked", deciding: id });
    }));

  it("A10 · un paciente de otro consultorio o inexistente da patient_not_found y no escribe nada (ni bitácora)", () =>
    asA(async (s) => {
      const antes = await huella(s, "authenticated");
      expect(codigo(await revocar(s, B_PATIENT))).toBe("patient_not_found");
      expect(codigo(await revocar(s, randomUUID()))).toBe("patient_not_found");
      expect(await huella(s, "authenticated")).toEqual(antes);
    }));

  it.each([
    ["null", null],
    ["legacy", "legacy"],
    ["vacía", ""],
    ["inexistente", "2025-01"],
    ["texto libre", "ya acepté todo"],
  ])("A11 · la versión %s da notice_version_invalid y no escribe nada", (_n, version) =>
    asA(async (s) => {
      const antes = await huella(s, "authenticated");
      expect(codigo(await revocar(s, A_PATIENT, version))).toBe("notice_version_invalid");
      expect(await huella(s, "authenticated")).toEqual(antes);
    }));

  it("A11 · una versión retirada da notice_version_invalid", () =>
    asA(
      async (s) => {
        expect(codigo(await revocar(s, A_PATIENT))).toBe("notice_version_invalid");
      },
      async (s) => {
        await s.query("update public.privacy_notice_versions set retired_at = now() - interval '1 minute' where version = $1", [PRIVACY_NOTICE_VERSION]);
      },
    ));

  it("A12 · un usuario autenticado sin consultorio recibe not_allowed (antes que patient_not_found) y no escribe nada", () =>
    asC(async (s) => {
      const antes = await huella(s, "authenticated");
      expect(codigo(await revocar(s, A_PATIENT))).toBe("not_allowed");
      expect(codigo(await revocar(s, randomUUID()))).toBe("not_allowed");
      expect(await huella(s, "authenticated")).toEqual(antes);
    }));

  it("A27 · con medicos.access_origin ya puesto a otro valor, la bitácora sale con origen app y la sesión conserva su valor", () =>
    asA(async (s) => {
      await s.query("select set_config('medicos.access_origin', 'public_booking', true)");
      const id = idDe(await revocar(s, A_PATIENT));
      const log = await s.rows<{ origin: string }>("select origin from public.access_log where entity = 'consent' and entity_id = $1", [id]);
      expect(log).toEqual([{ origin: "app" }]);
      const [{ v }] = await s.rows<{ v: string }>("select current_setting('medicos.access_origin', true) as v");
      expect(v).toBe("public_booking");
    }));
});

// ---------------------------------------------------------------------------
// A14 a A17 · la reserva pública
// ---------------------------------------------------------------------------

describe.skipIf(!dbAvailable())("A14 a A17 · reserva pública y revocación", () => {
  it("A14 · una reserva en línea tras la revocación responde con token, agrega su evento, el estado sigue revocó y queda sin efecto", () =>
    visitante(
      async (s) => {
        const r = await reservar(s, EXISTENTE);
        expect(codigo(r)).toBe("ok");
        expect(r.ok && (r.res.rows[0] as { token: string }).token).toMatch(/^[0-9a-f-]{36}$/);
        const evs = await eventosDe(s, "anon", B_PATIENT);
        expect(evs.map((e) => [e.event, e.channel])).toEqual([["revoked", "in_clinic"], ["granted", "online_booking"]]);
        const estado = consentState(await comoDominio(s, "anon", B_PATIENT), PRIVACY_CONSENT_RESTORE_POLICY);
        expect(estado.status).toBe("revoked");
        expect(estado.ignoredAfterRevocation).toEqual([evs[1].id]);
        expect((await estadoSql(s, "anon", B.doctor, B_PATIENT)).status).toBe("revoked");
      },
      revocacionPrevia,
    ));

  type Resultado = { codigos: string[]; vista: unknown; cancelacion: string };
  /** Mismo recorrido de reserva, con o sin revocación previa del paciente. */
  const recorrido = (revocado: boolean) =>
    visitante(
      async (s): Promise<Resultado> => {
        const codigos: string[] = [];
        codigos.push(codigo(await reservar(s, { ...EXISTENTE, consent: false })));
        codigos.push(codigo(await reservar(s, { ...EXISTENTE, noticeVersion: "2025-01" })));
        codigos.push(codigo(await reservar(s, { ...EXISTENTE, phone: "123" })));
        codigos.push(codigo(await reservar(s, { ...EXISTENTE, email: "no-es-correo" })));
        const [{ m }] = await s.rows<{ m: string }>("select public.booking_form_stamp($1) as m", [B.slug]);
        codigos.push(codigo(await reservar(s, { ...EXISTENTE, stamp: m })));
        const ok = await reservar(s, EXISTENTE);
        codigos.push(codigo(ok));
        codigos.push(codigo(await reservar(s, EXISTENTE))); // mismo horario: slot_taken
        codigos.push(codigo(await reservar(s, { first: "Nueva", last: "Persona", phone: "+526649990000" }, SLOT_2)));
        const token = ok.ok ? (ok.res.rows[0] as { token: string }).token : randomUUID();
        const [{ v }] = await s.rows<{ v: unknown }>("select public.booking_view($1) as v", [token]);
        const [{ c }] = await s.rows<{ c: string }>("select public.cancel_booking($1) as c", [token]);
        return { codigos, vista: v, cancelacion: c };
      },
      async (s) => {
        if (revocado) await revocacionPrevia(s);
      },
    );

  it("A15 · el mismo recorrido para un paciente revocado y uno sin revocar da las mismas respuestas en cada paso, la misma vista y la misma cancelación", async () => {
    const sin = await recorrido(false);
    const con = await recorrido(true);
    expect(con.codigos).toEqual(sin.codigos);
    expect(sin.codigos).toEqual(["consent_required", "notice_version_invalid", "invalid_phone", "invalid_email", "too_fast", "ok", "slot_taken", "ok"]);
    expect(con.vista).toEqual(sin.vista);
    expect(con.cancelacion).toBe(sin.cancelacion);
  });

  it("A15 · catálogo: de las funciones que anon puede ejecutar, solo book_appointment toca el consentimiento y ninguna lee el estado ni la confianza", () =>
    asOwner(async (s) => {
      const funciones = await s.rows<{ nombre: string; fuente: string }>(
        `select p.proname as nombre, p.prosrc as fuente from pg_proc p
         where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' and has_function_privilege('anon', p.oid, 'execute')`,
      );
      expect(funciones.length).toBeGreaterThan(3);
      const tocan = funciones.filter((f) => /privacy_consent|privacy_notice/.test(f.fuente)).map((f) => f.nombre);
      expect(tocan).toEqual(["book_appointment"]);
      for (const f of funciones) {
        expect(f.fuente, f.nombre).not.toMatch(/privacy_consent_current|privacy_consent_trust|privacy_consent_restore_policy|privacy_consent_revoke|'revoked'/);
      }
      const reserva = funciones.find((f) => f.nombre === "book_appointment")!;
      expect(reserva.fuente).toContain("privacy_consent_needs_new");
    }));

  it("A15 · ninguna función interna del consentimiento puede ejecutarla anon ni PUBLIC", () =>
    asOwner(async (s) => {
      const filas = await s.rows<{ nombre: string; anon: boolean; pub: boolean }>(
        `select p.proname as nombre, has_function_privilege('anon', p.oid, 'execute') as anon, has_function_privilege('public', p.oid, 'execute') as pub
         from pg_proc p where p.pronamespace = 'public'::regnamespace
           and p.proname in ('privacy_consent_trust','privacy_consent_restore_policy','privacy_consent_revocation_erases','privacy_consent_current','privacy_consent_needs_new','privacy_consent_revoke','purge_privacy_consents')`,
      );
      expect(filas).toHaveLength(7);
      for (const f of filas) expect({ n: f.nombre, anon: f.anon, pub: f.pub }).toEqual({ n: f.nombre, anon: false, pub: false });
    }));

  it("A16 · reuse_previous: si el evento que decide es granted de la versión vigente, no se agrega evento aunque haya uno en línea posterior de otra versión", () =>
    visitante(
      async (s) => {
        expect(codigo(await reservar(s, EXISTENTE))).toBe("ok");
        expect(await eventosDe(s, "anon", B_PATIENT)).toHaveLength(2);
      },
      async (s) => {
        await fijarReserva(s, "reuse_previous");
        await s.query("insert into public.privacy_notice_versions (version, published_at, description) values ('2026-12-2', now(), 'otra')");
        await sembrar(s, { channel: "in_clinic", at: new Date(Date.now() - 2 * 86_400_000).toISOString() });
        await sembrar(s, { version: "2026-12-2", at: new Date(Date.now() - 86_400_000).toISOString() });
      },
    ));

  it("A17 · reuse_previous con revocación vigente agrega un evento y el estado sigue revocó", () =>
    visitante(
      async (s) => {
        expect(codigo(await reservar(s, EXISTENTE))).toBe("ok");
        expect(await eventosDe(s, "anon", B_PATIENT)).toHaveLength(2);
        expect((await estadoSql(s, "anon", B.doctor, B_PATIENT)).status).toBe("revoked");
      },
      async (s) => {
        await fijarReserva(s, "reuse_previous");
        await revocacionPrevia(s);
      },
    ));
});

// ---------------------------------------------------------------------------
// A18, A20 · purga con el juego compartido
// ---------------------------------------------------------------------------

describe.skipIf(!dbAvailable())("A18 A20 · purga (juego compartido con el dominio)", () => {
  // El corte del caso se traslada a "ahora menos la conservación": lo anterior vence, lo posterior no.
  async function purgar(s: Session, caso: CasoPurga, politica: RestorePolicy) {
    await fijarRestauracion(s, politica);
    for (const e of caso.events) {
      await s.query(
        `insert into public.privacy_consents (id, doctor_id, patient_id, appointment_id, event, occurred_at, notice_version, channel, verification, recorded_by)
         values ($1, $2, $3, $4, $5, $6::timestamptz + (now() - public.privacy_consent_retention() - $7::timestamptz), $8, $9, $10, $11)`,
        [e.id, B.doctor, B_PATIENT, e.channel === "in_clinic" || e.notice_version === "legacy" ? null : randomUUID(), e.event, e.occurred_at, caso.cutoff, e.notice_version, e.channel, e.verification, e.channel === "in_clinic" ? B.user : null],
      );
    }
    const antes = (await eventosDe(s, null, B_PATIENT)).map((e) => e.id);
    const antesEstado = await estadoSql(s, null, B.doctor, B_PATIENT);
    const [{ n }] = await s.rows<{ n: number }>("select public.purge_privacy_consents() as n");
    const despues = (await eventosDe(s, null, B_PATIENT)).map((e) => e.id);
    return { borrados: antes.filter((id) => !despues.includes(id)).sort(), n, antesEstado, despuesEstado: await estadoSql(s, null, B.doctor, B_PATIENT) };
  }

  const combinaciones = casosPurga.flatMap((c) => POLITICAS.map((p) => [c.id, c.ref, p, c] as const));
  it.each(combinaciones)("%s [%s] con %s: borra exactamente lo que purgeableConsents y no cambia el estado", (_id, _ref, politica, caso) =>
    asOwner(async (s) => {
      const r = await purgar(s, caso, politica);
      expect(r.borrados).toEqual([...caso.expected_purgeable[politica]].sort());
      expect(r.n).toBe(r.borrados.length);
      expect(r.despuesEstado).toEqual(r.antesEstado);
    }));

  it("A18 · borra lo vencido de un paciente que ya no existe (incluida una revocación) y conserva lo reciente", () =>
    asOwner(async (s) => {
      const anios = (n: number) => new Date(Date.now() - n * 365.25 * 86_400_000).toISOString();
      await sembrar(s, { patient: FANTASMA, event: "revoked", channel: "in_clinic", at: anios(7) });
      await sembrar(s, { patient: FANTASMA, at: anios(6.5) });
      await sembrar(s, { patient: FANTASMA, at: anios(1) });
      const [{ n }] = await s.rows<{ n: number }>("select public.purge_privacy_consents() as n");
      expect(n).toBe(2);
      expect(await eventosDe(s, null, FANTASMA)).toHaveLength(1);
    }));

  it("A18 · con un límite por lote, la revocación vigente vencida nunca se borra aunque haya mucho que purgar", () =>
    asOwner(async (s) => {
      const anios = (n: number) => new Date(Date.now() - n * 365.25 * 86_400_000).toISOString();
      await sembrar(s, { event: "revoked", channel: "in_clinic", at: anios(8) });
      await sembrar(s, { at: anios(7) });
      await sembrar(s, { at: anios(6.5) });
      await s.rows("select public.purge_privacy_consents(1)");
      expect((await estadoSql(s, null, B.doctor, B_PATIENT)).status).toBe("revoked");
      await s.rows("select public.purge_privacy_consents(10)");
      expect((await estadoSql(s, null, B.doctor, B_PATIENT)).status).toBe("revoked");
      expect((await eventosDe(s, null, B_PATIENT)).map((e) => e.event)).toEqual(["revoked", "granted"]);
    }));
});

// ---------------------------------------------------------------------------
// A21, A22 · permisos y catálogo
// ---------------------------------------------------------------------------

describe.skipIf(!dbAvailable())("A21 · permisos", () => {
  const internas = [
    "public.privacy_consent_trust('in_clinic', 'unverified', '2026-12')",
    "public.privacy_consent_restore_policy()",
    "public.privacy_consent_revocation_erases()",
    `public.privacy_consent_current('${B.doctor}', '${B_PATIENT}')`,
  ];

  it.each(internas)("anon, authenticated y service_role no ejecutan %s", (fn) =>
    asOwner(async (s) => {
      for (const rol of ["anon", "authenticated", "service_role"]) {
        await s.query("reset role");
        await s.query(`set local role ${rol}`);
        expect(await errorOf(s, `select ${fn}`), `${rol}`).toMatch(/permission denied/);
      }
    }));

  it("privacy_consent_revoke: anon y service_role no la ejecutan; authenticated sí", () =>
    asOwner(async (s) => {
      for (const rol of ["anon", "service_role"]) {
        await s.query("reset role");
        await s.query(`set local role ${rol}`);
        expect(await errorOf(s, "select public.privacy_consent_revoke($1, $2)", [A_PATIENT, PRIVACY_NOTICE_VERSION]), rol).toMatch(/permission denied/);
      }
      const [{ ok }] = await s.rows<{ ok: boolean }>("select has_function_privilege('authenticated', 'public.privacy_consent_revoke(uuid, text)', 'execute') as ok");
      expect(ok).toBe(true);
    }));

  it.each(["anon", "authenticated", "service_role"])("%s no inserta directo en privacy_consents", (rol) =>
    asOwner(async (s) => {
      await s.query(`set local role ${rol}`);
      expect(
        await errorOf(s, "insert into public.privacy_consents (doctor_id, patient_id, event, notice_version, channel, recorded_by) values ($1, $2, 'revoked', $3, 'in_clinic', $4)", [B.doctor, B_PATIENT, PRIVACY_NOTICE_VERSION, B.user]),
      ).toMatch(/permission denied/);
    }));

  it("un médico no ve la revocación de otro consultorio por RLS", () =>
    asA(
      async (s) => {
        expect(await s.rows("select 1 from public.privacy_consents where event = 'revoked'")).toHaveLength(0);
      },
      (s) => revocacionPrevia(s),
    ));
});

describe.skipIf(!dbAvailable())("A22 · catálogo de las funciones nuevas", () => {
  it("security definer solo donde toca, search_path vacío en todas y una sola firma de book_appointment", () =>
    asOwner(async (s) => {
      const filas = await s.rows<{ nombre: string; sec: boolean; cfg: string[] | null; n: number }>(
        `select proname as nombre, prosecdef as sec, proconfig as cfg, count(*) over (partition by proname)::int as n
         from pg_proc where pronamespace = 'public'::regnamespace
           and proname in ('privacy_consent_trust','privacy_consent_restore_policy','privacy_consent_revocation_erases','privacy_consent_current','privacy_consent_needs_new','privacy_consent_revoke','purge_privacy_consents','book_appointment')`,
      );
      const por = new Map(filas.map((f) => [f.nombre, f]));
      expect(por.size).toBe(8);
      for (const f of filas) {
        expect(f.n, f.nombre).toBe(1);
        expect(f.cfg, f.nombre).toContain('search_path=""');
      }
      for (const nombre of ["privacy_consent_revoke", "purge_privacy_consents", "book_appointment"]) expect(por.get(nombre)!.sec, nombre).toBe(true);
      for (const nombre of ["privacy_consent_trust", "privacy_consent_restore_policy", "privacy_consent_revocation_erases", "privacy_consent_current", "privacy_consent_needs_new"]) {
        expect(por.get(nombre)!.sec, nombre).toBe(false);
      }
      expect((await s.rows<{ src: string }>("select prosrc as src from pg_proc where oid = 'public.privacy_consent_revoke(uuid, text)'::regprocedure"))[0].src).toContain("set_config('medicos.access_origin', 'app', true)");
      const [{ n }] = await s.rows<{ n: number }>("select pronargs::int as n from pg_proc where proname = 'book_appointment' and pronamespace = 'public'::regnamespace");
      expect(n).toBe(11);
    }));
});

// ---------------------------------------------------------------------------
// A25 · check nuevos
// ---------------------------------------------------------------------------

describe.skipIf(!dbAvailable())("A25 · check nuevos de privacy_consents (R1, R5)", () => {
  const insertar = (s: Session, v: { event?: string; channel: string; verification: string; version: string; appointment: string | null; recordedBy: string | null }) =>
    errorOf(
      s,
      "insert into public.privacy_consents (doctor_id, patient_id, appointment_id, event, notice_version, channel, verification, recorded_by) values ($1, $2, $3, $4, $5, $6, $7, $8)",
      [B.doctor, B_PATIENT, v.appointment, v.event ?? "granted", v.version, v.channel, v.verification, v.recordedBy],
    );

  it("in_clinic con versión legacy viola privacy_consents_in_clinic_not_legacy", () =>
    asOwner(async (s) => {
      expect(await insertar(s, { channel: "in_clinic", verification: "unverified", version: "legacy", appointment: null, recordedBy: B.user })).toMatch(/privacy_consents_in_clinic_not_legacy/);
    }));

  it("in_clinic con verified viola privacy_consents_in_clinic_unverified", () =>
    asOwner(async (s) => {
      expect(await insertar(s, { channel: "in_clinic", verification: "verified", version: PRIVACY_NOTICE_VERSION, appointment: null, recordedBy: B.user })).toMatch(/privacy_consents_in_clinic_unverified/);
    }));

  it("legacy con verified viola privacy_consents_legacy_unverified", () =>
    asOwner(async (s) => {
      expect(await insertar(s, { channel: "online_booking", verification: "verified", version: "legacy", appointment: null, recordedBy: null })).toMatch(/privacy_consents_legacy_unverified/);
    }));

  it("revoked con online_booking viola privacy_consents_revoked_in_clinic (R5)", () =>
    asOwner(async (s) => {
      expect(await insertar(s, { event: "revoked", channel: "online_booking", verification: "unverified", version: PRIVACY_NOTICE_VERSION, appointment: randomUUID(), recordedBy: null })).toMatch(/privacy_consents_revoked_in_clinic/);
      expect(await insertar(s, { event: "revoked", channel: "online_booking", verification: "unverified", version: "legacy", appointment: null, recordedBy: null })).toMatch(/privacy_consents_revoked_in_clinic/);
    }));

  it("los cuatro check están validados y las combinaciones legítimas (reserva, legacy, consultorio, revocación) se aceptan", () =>
    asOwner(async (s) => {
      const filas = await s.rows<{ conname: string; convalidated: boolean }>(
        "select conname, convalidated from pg_constraint where conrelid = 'public.privacy_consents'::regclass and conname in ('privacy_consents_in_clinic_not_legacy','privacy_consents_in_clinic_unverified','privacy_consents_legacy_unverified','privacy_consents_revoked_in_clinic')",
      );
      expect(filas).toHaveLength(4);
      expect(filas.every((f) => f.convalidated)).toBe(true);
      await sembrar(s, { channel: "online_booking", verification: "verified" });
      await sembrar(s, { channel: "online_booking", version: "legacy" });
      await sembrar(s, { channel: "in_clinic" });
      await sembrar(s, { event: "revoked", channel: "in_clinic" });
      expect(await eventosDe(s, null, B_PATIENT)).toHaveLength(4);
    }));
});
