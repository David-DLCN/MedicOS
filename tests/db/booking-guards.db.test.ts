import { createHmac } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { availableDays, slotStep } from "../../src/lib/domain/availability";
import type { TimeZone } from "../../src/lib/domain/time-zones";
import { parseBookingInput } from "../../src/lib/domain/booking-input";
import { A, B, as, asAnon, asOwner, bookingArgs, closePool, dbAvailable, errorOf, futureWednesday, widenBookingHorizon, type Session } from "./helpers";

afterAll(closePool);

// Reserva pública endurecida (ADR 004, migración booking_abuse_guards): marca del formulario, validación estricta,
// rejilla de horarios, topes por contacto y contadores por médico.

const B_TYPE = "b0000000-0000-4000-8000-000000000003"; // 30 min
const B_TYPE_15 = "b0000000-0000-4000-8000-000000000203"; // 15 min (se crea en las pruebas que la usan)
const A_TYPE = "a0000000-0000-4000-8000-000000000003";
const WINTER = futureWednesday(0);
const SLOT = `${WINTER}T17:00:00Z`; // 09:00 en Tijuana (UTC-8)
const TZ_B = "America/Tijuana";

type Reserva = Awaited<ReturnType<Session["try"]>>;

const prepararBase = async (s: Session) => widenBookingHorizon(s);
const visitante = <T>(fn: (s: Session) => Promise<T>, prepare: (s: Session) => Promise<void> = async () => undefined) =>
  as({ role: "anon" }, fn, async (s) => {
    await prepararBase(s);
    await prepare(s);
  });

const reservar = (s: Session, extra: Partial<Record<string, unknown>> = {}, startsAt = SLOT, slug = B.slug, type = B_TYPE) => {
  const { sql, params } = bookingArgs(slug, type, startsAt, extra);
  return s.try(sql, params);
};

/** Reserva dentro de un savepoint que se revierte: sirve para probar muchos casos sin ocupar horarios ni gastar contadores. */
async function probar(s: Session, extra: Partial<Record<string, unknown>> = {}, startsAt = SLOT, slug = B.slug, type = B_TYPE) {
  await s.query("savepoint probar");
  const r = await reservar(s, extra, startsAt, slug, type);
  await s.query("rollback to savepoint probar");
  return r;
}

/** Código de error de la reserva (el mensaje de la excepción) o "ok". */
const codigo = (r: Reserva) => (r.ok ? "ok" : r.message);

const crearTipo15 = (s: Session) =>
  s.query(
    `insert into public.consultation_types (id, doctor_id, name, duration_minutes, price_amount, modality)
     values ($1, $2, 'Consulta B corta', 15, 50000, 'in_person')`,
    [B_TYPE_15, B.doctor],
  );

/** Filas y contadores que una reserva rechazada no debe tocar (se leen como dueño y se vuelve al rol anterior). */
async function huella(s: Session) {
  await s.query("reset role");
  const [r] = await s.rows<Record<string, string>>(
    `select (select count(*) from public.patients)::text as pacientes,
            (select count(*) from public.appointments)::text as citas,
            (select coalesce(sum(hits), 0) from public.link_rate_limit)::text as hits,
            (select count(*) from public.link_rate_limit)::text as contadores`,
  );
  await s.query("set local role anon");
  return r;
}

async function contador(s: Session, scope: string, entity: string) {
  await s.query("reset role");
  const [r] = await s.rows<{ hits: number }>("select hits from public.link_rate_limit where scope = $1 and entity_id = $2", [scope, entity]);
  await s.query("set local role anon");
  return r?.hits ?? 0;
}

async function paciente(s: Session, phone: string) {
  await s.query("reset role");
  const rows = await s.rows<{ first_name: string; last_name: string; email: string; date_of_birth: string }>(
    "select first_name, last_name, email, date_of_birth::text from public.patients where phone = $1 and doctor_id = $2",
    [phone, B.doctor],
  );
  await s.query("set local role anon");
  return rows;
}

const hoyLocal = async (s: Session, zone = TZ_B) => (await s.rows<{ d: string }>("select (now() at time zone $1)::date::text as d", [zone]))[0].d;

/** Mismo día de calendario n años antes (29 de febrero cae al 28). */
function hace(isoDay: string, years: number, extraDays = 0) {
  const [y, m, d] = isoDay.split("-").map(Number);
  const t = new Date(Date.UTC(y - years, m - 1, d));
  if (t.getUTCMonth() !== m - 1) t.setTime(Date.UTC(y - years, m - 1, 0));
  t.setUTCDate(t.getUTCDate() + extraDays);
  return t.toISOString().slice(0, 10);
}

/** Teléfono ficticio distinto por n (no repetido, no empieza con 0). */
const tel = (n: number) => `+526641${String(1000000 + n).slice(1)}`;

/** Los 10 primeros horarios de la mañana (09:00-13:30 Tijuana, invierno) de un miércoles, en UTC. */
const mañana = (wednesday: string) =>
  Array.from({ length: 10 }, (_, k) => new Date(Date.parse(`${wednesday}T17:00:00Z`) + k * 30 * 60_000).toISOString());

function sumarDias(isoDay: string, n: number) {
  const t = new Date(`${isoDay}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
}

describe.skipIf(!dbAvailable())("Marca del formulario de reserva", () => {
  it("una reserva con marca válida de hace 1 minuto crea la cita y devuelve el enlace privado", () =>
    visitante(async (s) => {
      const r = await reservar(s);
      expect(r.ok).toBe(true);
      if (r.ok) expect((r.res.rows[0] as { token: string }).token).toMatch(/^[0-9a-f-]{36}$/);
      expect(await paciente(s, "+526641234567")).toHaveLength(1);
    }));

  it.each([
    ["sin marca", async () => null],
    ["con texto basura", async () => "basura"],
    ["con una marca vacía", async () => ""],
    ["con una marca de otra versión", async () => `v2.${Math.floor(Date.now() / 1000) - 60}.${"a".repeat(64)}`],
  ])("la reserva %s da form_expired y no escribe nada", (_n, hacer) =>
    visitante(async (s) => {
      const antes = await huella(s);
      expect(codigo(await reservar(s, { stamp: await hacer() }))).toBe("form_expired");
      expect(await huella(s)).toEqual(antes);
    }));

  it("una firma alterada da form_expired", () => {
    let valida = "";
    return visitante(
      async (s) => {
        const alterada = valida.slice(0, -1) + (valida.endsWith("0") ? "1" : "0");
        expect(codigo(await reservar(s, { stamp: alterada }))).toBe("form_expired");
        // La misma marca sin alterar sí sirve.
        expect(codigo(await reservar(s, { stamp: valida }))).toBe("ok");
      },
      async (s) => {
        valida = (await s.rows<{ m: string }>("select public.booking_form_stamp_for($1, now() - interval '1 minute') as m", [B.doctor]))[0].m;
      },
    );
  });

  it("una marca con el tiempo alterado (segundos cambiados) da form_expired", () => {
    let valida = "";
    return visitante(
      async (s) => {
        const [v, seg, mac] = valida.split(".");
        const otra = `${v}.${Number(seg) - 3600}.${mac}`;
        expect(codigo(await reservar(s, { stamp: otra }))).toBe("form_expired");
      },
      async (s) => {
        valida = (await s.rows<{ m: string }>("select public.booking_form_stamp_for($1, now() - interval '1 minute') as m", [B.doctor]))[0].m;
      },
    );
  });

  it("la marca de otro médico no sirve para este", () => {
    let deA = "";
    return visitante(
      async (s) => {
        const antes = await huella(s);
        expect(codigo(await reservar(s, { stamp: deA }))).toBe("form_expired");
        expect(await huella(s)).toEqual(antes);
      },
      async (s) => {
        deA = (await s.rows<{ m: string }>("select public.booking_form_stamp_for($1, now() - interval '1 minute') as m", [A.doctor]))[0].m;
      },
    );
  });

  it("una marca emitida en el futuro da form_expired", () => {
    let futura = "";
    return visitante(
      async (s) => {
        expect(codigo(await reservar(s, { stamp: futura }))).toBe("form_expired");
      },
      async (s) => {
        futura = (await s.rows<{ m: string }>("select public.booking_form_stamp_for($1, now() + interval '1 hour') as m", [B.doctor]))[0].m;
      },
    );
  });

  it.each([
    ["1 segundo", "1 second", "too_fast"],
    ["recién emitida", "0 seconds", "too_fast"],
    ["12 horas y 1 segundo", "12 hours 1 second", "form_expired"],
    ["11 horas 59 minutos", "11 hours 59 minutes", "ok"],
    ["4 segundos", "4 seconds", "ok"],
  ])("la marca de hace %s da %s", (_n, edad, esperado) => {
    let marca = "";
    return visitante(
      async (s) => {
        const antes = await huella(s);
        expect(codigo(await reservar(s, { stamp: marca }))).toBe(esperado);
        if (esperado !== "ok") expect(await huella(s)).toEqual(antes);
      },
      async (s) => {
        marca = (await s.rows<{ m: string }>("select public.booking_form_stamp_for($1, now() - $2::interval) as m", [B.doctor, edad]))[0].m;
      },
    );
  });

  it("el consentimiento se pide antes que la marca, y el médico antes que la marca", () =>
    visitante(async (s) => {
      expect(codigo(await reservar(s, { stamp: null, consent: false }))).toBe("consent_required");
      expect(codigo(await reservar(s, { stamp: null }, SLOT, "no-existe-nadie"))).toBe("doctor_not_found");
      expect(codigo(await reservar(s, { stamp: null }, SLOT, A.slug))).toBe("doctor_not_found"); // sin publicar
    }));

  it("la marca se comprueba antes que el tipo de consulta, y el tipo de otro médico da type_not_found", () =>
    visitante(async (s) => {
      expect(codigo(await reservar(s, { stamp: null }, SLOT, B.slug, A_TYPE))).toBe("form_expired");
      expect(codigo(await reservar(s, {}, SLOT, B.slug, A_TYPE))).toBe("type_not_found");
    }));

  describe("booking_form_stamp (pública)", () => {
    it("un visitante obtiene la marca de un médico publicado con el formato v1.<segundos>.<64 hex>", () =>
      as({ role: "anon" }, async (s) => {
        const [{ m }] = await s.rows<{ m: string | null }>("select public.booking_form_stamp($1) as m", [B.slug]);
        expect(m).toMatch(/^v1\.\d{1,12}\.[0-9a-f]{64}$/);
      }));

    it("devuelve null para un médico sin publicar, uno inexistente, un texto vacío, nulo o demasiado largo", () =>
      asAnon(async (s) => {
        for (const slug of [A.slug, "no-existe", "", null, "a".repeat(101)]) {
          const [{ m }] = await s.rows<{ m: string | null }>("select public.booking_form_stamp($1) as m", [slug]);
          expect(m, String(slug)).toBeNull();
        }
      }));

    it("no escribe en ninguna tabla ni cambia contadores, y es stable", () =>
      asAnon(async (s) => {
        const antes = await huella(s);
        await s.rows("select public.booking_form_stamp($1)", [B.slug]);
        await s.rows("select public.booking_form_stamp($1)", ["no-existe"]);
        expect(await huella(s)).toEqual(antes);
        await s.query("reset role");
        const [{ v }] = await s.rows<{ v: string }>("select provolatile::text as v from pg_proc where proname = 'booking_form_stamp'");
        expect(v).toBe("s");
      }));

    it("la marca recién emitida se rechaza por rápida (too_fast) y deja de ser rápida con la edad mínima", () =>
      as({ role: "anon" }, async (s) => {
        const [{ m }] = await s.rows<{ m: string }>("select public.booking_form_stamp($1) as m", [B.slug]);
        expect(codigo(await reservar(s, { stamp: m }))).toBe("too_fast");
      }, prepararBase));

    it("acepta el slug en mayúsculas (como book_appointment)", () =>
      asAnon(async (s) => {
        const [{ m }] = await s.rows<{ m: string | null }>("select public.booking_form_stamp($1) as m", [B.slug.toUpperCase()]);
        expect(m).not.toBeNull();
      }));
  });
});

describe.skipIf(!dbAvailable())("Secreto y HMAC de la marca", () => {
  it("booking_stamp_mac coincide con el caso 2 de RFC 4231 (clave 'Jefe')", () =>
    asOwner(async (s) => {
      await s.query("update public.booking_guard_secret set secret = 'Jefe'::bytea");
      const [{ m }] = await s.rows<{ m: string }>("select public.booking_stamp_mac('what do ya want for nothing?') as m");
      expect(m).toBe("5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843");
    }));

  it("booking_stamp_mac coincide con el caso 6 de RFC 4231 (clave más larga que el bloque)", () =>
    asOwner(async (s) => {
      await s.query("update public.booking_guard_secret set secret = decode(repeat('aa', 131), 'hex')");
      const [{ m }] = await s.rows<{ m: string }>(
        "select public.booking_stamp_mac('Test Using Larger Than Block-Size Key - Hash Key First') as m",
      );
      expect(m).toBe("60e431591ee0b67f0d8a26aacbf5b77f8e0bc6213728c5140546040f0ee37f54");
    }));

  it("la marca es v1.<segundos>.HMAC-SHA256(secreto, 'v1|segundos|médico') y coincide con una implementación independiente", () =>
    asOwner(async (s) => {
      const [{ secret }] = await s.rows<{ secret: Buffer }>("select secret from public.booking_guard_secret where id = 1");
      expect(secret.length).toBe(32);
      const [{ m, segundos }] = await s.rows<{ m: string; segundos: string }>(
        "select public.booking_form_stamp_for($1, timestamptz '2026-12-01 10:00:00+00') as m, extract(epoch from timestamptz '2026-12-01 10:00:00+00')::bigint::text as segundos",
        [B.doctor],
      );
      const esperado = createHmac("sha256", secret).update(`v1|${segundos}|${B.doctor}`).digest("hex");
      expect(m).toBe(`v1.${segundos}.${esperado}`);
    }));

  it("el secreto existe en una sola fila y no se puede duplicar", () =>
    asOwner(async (s) => {
      expect((await s.rows("select 1 from public.booking_guard_secret")).length).toBe(1);
      expect(await errorOf(s, "insert into public.booking_guard_secret (id, secret) values (2, 'x'::bytea)")).toMatch(/check/);
    }));

  it("cambiar el secreto invalida las marcas ya emitidas", () => {
    let vieja = "";
    return visitante(
      async (s) => {
        expect(codigo(await reservar(s, { stamp: vieja }))).toBe("form_expired");
      },
      async (s) => {
        vieja = (await s.rows<{ m: string }>("select public.booking_form_stamp_for($1, now() - interval '1 minute') as m", [B.doctor]))[0].m;
        await s.query("update public.booking_guard_secret set secret = decode(repeat('ab', 32), 'hex')");
      },
    );
  });

  describe.each(["anon", "authenticated", "service_role"] as const)("rol %s", (rol) => {
    const sesion = <T>(fn: (s: Session) => Promise<T>) =>
      as(rol === "authenticated" ? { role: "authenticated", sub: B.user } : { role: "anon" }, async (s) => {
        if (rol === "service_role") await s.query("reset role; set local role service_role");
        return fn(s);
      });

    it("no puede leer, insertar, actualizar ni borrar booking_guard_secret", () =>
      sesion(async (s) => {
        for (const sql of [
          "select secret from public.booking_guard_secret",
          "select * from public.booking_guard_secret",
          "insert into public.booking_guard_secret (id, secret) values (1, 'x'::bytea) on conflict do nothing",
          "update public.booking_guard_secret set secret = 'x'::bytea",
          "delete from public.booking_guard_secret",
        ]) {
          expect(await errorOf(s, sql), sql).toMatch(/permission denied/);
        }
      }));

    it.each([
      "select public.booking_stamp_mac('hola')",
      "select public.booking_form_stamp_for(gen_random_uuid(), now())",
      "select public.booking_form_stamp_check(gen_random_uuid(), 'v1.1.aa')",
    ])("no puede ejecutar %s", (sql) =>
      sesion(async (s) => {
        expect(await errorOf(s, sql)).toMatch(/permission denied for function/);
      }));
  });

  it("la tabla del secreto tiene RLS activada y ninguna política", () =>
    asOwner(async (s) => {
      const [{ rls }] = await s.rows<{ rls: boolean }>("select relrowsecurity as rls from pg_class where oid = 'public.booking_guard_secret'::regclass");
      expect(rls).toBe(true);
      expect((await s.rows("select 1 from pg_policies where tablename = 'booking_guard_secret'")).length).toBe(0);
    }));

  it("ningún rol de la app tiene privilegios de tabla sobre el secreto", () =>
    asOwner(async (s) => {
      for (const rol of ["anon", "authenticated", "service_role"]) {
        for (const p of ["select", "insert", "update", "delete", "references", "trigger", "truncate"]) {
          const [{ ok }] = await s.rows<{ ok: boolean }>("select has_table_privilege($1, 'public.booking_guard_secret', $2) as ok", [rol, p]);
          expect(ok, `${rol} ${p}`).toBe(false);
        }
      }
    }));
});

describe.skipIf(!dbAvailable())("Validación estricta de datos (misma tabla que el dominio)", () => {
  const nombresValidos: [string, string][] = [
    ["María José", "María José"],
    ["O'Connor", "O'Connor"],
    ["O’Connor", "O’Connor"],
    ["De la Garza-Ruiz", "De la Garza-Ruiz"],
    ["Ma. Guadalupe", "Ma. Guadalupe"],
    ["Núñez", "Núñez"],
    ["  Ana   Sofía ", "Ana Sofía"],
    ["José", "José"], // e + acento combinado se guarda como una sola letra (NFC)
    ["x".repeat(80), "x".repeat(80)],
    ["Ab", "Ab"],
  ];
  const nombresInvalidos = ["Ana2", "<b>Ana", "ana@x", "a/b", "Ana\nLópez", "A", "x".repeat(81), "   ", "", "-Ana", ".Ana", "'Ana", "李雷", "Ana😀", "Ana\tLópez", "Ana_López", "Ana×"];

  it.each(nombresValidos)("el nombre %j se acepta y se guarda como %j", (entrada, guardado) =>
    visitante(async (s) => {
      expect(codigo(await reservar(s, { first: entrada }))).toBe("ok");
      const [p] = await paciente(s, "+526641234567");
      expect(p.first_name).toBe(guardado);
    }));

  it.each(nombresInvalidos)("el nombre %j da invalid_name y no escribe nada", (entrada) =>
    visitante(async (s) => {
      const antes = await huella(s);
      expect(codigo(await reservar(s, { first: entrada }))).toBe("invalid_name");
      expect(codigo(await reservar(s, { last: entrada }))).toBe("invalid_name");
      expect(await huella(s)).toEqual(antes);
    }));

  it("los apellidos se normalizan igual que el nombre", () =>
    visitante(async (s) => {
      expect(codigo(await reservar(s, { last: "  De   la Garza  " }))).toBe("ok");
      expect((await paciente(s, "+526641234567"))[0].last_name).toBe("De la Garza");
    }));

  const celularesValidos = ["+528112345678", "+526641234567", "+521234567890"];
  const celularesInvalidos = ["+520123456789", "+521111111111", "+52812345678", "+5281123456789", "8112345678", "+51811234567", "", "+52 8112345678", "+52811234567a"];

  it.each(celularesValidos)("el celular %s se acepta", (phone) =>
    visitante(async (s) => {
      expect(codigo(await reservar(s, { phone }))).toBe("ok");
    }));

  it.each(celularesInvalidos)("el celular %j da invalid_phone", (phone) =>
    visitante(async (s) => {
      expect(codigo(await reservar(s, { phone }))).toBe("invalid_phone");
    }));

  it("un celular nulo da invalid_phone", () =>
    visitante(async (s) => {
      expect(codigo(await reservar(s, { phone: null }))).toBe("invalid_phone");
    }));

  const correosValidos = ["ana@example.com", "a.b+c_d%e-f@mail.example.mx", `${"a".repeat(64)}@example.com`, ""];
  const correosInvalidos = [
    `${"a".repeat(65)}@example.com`,
    "ana@example",
    "ana @example.com",
    "ana@@example.com",
    "@example.com",
    "ana@example..com",
    `${"a".repeat(64)}@${"b".repeat(60)}.${"b".repeat(60)}.${"b".repeat(60)}.${"b".repeat(60)}.com`, // más de 254
    "ana@exa mple.com",
    "ana@exámple.com",
  ];

  it.each(correosValidos)("el correo %j se acepta", (email) =>
    visitante(async (s) => {
      expect(codigo(await reservar(s, { email }))).toBe("ok");
    }));

  it.each(correosInvalidos)("el correo %j da invalid_email", (email) =>
    visitante(async (s) => {
      expect(codigo(await reservar(s, { email }))).toBe("invalid_email");
    }));

  it("un correo en mayúsculas y con espacios alrededor se guarda en minúsculas y sin espacios", () =>
    visitante(async (s) => {
      expect(codigo(await reservar(s, { email: "  ANA@Example.COM  " }))).toBe("ok");
      expect((await paciente(s, "+526641234567"))[0].email).toBe("ana@example.com");
    }));

  it("sin correo se guarda vacío", () =>
    visitante(async (s) => {
      expect(codigo(await reservar(s, { email: "" }))).toBe("ok");
      expect((await paciente(s, "+526641234567"))[0].email).toBe("");
    }));

  describe("fecha de nacimiento (día de calendario del consultorio)", () => {
    it("acepta hoy, hace 120 años exactos y una fecha normal; rechaza mañana y 120 años + 1 día", () =>
      visitante(async (s) => {
        const hoy = await hoyLocal(s);
        const casos: [string, string][] = [
          [hoy, "ok"],
          [hace(hoy, 120), "ok"],
          ["1990-05-17", "ok"],
          [sumarDias(hoy, 1), "invalid_birth_date"],
          [hace(hoy, 120, -1), "invalid_birth_date"],
          [hace(hoy, 121), "invalid_birth_date"],
          ["1800-01-01", "invalid_birth_date"],
        ];
        for (const [dob, esperado] of casos) expect(codigo(await probar(s, { dob })), dob).toBe(esperado);
      }));

    it("una fecha nula da invalid_birth_date", () =>
      visitante(async (s) => {
        expect(codigo(await reservar(s, { dob: null }))).toBe("invalid_birth_date");
      }));

    it.each([TZ_B, "America/Cancun", "America/Monterrey"])(
      "en %s 'mañana' se decide con el día del consultorio, no con el día UTC",
      (zone) =>
        visitante(
          async (s) => {
            const local = await hoyLocal(s, zone);
            const utc = (await s.rows<{ d: string }>("select (now() at time zone 'UTC')::date::text as d"))[0].d;
            // Lo mismo, calculado con otra implementación (Intl) para no depender de SQL.
            const intl = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
            expect(local).toBe(intl);
            expect(codigo(await probar(s, { dob: local }))).toBe("ok");
            expect(codigo(await probar(s, { dob: sumarDias(local, 1) }))).toBe("invalid_birth_date");
            // El día UTC es válido solo si no es posterior al día local.
            expect(codigo(await probar(s, { dob: utc })), `UTC ${utc} local ${local}`).toBe(utc <= local ? "ok" : "invalid_birth_date");
          },
          async (s) => {
            await s.query("update public.clinics set time_zone = $1 where id = $2", [zone, B.clinic]);
          },
        ),
    );
  });

  it("el orden de los errores de datos es nombre, celular, correo, nacimiento", () =>
    visitante(async (s) => {
      const malo = { first: "A", phone: "+520123456789", email: "x", dob: "2999-01-01" };
      expect(codigo(await reservar(s, malo))).toBe("invalid_name");
      expect(codigo(await reservar(s, { ...malo, first: "Ana" }))).toBe("invalid_phone");
      expect(codigo(await reservar(s, { ...malo, first: "Ana", phone: "+528112345678" }))).toBe("invalid_email");
      expect(codigo(await reservar(s, { ...malo, first: "Ana", phone: "+528112345678", email: "" }))).toBe("invalid_birth_date");
    }));

  it("SQL y el dominio (parseBookingInput) coinciden en cada caso de datos", () =>
    visitante(async (s) => {
      const hoy = await hoyLocal(s);
      const base = { slug: B.slug, typeId: B_TYPE, startsAt: SLOT, firstName: "Ana", lastName: "López", birthDate: "1990-05-17", phone: "+528112345678", email: "", consent: "on" };
      const casos: { campo: "firstName" | "lastName" | "birthDate" | "phone" | "email"; valor: string; extra: string; sql: string }[] = [];
      for (const v of [...nombresValidos.map((n) => n[0]), ...nombresInvalidos]) casos.push({ campo: "firstName", valor: v, extra: "first", sql: "invalid_name" });
      for (const v of [...nombresValidos.map((n) => n[0]), ...nombresInvalidos]) casos.push({ campo: "lastName", valor: v, extra: "last", sql: "invalid_name" });
      // El dominio normaliza antes (acepta 10 dígitos o espacios); SQL recibe ya el formato E.164.
      for (const v of [...celularesValidos, "+520123456789", "+521111111111", "+52812345678", "+5281123456789"]) casos.push({ campo: "phone", valor: v, extra: "phone", sql: "invalid_phone" });
      for (const v of [...correosValidos, ...correosInvalidos]) casos.push({ campo: "email", valor: v, extra: "email", sql: "invalid_email" });
      for (const v of [hoy, hace(hoy, 120), hace(hoy, 120, -1), sumarDias(hoy, 1), "1990-05-17"]) { // fechas imposibles ("2001-02-30") ni llegan a la función: la base las rechaza al convertir el parámetro
        casos.push({ campo: "birthDate", valor: v, extra: "dob", sql: "invalid_birth_date" });
      }
      for (const c of casos) {
        const dominio = parseBookingInput({ ...base, [c.campo]: c.valor }, hoy);
        const sqlRes = codigo(await probar(s, { [c.extra]: c.valor }));
        const dominioOk = dominio.ok;
        // "ok" en SQL puede ser también un error posterior que no es de datos; aquí no hay ninguno.
        expect(sqlRes === "ok", `${c.campo}=${JSON.stringify(c.valor)} dominio=${JSON.stringify(dominio)} sql=${sqlRes}`).toBe(dominioOk);
        if (!dominioOk) expect(sqlRes).toBe(c.sql);
      }
    }));
});

/** Horario de la semilla (igual para los dos médicos de prueba, por omisión de la migración online_booking). */
const HORARIO: Record<string, [string, string][]> = {
  "1": [["09:00", "14:00"], ["16:00", "19:00"]], "2": [["09:00", "14:00"], ["16:00", "19:00"]], "3": [["09:00", "14:00"], ["16:00", "19:00"]],
  "4": [["09:00", "14:00"], ["16:00", "19:00"]], "5": [["09:00", "14:00"], ["16:00", "19:00"]], "6": [["09:00", "13:00"]],
};

describe.skipIf(!dbAvailable())("Horario: rejilla y bloques", () => {
  it.each([
    ["09:07", `${WINTER}T17:07:00Z`, "invalid_time"],
    ["09:00:30", `${WINTER}T17:00:30Z`, "invalid_time"],
    ["09:00:00.5", `${WINTER}T17:00:00.5Z`, "invalid_time"],
    ["09:15 con consulta de 30 min", `${WINTER}T17:15:00Z`, "invalid_time"],
    ["09:30 con consulta de 30 min", `${WINTER}T17:30:00Z`, "ok"],
    ["09:00", SLOT, "ok"],
    ["16:00 (segundo bloque)", `${sumarDias(WINTER, 1)}T00:00:00Z`, "ok"],
    ["14:00 (ya cerrado)", `${WINTER}T22:00:00Z`, "outside_hours"],
    ["13:45 (la consulta termina después del cierre)", `${WINTER}T21:45:00Z`, "outside_hours"],
    ["08:30 (antes de abrir)", `${WINTER}T16:30:00Z`, "outside_hours"],
    ["15:00 (entre bloques)", `${WINTER}T23:00:00Z`, "outside_hours"],
  ])("la hora %s da %s", (_n, startsAt, esperado) =>
    visitante(async (s) => {
      expect(codigo(await reservar(s, {}, startsAt))).toBe(esperado);
    }));

  it("con consulta de 15 minutos, 09:15 se acepta y 09:07 no", () =>
    visitante(
      async (s) => {
        expect(codigo(await reservar(s, {}, `${WINTER}T17:15:00Z`, B.slug, B_TYPE_15))).toBe("ok");
        expect(codigo(await reservar(s, { phone: "+526641234568" }, `${WINTER}T17:07:00Z`, B.slug, B_TYPE_15))).toBe("invalid_time");
      },
      async (s) => {
        await crearTipo15(s);
      },
    ));

  it("una hora con segundos da invalid_time aunque caiga fuera de horario", () =>
    visitante(async (s) => {
      expect(codigo(await reservar(s, {}, `${WINTER}T23:00:30Z`))).toBe("invalid_time");
    }));

  it("un horario rechazado no deja paciente, cita ni contador", () =>
    visitante(async (s) => {
      const antes = await huella(s);
      expect(codigo(await reservar(s, {}, `${WINTER}T17:07:00Z`))).toBe("invalid_time");
      expect(await huella(s)).toEqual(antes);
    }));

  /** Compara, minuto a minuto de 15 en 15, lo que acepta SQL con lo que muestra availableDays del widget. */
  async function compararConWidget(s: Session, dia: string, duracion: number, type: string, timeZone: string, schedule: Record<string, [string, string][]>) {
    const [{ iso }] = await s.rows<{ iso: string }>("select to_char(now() at time zone 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') as iso");
    const dias = availableDays({
      schedule,
      durationMinutes: duracion,
      busy: [],
      now: new Date(iso),
      noticeMinutes: 120,
      horizonDays: 2000,
      from: new Date(`${sumarDias(dia, -1)}T12:00:00Z`),
      days: 3,
      timeZone: timeZone as TimeZone,
    });
    const slots = new Set(dias.flatMap((d) => d.slots.map((x) => x.toISOString())));
    expect(slots.size).toBeGreaterThan(0);
    expect(duracion <= 15 ? 15 : 30).toBe(slotStep(duracion));
    const inicio = Date.parse(`${sumarDias(dia, -1)}T12:00:00Z`);
    const rechazadas: string[] = [];
    // Primero lo que el widget no ofrece (nada se escribe), luego lo que sí ofrece.
    for (let t = inicio; t < inicio + 48 * 3600_000; t += 15 * 60_000) {
      const iso = new Date(t).toISOString();
      if (slots.has(iso)) continue;
      const r = await probar(s, {}, iso, B.slug, type);
      if (r.ok) rechazadas.push(`SQL aceptó ${iso}, el widget no la ofrece`);
      else expect(["invalid_time", "outside_hours"], iso).toContain(r.message);
    }
    expect(rechazadas).toEqual([]);
    for (const iso of slots) {
      const r = await probar(s, {}, iso, B.slug, type);
      expect(codigo(r), `el widget ofrece ${iso}`).toBe("ok");
    }
  }

  it("un miércoles normal: SQL acepta exactamente las horas que ofrece el widget (consulta de 30 min)", () =>
    visitante(async (s) => {
      await compararConWidget(s, WINTER, 30, B_TYPE, TZ_B, HORARIO);
    }));

  it("un miércoles normal: SQL acepta exactamente las horas que ofrece el widget (consulta de 15 min)", () =>
    visitante(
      async (s) => {
        await compararConWidget(s, WINTER, 15, B_TYPE_15, TZ_B, HORARIO);
      },
      async (s) => {
        await crearTipo15(s);
      },
    ));

  it("el domingo del cambio de horario de primavera en Tijuana: SQL y el widget coinciden en la rejilla del reloj", () => {
    // Segundo domingo de marzo, al menos 10 días a futuro (en Tijuana el horario de verano sigue vigente).
    let domingo = "";
    for (let y = new Date().getUTCFullYear(); ; y++) {
      const d = new Date(Date.UTC(y, 2, 8));
      while (d.getUTCDay() !== 0) d.setUTCDate(d.getUTCDate() + 1);
      if (d.getTime() > Date.now() + 10 * 86_400_000) {
        domingo = d.toISOString().slice(0, 10);
        break;
      }
    }
    const schedule = { "0": [["00:00", "06:00"] as [string, string]] };
    return visitante(
      async (s) => {
        await compararConWidget(s, domingo, 30, B_TYPE, TZ_B, schedule);
        // 03:00 en verano (10:00Z) se acepta; 02:30 no existe; 03:15 queda fuera de la rejilla.
        expect(codigo(await reservar(s, { phone: "+526641239999" }, `${domingo}T10:15:00Z`))).toBe("invalid_time");
      },
      async (s) => {
        await s.query("update public.doctors set schedule = $1::jsonb where id = $2", [JSON.stringify(schedule), B.doctor]);
      },
    );
  });
});

describe.skipIf(!dbAvailable())("Topes por contacto", () => {
  it("tres reservas pendientes con el mismo correo y teléfonos distintos se aceptan; la cuarta da too_many_bookings", () =>
    visitante(async (s) => {
      const horas = mañana(WINTER);
      for (let n = 0; n < 3; n++) expect(codigo(await reservar(s, { phone: tel(n), email: "mismo@ejemplo.test" }, horas[n])), `reserva ${n + 1}`).toBe("ok");
      const antes = await huella(s);
      expect(codigo(await reservar(s, { phone: tel(3), email: "mismo@ejemplo.test" }, horas[3]))).toBe("too_many_bookings");
      expect(await huella(s)).toEqual(antes);
    }));

  it("el tope por correo no distingue mayúsculas", () =>
    visitante(async (s) => {
      const horas = mañana(WINTER);
      for (let n = 0; n < 3; n++) expect(codigo(await reservar(s, { phone: tel(n), email: "Mismo@Ejemplo.test" }, horas[n]))).toBe("ok");
      expect(codigo(await reservar(s, { phone: tel(3), email: "MISMO@ejemplo.TEST" }, horas[3]))).toBe("too_many_bookings");
    }));

  it("con el correo vacío no hay tope por correo (solo por teléfono)", () =>
    visitante(async (s) => {
      const horas = mañana(WINTER);
      for (let n = 0; n < 5; n++) expect(codigo(await reservar(s, { phone: tel(n), email: "" }, horas[n])), `reserva ${n + 1}`).toBe("ok");
    }));

  it("tres pendientes con el mismo teléfono (aunque cambie el nombre y el correo) se aceptan; la cuarta da too_many_bookings", () =>
    visitante(async (s) => {
      const horas = mañana(WINTER);
      const nombres = ["Ana", "Beto", "Carla", "Diego"];
      for (let n = 0; n < 3; n++) expect(codigo(await reservar(s, { first: nombres[n], email: `p${n}@ejemplo.test` }, horas[n]))).toBe("ok");
      expect(codigo(await reservar(s, { first: nombres[3], email: "p3@ejemplo.test" }, horas[3]))).toBe("too_many_bookings");
    }));

  it("una cita cancelada o pasada deja de contar como pendiente", () =>
    visitante(
      async (s) => {
        const horas = mañana(WINTER);
        // El dueño dejó 3 citas en línea del mismo teléfono: 1 cancelada, 1 pasada, 1 pendiente. Quedan 2 cupos.
        expect(codigo(await reservar(s, {}, horas[0]))).toBe("ok");
        expect(codigo(await reservar(s, {}, horas[1]))).toBe("ok");
        expect(codigo(await reservar(s, {}, horas[2]))).toBe("too_many_bookings");
      },
      async (s) => {
        await sembrarCitasEnLinea(s, "+526641234567", [
          { status: "cancelled", futura: true, creada: "1 hour" },
          { status: "completed", futura: false, creada: "1 hour" },
          { status: "scheduled", futura: true, creada: "1 hour" },
        ]);
      },
    ));

  it("el tope por teléfono es por médico: otro consultorio no cuenta", () =>
    visitante(
      async (s) => {
        expect(codigo(await reservar(s, {}, SLOT))).toBe("ok");
      },
      async (s) => {
        // 3 pendientes del mismo teléfono en el médico A (sin publicar): no afectan al médico B.
        await sembrarCitasEnLinea(
          s,
          "+526641234567",
          [0, 1, 2].map(() => ({ status: "scheduled", futura: true, creada: "1 hour" })),
          A.doctor,
          A_TYPE,
        );
      },
    ));

  it("cinco reservas del mismo teléfono en 24 h (dos canceladas) bloquean la sexta con too_many_recent_bookings", () =>
    visitante(
      async (s) => {
        const antes = await huella(s);
        expect(codigo(await reservar(s, {}, SLOT))).toBe("too_many_recent_bookings");
        expect(await huella(s)).toEqual(antes);
      },
      async (s) => {
        await sembrarCitasEnLinea(s, "+526641234567", [
          { status: "cancelled", futura: true, creada: "1 hour" },
          { status: "cancelled", futura: true, creada: "2 hours" },
          { status: "completed", futura: false, creada: "3 hours" },
          { status: "completed", futura: false, creada: "4 hours" },
          { status: "no_show", futura: false, creada: "23 hours" },
        ]);
      },
    ));

  it("una de las cinco creada hace 25 horas no cuenta: la reserva se acepta", () =>
    visitante(
      async (s) => {
        expect(codigo(await reservar(s, {}, SLOT))).toBe("ok");
      },
      async (s) => {
        await sembrarCitasEnLinea(s, "+526641234567", [
          { status: "cancelled", futura: true, creada: "1 hour" },
          { status: "cancelled", futura: true, creada: "2 hours" },
          { status: "completed", futura: false, creada: "3 hours" },
          { status: "completed", futura: false, creada: "4 hours" },
          { status: "no_show", futura: false, creada: "25 hours" },
        ]);
      },
    ));

  it("las citas que no vienen de la reserva en línea no cuentan para los topes", () =>
    visitante(
      async (s) => {
        expect(codigo(await reservar(s, {}, SLOT))).toBe("ok");
      },
      async (s) => {
        await sembrarCitasEnLinea(
          s,
          "+526641234567",
          [0, 1, 2, 3, 4, 5].map(() => ({ status: "scheduled", futura: true, creada: "1 hour" })),
          B.doctor,
          B_TYPE,
          "phone",
        );
      },
    ));
});

/** Como dueño: crea un paciente con ese teléfono y citas con el canal, estado y antigüedad indicados. */
async function sembrarCitasEnLinea(
  s: Session,
  phone: string,
  citas: { status: string; futura: boolean; creada: string }[],
  doctor: string = B.doctor,
  type: string = B_TYPE,
  channel = "marketplace",
) {
  const [{ id }] = await s.rows<{ id: string }>(
    `insert into public.patients (doctor_id, first_name, last_name, date_of_birth, email, phone)
     values ($1, 'Sembrado', 'Ficticio', '1985-01-01', '', $2) returning id`,
    [doctor, phone],
  );
  let n = 0;
  for (const c of citas) {
    n++;
    const inicio = c.futura ? `now() + interval '${60 + n * 2} days'` : `now() - interval '${60 + n * 2} days'`;
    await s.query(
      `insert into public.appointments (doctor_id, patient_id, consultation_type_id, starts_at, ends_at, status, channel, created_at)
       values ($1, $2, $3, ${inicio}, ${inicio} + interval '30 minutes', $4, $5, now() - $6::interval)`,
      [doctor, id, type, c.status, channel, c.creada],
    );
  }
}

describe.skipIf(!dbAvailable())("Contadores por médico (booking_doctor y booking_doctor_day)", () => {
  /** 20 horas distintas (dos miércoles). */
  const veinte = () => [...mañana(WINTER), ...mañana(sumarDias(WINTER, 7))];

  it("20 reservas en la hora se aceptan; la 21.ª da rate_limited con espera de 1 a 3600 s y no deja rastro", () =>
    visitante(async (s) => {
      const horas = veinte();
      for (let n = 0; n < 20; n++) expect(codigo(await reservar(s, { phone: tel(n), email: "" }, horas[n])), `reserva ${n + 1}`).toBe("ok");
      expect(await contador(s, "booking_doctor", B.doctor)).toBe(20);
      expect(await contador(s, "booking_doctor_day", B.doctor)).toBe(20);

      const antes = await huella(s);
      const r = await reservar(s, { phone: tel(20), email: "" }, mañana(sumarDias(WINTER, 14))[0]);
      expect(r.ok).toBe(false);
      if (!r.ok) {
        expect(r.message).toBe("rate_limited");
        const espera = Number(r.detail);
        expect(Number.isInteger(espera)).toBe(true);
        expect(espera).toBeGreaterThanOrEqual(1);
        expect(espera).toBeLessThanOrEqual(3600);
      }
      // El savepoint revirtió el aumento del contador: ni paciente, ni cita, ni golpe nuevo.
      expect(await huella(s)).toEqual(antes);
      expect(await contador(s, "booking_doctor", B.doctor)).toBe(20);
    }));

  it("el tope de un médico no afecta a otro", () =>
    visitante(
      async (s) => {
        expect(codigo(await reservar(s, { phone: tel(1) }, "2999-01-01T00:00:00Z"))).not.toBe("ok"); // fuera de horizonte: no gasta cupo
        expect(codigo(await reservar(s, { phone: tel(2) }, `${WINTER}T15:00:00Z`, A.slug, A_TYPE))).toBe("ok");
      },
      async (s) => {
        await s.query("update public.doctors set published = true");
        await s.query("insert into public.link_rate_limit (scope, entity_id, window_started_at, hits) values ('booking_doctor', $1, now(), 20)", [B.doctor]);
      },
    ));

  it("con 20 golpes en la hora la reserva da rate_limited y el contador no sube", () =>
    visitante(
      async (s) => {
        const r = await reservar(s, {}, SLOT);
        expect(codigo(r)).toBe("rate_limited");
        expect(await contador(s, "booking_doctor", B.doctor)).toBe(20);
        expect(await contador(s, "booking_doctor_day", B.doctor)).toBe(0);
        // Otro médico (publicado en la prueba) reserva con normalidad.
        expect(codigo(await reservar(s, { phone: tel(5) }, `${WINTER}T15:00:00Z`, A.slug, A_TYPE))).toBe("ok");
      },
      async (s) => {
        await s.query("update public.doctors set published = true");
        await s.query("insert into public.link_rate_limit (scope, entity_id, window_started_at, hits) values ('booking_doctor', $1, now(), 20)", [B.doctor]);
      },
    ));

  it("con 60 golpes en el día (booking_doctor_day) la reserva da rate_limited con espera de hasta un día", () =>
    visitante(
      async (s) => {
        const r = await reservar(s, {}, SLOT);
        expect(codigo(r)).toBe("rate_limited");
        if (!r.ok) {
          expect(Number(r.detail)).toBeGreaterThanOrEqual(1);
          expect(Number(r.detail)).toBeLessThanOrEqual(86400);
        }
        expect(await contador(s, "booking_doctor_day", B.doctor)).toBe(60);
        expect(await contador(s, "booking_doctor", B.doctor)).toBe(0);
      },
      async (s) => {
        await s.query("insert into public.link_rate_limit (scope, entity_id, window_started_at, hits) values ('booking_doctor_day', $1, now(), 60)", [B.doctor]);
      },
    ));

  it("pasada la ventana (hora y día) el contador se reinicia y la reserva se acepta", () =>
    visitante(
      async (s) => {
        expect(codigo(await reservar(s, {}, SLOT))).toBe("ok");
        expect(await contador(s, "booking_doctor", B.doctor)).toBe(1);
        expect(await contador(s, "booking_doctor_day", B.doctor)).toBe(1);
      },
      async (s) => {
        await s.query(
          `insert into public.link_rate_limit (scope, entity_id, window_started_at, hits) values
             ('booking_doctor', $1, now() - interval '61 minutes', 20), ('booking_doctor_day', $1, now() - interval '25 hours', 60)`,
          [B.doctor],
        );
      },
    ));

  it("las reservas que fallan por datos, horario, marca o choque no suben ningún contador", () =>
    visitante(async (s) => {
      expect(codigo(await reservar(s, {}, SLOT))).toBe("ok");
      const base = await huella(s);
      expect(base.hits).toBe("2"); // booking_doctor + booking_doctor_day
      expect(codigo(await reservar(s, { phone: tel(1) }))).toBe("slot_taken");
      expect(codigo(await reservar(s, { phone: tel(2), first: "A" }, `${WINTER}T17:30:00Z`))).toBe("invalid_name");
      expect(codigo(await reservar(s, { phone: tel(3), stamp: "basura" }, `${WINTER}T17:30:00Z`))).toBe("form_expired");
      expect(codigo(await reservar(s, { phone: tel(4) }, `${WINTER}T17:07:00Z`))).toBe("invalid_time");
      expect(codigo(await reservar(s, { phone: tel(5) }, `${WINTER}T23:00:00Z`))).toBe("outside_hours");
      expect(codigo(await reservar(s, { phone: tel(6), consent: false }, `${WINTER}T17:30:00Z`))).toBe("consent_required");
      expect((await huella(s)).hits).toBe("2");
    }));

  it("una marca demasiado reciente (too_fast) no sube ningún contador", () => {
    let reciente = "";
    return visitante(
      async (s) => {
        expect(codigo(await reservar(s, { stamp: reciente }))).toBe("too_fast");
        expect((await huella(s)).hits).toBe("0");
      },
      async (s) => {
        reciente = (await s.rows<{ m: string }>("select public.booking_form_stamp_for($1, now() - interval '1 second') as m", [B.doctor]))[0].m;
      },
    );
  });

  it("los topes por contacto (too_many_bookings) tampoco suben contadores", () =>
    visitante(async (s) => {
      const horas = mañana(WINTER);
      for (let n = 0; n < 3; n++) expect(codigo(await reservar(s, {}, horas[n]))).toBe("ok");
      expect((await huella(s)).hits).toBe("6");
      expect(codigo(await reservar(s, {}, horas[3]))).toBe("too_many_bookings");
      expect((await huella(s)).hits).toBe("6");
    }));

  it("link_rate_limit acepta los dos alcances nuevos y rechaza otros", () =>
    asOwner(async (s) => {
      for (const scope of ["booking_doctor", "booking_doctor_day"]) {
        await s.query("insert into public.link_rate_limit values ($1, $2, now(), 1)", [scope, B.doctor]);
      }
      expect(await errorOf(s, "insert into public.link_rate_limit values ('booking_doctor_week', $1, now(), 1)", [B.doctor])).toMatch(/check/);
    }));

  it("link_rate_limit_take: 20 por hora y 60 por día, y rechaza alcances y entidades inválidos", () =>
    asOwner(async (s) => {
      for (let n = 1; n <= 20; n++) expect((await s.rows<{ w: number }>("select public.link_rate_limit_take('booking_doctor', $1) as w", [A.doctor]))[0].w).toBe(0);
      expect((await s.rows<{ w: number }>("select public.link_rate_limit_take('booking_doctor', $1) as w", [A.doctor]))[0].w).toBeGreaterThan(0);
      for (let n = 1; n <= 60; n++) expect((await s.rows<{ w: number }>("select public.link_rate_limit_take('booking_doctor_day', $1) as w", [A.doctor]))[0].w).toBe(0);
      expect((await s.rows<{ w: number }>("select public.link_rate_limit_take('booking_doctor_day', $1) as w", [A.doctor]))[0].w).toBeGreaterThan(0);
      expect(await errorOf(s, "select public.link_rate_limit_take('booking_doctor_semana', $1)", [A.doctor])).toMatch(/invalid_scope/);
      expect(await errorOf(s, "select public.link_rate_limit_take('booking_doctor', null)")).toMatch(/invalid_entity/);
    }));

  it("la purga borra solo filas de más de 2 días, también de los alcances nuevos", () =>
    asOwner(async (s) => {
      await s.query("delete from public.link_rate_limit");
      await s.query(
        `insert into public.link_rate_limit (scope, entity_id, window_started_at, hits) values
           ('booking_doctor', $1, now() - interval '30 hours', 5),
           ('booking_doctor_day', $1, now() - interval '3 days', 5),
           ('booking_doctor', $2, now() - interval '3 days', 5),
           ('booking_doctor_day', $2, now() - interval '47 hours', 5)`,
        [A.doctor, B.doctor],
      );
      const [{ n }] = await s.rows<{ n: number }>("select public.purge_link_rate_limit(1000) as n");
      expect(n).toBe(2);
      const quedan = await s.rows<{ scope: string; entity_id: string }>("select scope, entity_id from public.link_rate_limit order by scope, entity_id");
      expect(quedan).toEqual([
        { scope: "booking_doctor", entity_id: A.doctor },
        { scope: "booking_doctor_day", entity_id: B.doctor },
      ]);
    }));
});

describe.skipIf(!dbAvailable())("Catálogo: funciones, tabla e índice de la migración", () => {
  const firma11 = "public.book_appointment(text, uuid, timestamptz, text, text, date, text, text, boolean, text, text)";

  it("solo existe book_appointment de 11 parámetros: la de 9 y la de 10 ya no existen", () =>
    asOwner(async (s) => {
      const filas = await s.rows<{ n: number }>("select pronargs::int as n from pg_proc where proname = 'book_appointment' and pronamespace = 'public'::regnamespace");
      expect(filas).toEqual([{ n: 11 }]);
      expect(await errorOf(s, "select 'public.book_appointment(text, uuid, timestamptz, text, text, date, text, text, boolean)'::regprocedure")).toMatch(/does not exist/);
      expect(await errorOf(s, "select 'public.book_appointment(text, uuid, timestamptz, text, text, date, text, text, boolean, text)'::regprocedure")).toMatch(/does not exist/);
    }));

  it("book_appointment es security definer, con search_path vacío y ejecutable por anon y authenticated, no por public ni service_role", () =>
    asOwner(async (s) => {
      const [f] = await s.rows<{ sec: boolean; cfg: string[]; a: boolean; b: boolean; sr: boolean; pub: boolean; v: string }>(
        `select prosecdef as sec, proconfig as cfg,
                has_function_privilege('anon', $1, 'execute') as a,
                has_function_privilege('authenticated', $1, 'execute') as b,
                has_function_privilege('service_role', $1, 'execute') as sr,
                coalesce(proacl::text like '%,=X/%' or proacl::text like '{=X/%', false) as pub,
                provolatile::text as v
         from pg_proc where oid = $1::regprocedure`,
        [firma11],
      );
      expect(f.sec).toBe(true);
      expect(f.cfg).toContain('search_path=""');
      expect(f.cfg).toContain("medicos.access_origin=public_booking");
      expect({ anon: f.a, authenticated: f.b, service_role: f.sr, public: f.pub }).toEqual({ anon: true, authenticated: true, service_role: false, public: false });
      expect(f.v).toBe("v");
    }));

  it("booking_form_stamp es security definer con search_path vacío y ejecutable por anon y authenticated", () =>
    asOwner(async (s) => {
      const [f] = await s.rows<{ sec: boolean; cfg: string[]; a: boolean; b: boolean; sr: boolean }>(
        `select prosecdef as sec, proconfig as cfg,
                has_function_privilege('anon', oid, 'execute') as a,
                has_function_privilege('authenticated', oid, 'execute') as b,
                has_function_privilege('service_role', oid, 'execute') as sr
         from pg_proc where proname = 'booking_form_stamp' and pronamespace = 'public'::regnamespace`,
      );
      expect(f.sec).toBe(true);
      expect(f.cfg).toContain('search_path=""');
      expect({ anon: f.a, authenticated: f.b, service_role: f.sr }).toEqual({ anon: true, authenticated: true, service_role: false });
    }));

  it.each([
    "public.booking_stamp_mac(text)",
    "public.booking_form_stamp_for(uuid, timestamptz)",
    "public.booking_form_stamp_check(uuid, text)",
    "public.link_rate_limit_take(text, uuid)",
    "public.purge_link_rate_limit(integer)",
  ])("la función interna %s no es ejecutable por anon, authenticated ni service_role, y tiene search_path vacío", (firma) =>
    asOwner(async (s) => {
      const [f] = await s.rows<{ a: boolean; b: boolean; c: boolean; cfg: string[] }>(
        `select has_function_privilege('anon', $1, 'execute') as a, has_function_privilege('authenticated', $1, 'execute') as b,
                has_function_privilege('service_role', $1, 'execute') as c, proconfig as cfg
         from pg_proc where oid = $1::regprocedure`,
        [firma],
      );
      expect({ anon: f.a, authenticated: f.b, service_role: f.c }).toEqual({ anon: false, authenticated: false, service_role: false });
      expect(f.cfg).toContain('search_path=""');
    }));

  it("las funciones de la marca no son security definer salvo la pública (no pueden leer el secreto aunque alguien las exponga)", () =>
    asOwner(async (s) => {
      const filas = await s.rows<{ proname: string; sec: boolean }>(
        `select proname, prosecdef as sec from pg_proc
         where pronamespace = 'public'::regnamespace and proname in ('booking_stamp_mac', 'booking_form_stamp_for', 'booking_form_stamp_check', 'booking_form_stamp')
         order by proname`,
      );
      expect(filas).toEqual([
        { proname: "booking_form_stamp", sec: true },
        { proname: "booking_form_stamp_check", sec: false },
        { proname: "booking_form_stamp_for", sec: false },
        { proname: "booking_stamp_mac", sec: false },
      ]);
    }));

  it("anon no puede llamar directamente a las funciones internas de la marca para fabricar una marca válida", () =>
    asAnon(async (s) => {
      expect(await errorOf(s, "select public.booking_form_stamp_for($1, now() - interval '1 minute')", [B.doctor])).toMatch(/permission denied/);
      expect(await errorOf(s, "select public.link_rate_limit_take('booking_doctor', $1)", [B.doctor])).toMatch(/permission denied/);
    }));

  it("existe el índice parcial de reservas en línea recientes por médico", () =>
    asOwner(async (s) => {
      const [i] = await s.rows<{ def: string }>("select indexdef as def from pg_indexes where indexname = 'appointments_marketplace_created_idx'");
      expect(i.def).toMatch(/\(doctor_id, created_at\)/);
      expect(i.def).toMatch(/channel = 'marketplace'/);
    }));
});

describe.skipIf(!dbAvailable())("Reserva pública: unión con un paciente existente (nombre exacto, sin modificar la ficha)", () => {
  const EXISTENTE = "b0000000-0000-4000-8000-000000000004"; // Paciente / Uno Beta / 1975-03-21 / +526641111111
  const mismoContacto = { last: "Uno Beta", dob: "1975-03-21", phone: "+526641111111", email: "otro@ejemplo.test" };
  const HORA2 = `${WINTER}T17:30:00Z`;

  const fichas = async (s: Session) => {
    await s.query("reset role");
    const filas = await s.rows<Record<string, unknown>>("select * from public.patients where doctor_id = $1 order by id", [B.doctor]);
    await s.query("set local role anon");
    return filas;
  };
  const vista = async (s: Session, token: string) =>
    (await s.rows<{ v: { patientFirstName: string } }>("select public.booking_view($1) as v", [token]))[0].v;
  const citaDe = async (s: Session, token: string) => {
    await s.query("reset role");
    const [c] = await s.rows<{ patient_id: string }>("select patient_id from public.appointments where booking_token = $1", [token]);
    await s.query("set local role anon");
    return c.patient_id;
  };

  it("mismo celular y nacimiento pero nombre con otras mayúsculas: crea un paciente nuevo y la vista devuelve el nombre tal como se envió", () =>
    visitante(async (s) => {
      const antes = await fichas(s);
      const r = await reservar(s, { ...mismoContacto, first: "PACIENTE" });
      expect(codigo(r)).toBe("ok");
      const token = (r as Extract<Reserva, { ok: true }>).res.rows[0].token as string;
      const despues = await fichas(s);
      expect(despues).toHaveLength(antes.length + 1);
      expect(await citaDe(s, token)).not.toBe(EXISTENTE);
      expect((await vista(s, token)).patientFirstName).toBe("PACIENTE");
      // La ficha existente queda intacta.
      expect(despues.find((f) => f.id === EXISTENTE)).toEqual(antes.find((f) => f.id === EXISTENTE));
    }));

  it("mismo nombre exacto: se une al paciente existente y no modifica ninguno de sus campos", () =>
    visitante(async (s) => {
      const antes = await fichas(s);
      const r = await reservar(s, { ...mismoContacto, first: "Paciente", last: "Otro Apellido" });
      expect(codigo(r)).toBe("ok");
      const token = (r as Extract<Reserva, { ok: true }>).res.rows[0].token as string;
      expect(await citaDe(s, token)).toBe(EXISTENTE);
      expect(await fichas(s)).toEqual(antes);
    }));

  it("dos reservas con el mismo nombre exacto comparten paciente; con otras mayúsculas, no", () =>
    visitante(async (s) => {
      const t1 = ((await reservar(s, { ...mismoContacto, first: "Lucía", last: "Ramírez" }, SLOT)) as Extract<Reserva, { ok: true }>).res.rows[0].token as string;
      const t2 = ((await reservar(s, { ...mismoContacto, first: "Lucía", last: "Ramírez" }, HORA2)) as Extract<Reserva, { ok: true }>).res.rows[0].token as string;
      expect(await citaDe(s, t1)).toBe(await citaDe(s, t2));
      const t3 = ((await reservar(s, { ...mismoContacto, first: "LUCÍA", last: "Ramírez" }, `${WINTER}T18:00:00Z`)) as Extract<Reserva, { ok: true }>).res.rows[0].token as string;
      expect(await citaDe(s, t3)).not.toBe(await citaDe(s, t1));
    }));
});
