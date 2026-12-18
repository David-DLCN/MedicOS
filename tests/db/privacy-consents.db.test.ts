import { afterAll, describe, expect, it } from "vitest";
import { PRIVACY_NOTICE_VERSION } from "../../src/lib/domain/privacy";
import { A, B, as, asA, asAnon, asOwner, bookingArgs, closePool, dbAvailable, errorOf, futureWednesday, widenBookingHorizon, type Session } from "./helpers";

afterAll(closePool);

// Registro del consentimiento (ADR 005, migración privacy_consents): eventos append-only ligados a la cita,
// versión del aviso validada por la base, política en un solo lugar, permisos, conservación y purga.

const B_TYPE = "b0000000-0000-4000-8000-000000000003";
const B_PATIENT = "b0000000-0000-4000-8000-000000000004";
const A_PATIENT = "a0000000-0000-4000-8000-000000000004";
const A_PATIENT_2 = "a0000000-0000-4000-8000-000000000104";
const WINTER = futureWednesday(0);
const SLOT = `${WINTER}T17:00:00Z`; // 09:00 en Tijuana
const SLOT_2 = `${WINTER}T18:00:00Z`;
const EXISTENTE = { first: "Paciente", last: "Uno Beta", dob: "1975-03-21", phone: "+526641111111" };

type Extra = Partial<Record<string, unknown>>;

const prepare = async (s: Session) => widenBookingHorizon(s);
const visitante = <T>(fn: (s: Session) => Promise<T>, extraPrepare: (s: Session) => Promise<void> = async () => undefined) =>
  as({ role: "anon" }, fn, async (s) => {
    await prepare(s);
    await extraPrepare(s);
  });

const reservar = (s: Session, extra: Extra = {}, startsAt = SLOT) => {
  const { sql, params } = bookingArgs(B.slug, B_TYPE, startsAt, extra);
  return s.try(sql, params);
};
const codigo = (r: Awaited<ReturnType<Session["try"]>>) => (r.ok ? "ok" : r.message);

type Evento = {
  id: string;
  doctor_id: string;
  patient_id: string;
  appointment_id: string | null;
  event: string;
  notice_version: string;
  channel: string;
  verification: string;
  recorded_by: string | null;
};

/** Eventos de consentimiento (se leen como dueño; vuelve al rol anterior). */
async function eventos(s: Session, where = "true"): Promise<Evento[]> {
  await s.query("reset role");
  return s.rows<Evento>(
    `select id::text, doctor_id::text, patient_id::text, appointment_id::text, event, notice_version, channel, verification, recorded_by::text
     from public.privacy_consents where ${where} order by occurred_at, id`,
  );
}

/** Inserta un evento como dueño. */
async function insertar(
  s: Session,
  v: { doctor?: string; patient?: string; appointment?: string | null; event?: string; at?: string; version?: string; channel?: string; recordedBy?: string | null },
) {
  await s.query(
    `insert into public.privacy_consents (doctor_id, patient_id, appointment_id, event, occurred_at, notice_version, channel, recorded_by)
     values ($1, $2, $3, $4, coalesce($5::timestamptz, now()), $6, $7, $8)`,
    [v.doctor ?? B.doctor, v.patient ?? B_PATIENT, v.appointment ?? null, v.event ?? "granted", v.at ?? null, v.version ?? "legacy", v.channel ?? "online_booking", v.recordedBy ?? null],
  );
}

const fijarPolitica = (s: Session, valor: string) =>
  s.query(`create or replace function public.privacy_consent_policy() returns text language sql stable set search_path = '' as $$ select '${valor}' $$`);

describe.skipIf(!dbAvailable())("Consentimiento: la reserva registra el evento", () => {
  it("la reserva de un paciente nuevo registra un evento granted, online_booking, versión vigente, sin verificar, ligado a la cita", () =>
    visitante(async (s) => {
      expect(codigo(await reservar(s))).toBe("ok");
      const evs = await eventos(s);
      expect(evs).toHaveLength(1);
      const [cita] = await s.rows<{ id: string; patient_id: string }>("select id::text, patient_id::text from public.appointments where starts_at = $1", [SLOT]);
      expect(evs[0]).toMatchObject({
        doctor_id: B.doctor,
        patient_id: cita.patient_id,
        appointment_id: cita.id,
        event: "granted",
        channel: "online_booking",
        notice_version: PRIVACY_NOTICE_VERSION,
        verification: "unverified",
        recorded_by: null,
      });
      const lineas = await s.rows<{ origin: string; actor_user_id: string | null }>(
        "select origin, actor_user_id::text from public.access_log where entity = 'consent' and action = 'create' and entity_id = $1",
        [evs[0].id],
      );
      expect(lineas).toEqual([{ origin: "public_booking", actor_user_id: null }]);
    }));

  it("un paciente existente que reserva (política por defecto) recibe un evento con la cita nueva y su ficha no cambia", () =>
    visitante(async (s) => {
      await s.query("reset role");
      const [antes] = await s.rows<{ ficha: string }>("select to_jsonb(p)::text as ficha from public.patients p where id = $1", [B_PATIENT]);
      await s.query("set local role anon");
      expect(codigo(await reservar(s, EXISTENTE))).toBe("ok");
      const evs = await eventos(s);
      const [cita] = await s.rows<{ id: string }>("select id::text from public.appointments where starts_at = $1", [SLOT]);
      expect(evs).toHaveLength(1);
      expect(evs[0]).toMatchObject({ patient_id: B_PATIENT, appointment_id: cita.id, event: "granted", notice_version: PRIVACY_NOTICE_VERSION });
      const [despues] = await s.rows<{ ficha: string }>("select to_jsonb(p)::text as ficha from public.patients p where id = $1", [B_PATIENT]);
      expect(despues.ficha).toBe(antes.ficha);
      const [{ n }] = await s.rows<{ n: string }>(
        "select count(*)::text as n from public.access_log where entity = 'patient' and action = 'update' and entity_id = $1 and id > (select max(id) - 3 from public.access_log)",
        [B_PATIENT],
      );
      expect(n).toBe("0");
    }));

  it("con la política por defecto, un paciente con consentimiento vigente de la misma versión recibe otro evento", () =>
    visitante(
      async (s) => {
        expect(codigo(await reservar(s, EXISTENTE))).toBe("ok");
        expect(await eventos(s)).toHaveLength(2);
      },
      (s) => insertar(s, { version: PRIVACY_NOTICE_VERSION, appointment: "b0000000-0000-4000-8000-000000000005", at: "2026-01-01T00:00:00Z" }),
    ));

  it("dos reservas del mismo paciente dejan dos eventos, cada uno con su cita", () =>
    visitante(async (s) => {
      expect(codigo(await reservar(s, EXISTENTE, SLOT))).toBe("ok");
      expect(codigo(await reservar(s, EXISTENTE, SLOT_2))).toBe("ok");
      const evs = await eventos(s, `patient_id = '${B_PATIENT}'`);
      expect(evs).toHaveLength(2);
      expect(new Set(evs.map((e) => e.appointment_id)).size).toBe(2);
    }));
});

describe.skipIf(!dbAvailable())("Consentimiento: política reuse_previous", () => {
  const conPolitica = (valor: string, escenario: (s: Session) => Promise<void> = async () => undefined) => async (s: Session) => {
    await fijarPolitica(s, valor);
    await escenario(s);
  };

  it("con el último evento granted de la versión vigente no se agrega evento y la cita se crea", () =>
    visitante(
      async (s) => {
        expect(codigo(await reservar(s, EXISTENTE))).toBe("ok");
        expect(await eventos(s)).toHaveLength(1); // solo el sembrado
        const [{ n }] = await s.rows<{ n: string }>("select count(*)::text as n from public.appointments where starts_at = $1", [SLOT]);
        expect(n).toBe("1");
      },
      conPolitica("reuse_previous", (s) => insertar(s, { version: PRIVACY_NOTICE_VERSION, appointment: "b0000000-0000-4000-8000-000000000005", at: "2026-01-01T00:00:00Z" })),
    ));

  it.each([
    ["legacy", { version: "legacy" }],
    ["de otra versión del aviso", { version: "2026-12-2", notExists: true }],
    ["revocado", { version: PRIVACY_NOTICE_VERSION, event: "revoked" }],
  ] as [string, { version: string; event?: string; notExists?: boolean }][])("con el último evento %s se agrega un evento nuevo", (_n, ev) =>
    visitante(
      async (s) => {
        expect(codigo(await reservar(s, EXISTENTE))).toBe("ok");
        expect(await eventos(s)).toHaveLength(2);
      },
      conPolitica("reuse_previous", async (s) => {
        if (ev.notExists) {
          await s.query("insert into public.privacy_notice_versions (version, published_at, description) values ($1, now(), 'otra')", [ev.version]);
        }
        // Una revocación solo existe en consultorio (check de 20261212000000, R5).
        const revocacion = ev.event === "revoked";
        await insertar(s, {
          version: ev.version,
          event: ev.event,
          appointment: ev.version === "legacy" || revocacion ? null : "b0000000-0000-4000-8000-000000000005",
          channel: revocacion ? "in_clinic" : undefined,
          recordedBy: revocacion ? B.user : undefined,
          at: "2026-01-01T00:00:00Z",
        });
      }),
    ));

  it("con reuse_previous y sin eventos previos se registra uno", () =>
    visitante(async (s) => {
      expect(codigo(await reservar(s, EXISTENTE))).toBe("ok");
      expect(await eventos(s)).toHaveLength(1);
    }, conPolitica("reuse_previous")));

  it("con reuse_previous un paciente nuevo siempre recibe su evento", () =>
    visitante(async (s) => {
      expect(codigo(await reservar(s))).toBe("ok");
      expect(await eventos(s)).toHaveLength(1);
    }, conPolitica("reuse_previous")));

  it("una política desconocida falla cerrada con invalid_consent_policy y no escribe nada", () =>
    visitante(async (s) => {
      await s.query("reset role");
      const [{ citas }] = await s.rows<{ citas: string }>("select count(*)::text as citas from public.appointments");
      await s.query("set local role anon");
      expect(codigo(await reservar(s, EXISTENTE))).toBe("invalid_consent_policy");
      expect(codigo(await reservar(s, {}, SLOT_2))).toBe("invalid_consent_policy");
      expect(await eventos(s)).toHaveLength(0);
      const [{ despues }] = await s.rows<{ despues: string }>("select count(*)::text as despues from public.appointments");
      expect(despues).toBe(citas);
    }, conPolitica("otra_cosa")));
});

describe.skipIf(!dbAvailable())("Consentimiento: versión del aviso", () => {
  const invalidas: [string, string | null][] = [
    ["null", null],
    ["vacía", ""],
    ["legacy", "legacy"],
    ["inexistente", "2025-01"],
    ["texto libre", "ya acepté todo"],
  ];

  it.each(invalidas)("la versión %s da notice_version_invalid y no escribe nada", (_n, version) =>
    visitante(async (s) => {
      await s.query("reset role");
      const [{ p, c }] = await s.rows<{ p: string; c: string }>("select (select count(*) from public.patients)::text as p, (select count(*) from public.appointments)::text as c");
      await s.query("set local role anon");
      expect(codigo(await reservar(s, { noticeVersion: version }))).toBe("notice_version_invalid");
      expect(await eventos(s)).toHaveLength(0);
      const [{ p: p2, c: c2 }] = await s.rows<{ p: string; c: string }>("select (select count(*) from public.patients)::text as p, (select count(*) from public.appointments)::text as c");
      expect({ p: p2, c: c2 }).toEqual({ p, c });
    }));

  it("una versión retirada (retired_at en el pasado) no se acepta", () =>
    visitante(
      async (s) => {
        expect(codigo(await reservar(s))).toBe("notice_version_invalid");
        expect(await eventos(s)).toHaveLength(0);
      },
      async (s) => {
        await s.query("update public.privacy_notice_versions set retired_at = now() - interval '1 minute' where version = $1", [PRIVACY_NOTICE_VERSION]);
      },
    ));

  it("una versión con retired_at futuro se acepta", () =>
    visitante(
      async (s) => {
        expect(codigo(await reservar(s))).toBe("ok");
        expect(await eventos(s)).toHaveLength(1);
      },
      async (s) => {
        await s.query("update public.privacy_notice_versions set retired_at = now() + interval '1 day' where version = $1", [PRIVACY_NOTICE_VERSION]);
      },
    ));

  it("una versión aún sin publicar (published_at futuro) no se acepta", () =>
    visitante(
      async (s) => {
        expect(codigo(await reservar(s, { noticeVersion: "2027-01" }))).toBe("notice_version_invalid");
      },
      async (s) => {
        await s.query("insert into public.privacy_notice_versions (version, published_at, description) values ('2027-01', now() + interval '1 day', 'futura')");
      },
    ));

  it("sin consentimiento y con versión inválida gana consent_required (orden de validación)", () =>
    visitante(async (s) => {
      expect(codigo(await reservar(s, { consent: false, noticeVersion: "2025-01" }))).toBe("consent_required");
      expect(codigo(await reservar(s, { consent: false, noticeVersion: null }))).toBe("consent_required");
    }));

  it("la constante PRIVACY_NOTICE_VERSION del dominio es una versión aceptada por la base", () =>
    asOwner(async (s) => {
      const [{ ok }] = await s.rows<{ ok: boolean }>("select public.privacy_notice_accepts($1) as ok", [PRIVACY_NOTICE_VERSION]);
      expect(ok).toBe(true);
    }));

  it("privacy_notice_accepts es falso con null, legacy y desconocidas", () =>
    asOwner(async (s) => {
      for (const v of [null, "legacy", "2025-01", ""]) {
        const [{ ok }] = await s.rows<{ ok: boolean }>("select public.privacy_notice_accepts($1) as ok", [v]);
        expect(ok, String(v)).toBe(false);
      }
    }));

  it("el catálogo solo guarda legacy y formatos AAAA-MM[-n] y exige published_at salvo en legacy", () =>
    asOwner(async (s) => {
      expect(await errorOf(s, "insert into public.privacy_notice_versions (version, published_at, description) values ('hoy', now(), 'x')")).toMatch(/check/);
      expect(await errorOf(s, "insert into public.privacy_notice_versions (version, description) values ('2027-01', 'x')")).toMatch(/check/);
    }));
});

describe.skipIf(!dbAvailable())("Consentimiento: reservas que fallan no dejan eventos", () => {
  it("slot_taken no deja evento", () =>
    visitante(async (s) => {
      expect(codigo(await reservar(s))).toBe("ok");
      expect(codigo(await reservar(s, { first: "Otra", last: "Persona", phone: "+526642223333" }))).toBe("slot_taken");
      expect(await eventos(s)).toHaveLength(1);
    }));

  it("too_fast no deja evento", () =>
    as({ role: "anon" }, async (s) => {
      const [{ m }] = await s.rows<{ m: string }>("select public.booking_form_stamp($1) as m", [B.slug]);
      expect(codigo(await reservar(s, { stamp: m }))).toBe("too_fast");
      expect(await eventos(s)).toHaveLength(0);
    }, prepare));

  it("rate_limited no deja evento", () =>
    visitante(
      async (s) => {
        expect(codigo(await reservar(s))).toBe("rate_limited");
        expect(await eventos(s)).toHaveLength(0);
      },
      async (s) => {
        await s.query("insert into public.link_rate_limit (scope, entity_id, window_started_at, hits) values ('booking_doctor', $1, now(), 20)", [B.doctor]);
      },
    ));

  it("una reserva sin cita (error después de validar) deshace el evento: nada queda a medias", () =>
    visitante(async (s) => {
      expect(codigo(await reservar(s, { phone: "123" }))).toBe("invalid_phone");
      expect(await eventos(s)).toHaveLength(0);
    }));
});

describe.skipIf(!dbAvailable())("Consentimiento: permisos y RLS", () => {
  const sembrar = async (s: Session) => {
    await insertar(s, { doctor: A.doctor, patient: A_PATIENT, version: "legacy" });
    await insertar(s, { doctor: B.doctor, patient: B_PATIENT, version: "legacy" });
  };

  it("anon no lee ni escribe privacy_consents ni privacy_notice_versions", () =>
    asAnon(async (s) => {
      for (const t of ["privacy_consents", "privacy_notice_versions"]) {
        expect(await errorOf(s, `select * from public.${t}`), t).toMatch(/permission denied/);
      }
      expect(
        await errorOf(s, "insert into public.privacy_consents (doctor_id, patient_id, notice_version, channel) values ($1, $2, 'legacy', 'online_booking')", [B.doctor, B_PATIENT]),
      ).toMatch(/permission denied/);
      expect(await errorOf(s, "insert into public.privacy_notice_versions (version, published_at, description) values ('2027-01', now(), 'x')")).toMatch(/permission denied/);
    }));

  it("anon no puede ejecutar las funciones internas del consentimiento", () =>
    asAnon(async (s) => {
      for (const fn of [
        "public.privacy_consent_policy()",
        "public.privacy_notice_accepts('2026-12')",
        "public.privacy_consent_needs_new(gen_random_uuid(), gen_random_uuid(), true, '2026-12')",
        "public.purge_privacy_consents()",
      ]) {
        expect(await errorOf(s, `select ${fn}`), fn).toMatch(/permission denied/);
      }
    }));

  it("el médico A lee los consentimientos de su consultorio y no los de B", () =>
    asA(async (s) => {
      const filas = await s.rows<{ doctor_id: string }>("select doctor_id::text from public.privacy_consents");
      expect(filas).toEqual([{ doctor_id: A.doctor }]);
      expect(await s.rows("select 1 from public.privacy_consents where doctor_id = $1", [B.doctor])).toHaveLength(0);
    }, sembrar));

  it("el médico autenticado no puede insertar, editar ni borrar consentimientos", () =>
    asA(async (s) => {
      expect(
        await errorOf(s, "insert into public.privacy_consents (doctor_id, patient_id, notice_version, channel) values ($1, $2, 'legacy', 'online_booking')", [A.doctor, A_PATIENT]),
      ).toMatch(/permission denied/);
      expect(await errorOf(s, "update public.privacy_consents set verification = 'verified'")).toMatch(/permission denied/);
      expect(await errorOf(s, "delete from public.privacy_consents")).toMatch(/permission denied/);
    }, sembrar));

  it("el médico autenticado lee las versiones del aviso pero no las cambia", () =>
    asA(async (s) => {
      const filas = await s.rows<{ version: string }>("select version from public.privacy_notice_versions order by version");
      expect(filas.map((f) => f.version)).toEqual(["2026-12", "legacy"]);
      expect(await errorOf(s, "update public.privacy_notice_versions set retired_at = now()")).toMatch(/permission denied/);
      expect(await errorOf(s, "insert into public.privacy_notice_versions (version, published_at, description) values ('2027-01', now(), 'x')")).toMatch(/permission denied/);
    }));

  it("service_role puede leer pero no escribir, borrar ni vaciar", () =>
    asOwner(async (s) => {
      await sembrar(s);
      await s.query("set local role service_role");
      const [{ n }] = await s.rows<{ n: string }>("select count(*)::text as n from public.privacy_consents");
      expect(Number(n)).toBe(2);
      expect(
        await errorOf(s, "insert into public.privacy_consents (doctor_id, patient_id, notice_version, channel) values ($1, $2, 'legacy', 'online_booking')", [B.doctor, B_PATIENT]),
      ).toMatch(/permission denied/);
      expect(await errorOf(s, "update public.privacy_consents set verification = 'verified'")).toMatch(/permission denied/);
      expect(await errorOf(s, "delete from public.privacy_consents")).toMatch(/permission denied/);
      expect(await errorOf(s, "truncate public.privacy_consents")).toMatch(/permission denied/);
      expect(await errorOf(s, "insert into public.privacy_notice_versions (version, published_at, description) values ('2027-01', now(), 'x')")).toMatch(/permission denied/);
    }));
});

describe.skipIf(!dbAvailable())("Consentimiento: append-only y conservación", () => {
  it("el dueño no puede editar un evento, borrar uno reciente ni vaciar la tabla", () =>
    asOwner(async (s) => {
      await insertar(s, {});
      expect(await errorOf(s, "update public.privacy_consents set verification = 'verified'")).toMatch(/privacy_consents_append_only/);
      expect(await errorOf(s, "delete from public.privacy_consents")).toMatch(/privacy_consents_retention/);
      expect(await errorOf(s, "truncate public.privacy_consents")).toMatch(/privacy_consents_append_only/);
      expect(await eventos(s)).toHaveLength(1);
    }));

  it("un evento de hace menos de 5 años no se puede borrar y uno de hace más sí (como dueño)", () =>
    asOwner(async (s) => {
      await insertar(s, { at: new Date(Date.now() - 4.9 * 365 * 86_400_000).toISOString() });
      expect(await errorOf(s, "delete from public.privacy_consents")).toMatch(/privacy_consents_retention/);
      await insertar(s, { at: new Date(Date.now() - 5.1 * 365 * 86_400_000).toISOString() });
      const [{ n }] = await s.rows<{ n: number }>("with b as (delete from public.privacy_consents where occurred_at < now() - interval '5 years' returning 1) select count(*)::int as n from b");
      expect(n).toBe(1);
      expect(await eventos(s)).toHaveLength(1); // el de 4,9 años sigue
    }));

  it("check cruzado: online_booking sin cita solo se permite con la versión legacy", () =>
    asOwner(async (s) => {
      expect(await errorOf(s, "insert into public.privacy_consents (doctor_id, patient_id, notice_version, channel) values ($1, $2, $3, 'online_booking')", [B.doctor, B_PATIENT, PRIVACY_NOTICE_VERSION])).toMatch(/check constraint/);
      await insertar(s, { version: "legacy" });
      expect(await eventos(s)).toHaveLength(1);
    }));

  it("check cruzado: in_clinic exige recorded_by", () =>
    asOwner(async (s) => {
      expect(await errorOf(s, "insert into public.privacy_consents (doctor_id, patient_id, notice_version, channel) values ($1, $2, $3, 'in_clinic')", [B.doctor, B_PATIENT, PRIVACY_NOTICE_VERSION])).toMatch(/check constraint/);
      await insertar(s, { version: PRIVACY_NOTICE_VERSION, channel: "in_clinic", recordedBy: B.user });
      expect(await eventos(s)).toHaveLength(1);
    }));

  it("los valores de catálogo inválidos y la versión desconocida se rechazan", () =>
    asOwner(async (s) => {
      expect(await errorOf(s, "insert into public.privacy_consents (doctor_id, patient_id, notice_version, channel, event) values ($1, $2, 'legacy', 'online_booking', 'otro')", [B.doctor, B_PATIENT])).toMatch(/check constraint/);
      expect(await errorOf(s, "insert into public.privacy_consents (doctor_id, patient_id, notice_version, channel) values ($1, $2, 'legacy', 'fax')", [B.doctor, B_PATIENT])).toMatch(/check constraint/);
      expect(await errorOf(s, "insert into public.privacy_consents (doctor_id, patient_id, appointment_id, notice_version, channel) values ($1, $2, gen_random_uuid(), '2099-01', 'online_booking')", [B.doctor, B_PATIENT])).toMatch(/foreign key/);
    }));

  it("borrar un paciente no borra sus eventos y deja la línea delete patient en la bitácora", () =>
    asOwner(async (s) => {
      await insertar(s, { doctor: A.doctor, patient: A_PATIENT, version: "legacy" });
      await s.query("delete from public.patients where id = $1", [A_PATIENT]);
      expect(await eventos(s, `patient_id = '${A_PATIENT}'`)).toHaveLength(1);
      const lineas = await s.rows<{ n: string }>("select count(*)::text as n from public.access_log where action = 'delete' and entity = 'patient' and entity_id = $1", [A_PATIENT]);
      expect(lineas[0].n).toBe("1");
    }));
});

describe.skipIf(!dbAvailable())("Consentimiento: purga de lo vencido", () => {
  const anios = (n: number) => new Date(Date.now() - n * 365.25 * 86_400_000).toISOString();
  const FANTASMA = "d0000000-0000-4000-8000-000000000999";

  it("borra el vencido con evento posterior y el de un paciente borrado; conserva el último vencido de un paciente vivo y el reciente", () =>
    asOwner(async (s) => {
      await insertar(s, { doctor: A.doctor, patient: A_PATIENT, at: anios(7) }); // 1: vencido con evento posterior
      await insertar(s, { doctor: A.doctor, patient: A_PATIENT, at: anios(6) }); // último del paciente: se conserva
      await insertar(s, { doctor: A.doctor, patient: A_PATIENT_2, at: anios(6) }); // 2: vencido y último del paciente
      await insertar(s, { doctor: A.doctor, patient: FANTASMA, at: anios(6) }); // 3: vencido de paciente que no existe
      await insertar(s, { doctor: B.doctor, patient: B_PATIENT, at: anios(1) }); // 4: reciente
      const antes = await eventos(s);
      expect(antes).toHaveLength(5);

      await s.query("set local role service_role");
      const [{ n }] = await s.rows<{ n: number }>("select public.purge_privacy_consents() as n");
      await s.query("reset role");
      expect(n).toBe(2);

      const quedan = await eventos(s);
      expect(quedan.map((e) => e.patient_id).sort()).toEqual([A_PATIENT, A_PATIENT_2, B_PATIENT].sort());
      expect(quedan.filter((e) => e.patient_id === A_PATIENT)).toHaveLength(1);
    }));

  it("la purga respeta el límite por lote", () =>
    asOwner(async (s) => {
      await insertar(s, { doctor: A.doctor, patient: FANTASMA, at: anios(8) });
      await insertar(s, { doctor: A.doctor, patient: FANTASMA, at: anios(7) });
      await insertar(s, { doctor: A.doctor, patient: FANTASMA, at: anios(6) });
      const [{ n }] = await s.rows<{ n: number }>("select public.purge_privacy_consents(1) as n");
      expect(n).toBe(1);
    }));

  it("el médico autenticado no puede ejecutar la purga", () =>
    asA(async (s) => {
      expect(await errorOf(s, "select public.purge_privacy_consents()")).toMatch(/permission denied/);
    }));
});

describe.skipIf(!dbAvailable())("Consentimiento: catálogo de la migración", () => {
  it("solo existe book_appointment de 11 parámetros, security definer, search_path vacío, ejecutable por anon", () =>
    asOwner(async (s) => {
      const filas = await s.rows<{ n: number; sec: boolean; cfg: string[]; anon: boolean; pub: boolean }>(
        `select pronargs::int as n, prosecdef as sec, proconfig as cfg,
                has_function_privilege('anon', oid, 'execute') as anon,
                has_function_privilege('public', oid, 'execute') as pub
         from pg_proc where proname = 'book_appointment' and pronamespace = 'public'::regnamespace`,
      );
      expect(filas).toHaveLength(1);
      expect(filas[0]).toMatchObject({ n: 11, sec: true, anon: true, pub: false });
      expect(filas[0].cfg).toContain('search_path=""');
    }));

  it("patients.privacy_consent_at ya no existe", () =>
    asOwner(async (s) => {
      const filas = await s.rows("select 1 from information_schema.columns where table_schema = 'public' and table_name = 'patients' and column_name = 'privacy_consent_at'");
      expect(filas).toHaveLength(0);
    }));

  it("las dos tablas tienen RLS y privacy_consents tiene el trigger de bitácora y los de protección", () =>
    asOwner(async (s) => {
      const rls = await s.rows<{ relname: string; relrowsecurity: boolean }>(
        "select relname, relrowsecurity from pg_class where relname in ('privacy_consents','privacy_notice_versions') and relnamespace = 'public'::regnamespace order by relname",
      );
      expect(rls.every((r) => r.relrowsecurity)).toBe(true);
      expect(rls).toHaveLength(2);
      const triggers = await s.rows<{ tgname: string }>(
        "select tgname from pg_trigger where tgrelid = 'public.privacy_consents'::regclass and not tgisinternal order by tgname",
      );
      expect(triggers.map((t) => t.tgname)).toEqual([
        "privacy_consents_access_log_write",
        "privacy_consents_append_only",
        "privacy_consents_no_truncate",
        "privacy_consents_retention",
      ]);
    }));

  it("access_log acepta la entidad consent", () =>
    asOwner(async (s) => {
      await s.query(
        "insert into public.access_log (doctor_id, action, entity, entity_id, origin) values ($1, 'create', 'consent', gen_random_uuid(), 'app')",
        [B.doctor],
      );
      expect(await errorOf(s, "insert into public.access_log (doctor_id, action, entity, entity_id, origin) values ($1, 'create', 'otra', gen_random_uuid(), 'app')", [B.doctor])).toMatch(/check constraint/);
    }));

  it("el consentimiento no se puede registrar por record_view (no hay pantalla de detalle)", () =>
    asA(async (s) => {
      const r = await s.try("select public.record_view('consent', gen_random_uuid())");
      expect(r.ok).toBe(false);
    }));
});
