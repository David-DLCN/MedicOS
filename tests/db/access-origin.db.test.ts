import { afterAll, describe, expect, it } from "vitest";
import { Client, type QueryResult } from "pg";
import { inject } from "vitest";
import { PRIVACY_NOTICE_VERSION } from "../../src/lib/domain/privacy";
import { A, B, asOwner, bookingArgs, closePool, dbAvailable, futureWednesday, widenBookingHorizon, type Session } from "./helpers";

afterAll(closePool);

// T-037: la etiqueta de origen de la bitácora (`medicos.access_origin`) se fija con
// set_config(..., true) dentro de cada función y se restaura al salir (1407ecc).
//   R1 · ninguna función guarda `medicos.*` en su cabecera (proconfig): Supabase no lo permite.
//   C1 · tras cada función, en cada salida, el valor de la sesión vuelve al previo.
//   C2 · tras un error capturado (savepoint o bloque exception del llamador), vuelve al previo.
//   C3 · la bitácora registra el origen correcto por camino, con y sin valor previo, y lo que
//        se escribe después en la misma transacción ya no lleva la etiqueta de la función.
// Solo datos ficticios (la semilla de tests/db/seed.sql y fichas inventadas).

const A_PATIENT = "a0000000-0000-4000-8000-000000000004";
const B_PATIENT = "b0000000-0000-4000-8000-000000000004";
const B_PATIENT_2 = "b0000000-0000-4000-8000-000000000104";
const B_APPT_DONE = "b0000000-0000-4000-8000-000000000005"; // completada, enlace B_TOKEN
const B_TOKEN = "b0000000-0000-4000-8000-0000000000f5";
const B_TYPE = "b0000000-0000-4000-8000-000000000003";
const SLOT = `${futureWednesday(0)}T17:00:00Z`; // 09:00 en Tijuana, invierno
const SLOT_CANCELLED = `${futureWednesday(0)}T18:00:00Z`;
const SLOT_SCHEDULED = `${futureWednesday(0)}T19:00:00Z`;
const TOKEN_CANCELLED = "b0000000-0000-4000-8000-0000000003f1";
const TOKEN_SCHEDULED = "b0000000-0000-4000-8000-0000000003f2";
const ORIGIN = "medicos.access_origin";

type Rol = "anon" | "authenticated";
/** Valor de la etiqueta antes de llamar: `null` = nunca puesto en la conexión. */
type Previo = { nombre: string; valor: string | null };
type Linea = { entity: string; action: string; origin: string };

type Ctx = {
  s: Session;
  rol: Rol;
  /** Valor actual de la etiqueta en la sesión (null si nunca se definió). */
  origen: () => Promise<string | null>;
  /** Líneas de bitácora creadas desde que empezó la prueba (se leen como dueño). */
  lineas: () => Promise<Linea[]>;
  /** Escribe directo (como dueño, mismos claims) y devuelve el origen que le puso el trigger. */
  origenPosterior: () => Promise<string>;
};

/**
 * Corre `fn` en una CONEXIÓN NUEVA (para que "nunca puesto" sea de verdad nunca puesto),
 * dentro de una transacción que siempre se revierte. `prepare` corre como dueño; luego se fija
 * el valor previo (local a la transacción, como lo haría PostgREST) y se cambia de rol.
 */
async function sesion(rol: Rol, previo: Previo, fn: (c: Ctx) => Promise<void>, prepare?: (s: Session) => Promise<void>) {
  const conn = inject("db");
  if (!conn) throw new Error("Sin base de datos de pruebas");
  const client = new Client(conn);
  await client.connect();
  let n = 0;
  const s: Session = {
    query: client.query.bind(client) as Session["query"],
    try: async (sql, params) => {
      const sp = `sp_${n++}`;
      await client.query(`savepoint ${sp}`);
      try {
        const res: QueryResult = await client.query(sql, params as unknown[]);
        await client.query(`release savepoint ${sp}`);
        return { ok: true, res };
      } catch (e) {
        await client.query(`rollback to savepoint ${sp}`);
        const err = e as { code?: string; message: string; detail?: string };
        return { ok: false, code: err.code, message: err.message, detail: err.detail };
      }
    },
    rows: async <R = Record<string, unknown>>(sql: string, params?: unknown[]) =>
      (await client.query(sql, params as unknown[])).rows as R[],
  };
  const comoDueno = async <T>(f: () => Promise<T>): Promise<T> => {
    await client.query("reset role");
    try {
      return await f();
    } finally {
      await client.query(`set local role ${rol}`);
    }
  };
  try {
    await client.query("begin");
    await client.query(
      `select set_config('medicos_test.stamps', jsonb_build_object(
         $1::text, public.booking_form_stamp_for($2::uuid, now() - interval '1 minute'),
         $3::text, public.booking_form_stamp_for($4::uuid, now() - interval '1 minute'))::text, true)`,
      [A.slug, A.doctor, B.slug, B.doctor],
    );
    // La conexión es nueva: la etiqueta no puede existir todavía.
    const [{ v: inicial }] = (await client.query("select current_setting($1, true) as v", [ORIGIN])).rows as { v: string | null }[];
    expect(inicial).toBeNull();
    if (prepare) await prepare(s);
    const [{ m: base }] = (await client.query("select coalesce(max(id), 0)::text as m from public.access_log")).rows as { m: string }[];
    if (previo.valor !== null) await client.query("select set_config($1, $2, true)", [ORIGIN, previo.valor]);
    await client.query(`set local role ${rol}`);
    const claims = rol === "authenticated" ? { sub: A.user, role: "authenticated" } : { role: "anon" };
    await client.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(claims)]);
    await fn({
      s,
      rol,
      origen: async () => ((await client.query("select current_setting($1, true) as v", [ORIGIN])).rows[0] as { v: string | null }).v,
      lineas: () =>
        comoDueno(async () =>
          (
            await client.query(
              "select entity, action, origin from public.access_log where id > $1 order by id",
              [base],
            )
          ).rows as Linea[],
        ),
      origenPosterior: () =>
        comoDueno(async () => {
          const nombre = `Posterior ${n++}`;
          await client.query("update public.patients set last_name = $1 where id = $2", [nombre, B_PATIENT_2]);
          const r = await client.query(
            "select origin from public.access_log where id > $1 and entity = 'patient' and entity_id = $2 and action = 'update' order by id desc limit 1",
            [base, B_PATIENT_2],
          );
          return (r.rows[0] as { origin: string }).origin;
        }),
    });
  } finally {
    await client.query("rollback").catch(() => undefined);
    await client.end().catch(() => undefined);
  }
}

/**
 * Lo que debe leer la sesión tras la función. Si nunca se puso, Postgres deja definida la
 * variable (vacía) al primer set_config, aun después de revertir: '' y NULL son el mismo
 * "sin origen" para el trigger (nullif(..., '')), así que en ese caso se aceptan los dos.
 */
function expectRestaurado(actual: string | null, previo: Previo) {
  if (previo.valor === null) expect([null, ""]).toContain(actual);
  else expect(actual).toBe(previo.valor);
}

/** Origen que el trigger pone a una escritura directa con ese valor previo (sin función de por medio). */
const origenPorOmision = (previo: Previo, rol: Rol) => (previo.valor ? previo.valor : rol === "anon" ? "system" : "app");

const PREVIOS_BASE: Previo[] = [
  { nombre: "nunca puesto", valor: null },
  { nombre: "vacío ('')", valor: "" },
  { nombre: "otro origen ('system')", valor: "system" },
];

// ---------------------------------------------------------------------------
// Casos: cada salida de cada función que fija la etiqueta
// ---------------------------------------------------------------------------

type Caso = {
  nombre: string;
  rol: Rol;
  /** Origen que debe llevar todo lo que escriba la función. */
  origen: "public_booking" | "booking_link" | "app";
  /** Otro origen distinto del de la función, para probar que no se mezcla con el previo. */
  otro: string;
  prepare?: (s: Session) => Promise<void>;
  /** Llama a la función (cada llamada debe restaurar; `entre` se ejecuta tras cada una). */
  llamar: (s: Session, entre: () => Promise<void>) => Promise<void>;
  /** Entidades y acciones que debe dejar en la bitácora, en orden. */
  bitacora: [string, string][];
};

const insertarCitaB = (id: string, token: string, inicio: string, status: string) => async (s: Session) => {
  await widenBookingHorizon(s);
  const fin = new Date(new Date(inicio).getTime() + 30 * 60_000).toISOString();
  await s.query(
    `insert into public.appointments (id, doctor_id, patient_id, consultation_type_id, starts_at, ends_at, status, channel, booking_token)
     values ($1, $2, $3, $4, $5, $6, $7, 'marketplace', $8)`,
    [id, B.doctor, B_PATIENT, B_TYPE, inicio, fin, status, token],
  );
};

const una = async <T>(s: Session, sql: string, params: unknown[] = []) => {
  const r = await s.try(sql, params);
  if (!r.ok) throw new Error(`${sql}: ${r.message}`);
  return r.res.rows[0] as T;
};

/** Juego de ejemplo mínimo (ficha, cita, cobro pagado y factura) con un tipo sembrado de A. */
const juegoEjemplo = (ficha: Record<string, unknown> = {}) => {
  const hace = (dias: number) => new Date(Date.now() - dias * 86_400_000).toISOString();
  return {
    patients: [
      {
        key: "ejemplo-1",
        first_name: "Lucía",
        last_name: "Ejemplo Ficticio",
        date_of_birth: "1988-02-14",
        email: "lucia@example.com",
        phone: "+52 81 0000 0001",
        created_at: hace(30),
        ...ficha,
      },
    ],
    appointments: [
      {
        key: "cita-1", patient_key: "ejemplo-1", consultation_type: "Consulta A general",
        starts_at: hace(10), ends_at: new Date(Date.parse(hace(10)) + 1_800_000).toISOString(),
        status: "completed", modality: "in_person", channel: "phone",
      },
    ],
    transactions: [
      { key: "cobro-1", appointment_key: "cita-1", amount: 90000, status: "paid", method: "card", created_at: hace(10), settled_at: hace(10) },
    ],
    invoices: [
      {
        key: "factura-1", transaction_key: "cobro-1", folio: "A-1001", uuid: "0123ABCD-0123-4567-89AB-0123456789AB",
        issued_at: hace(9), receiver_rfc: "DEMO880214XX1", receiver_name: "LUCÍA EJEMPLO FICTICIO",
        receiver_tax_regime: "605", receiver_postal_code: "64000", receiver_cfdi_use: "D01",
        receiver_email: "lucia@example.com", subtotal_amount: 90000, isr_withheld: 0,
      },
    ],
  };
};
const LOAD_SAMPLE = "select * from public.load_sample_data($1::jsonb)";

const CREATE_PATIENT = "select * from public.create_patient($1, $2, $3::date, $4, $5, $6::uuid[])";

const CASOS: Caso[] = [
  {
    nombre: "book_appointment (reserva creada)",
    rol: "anon",
    origen: "public_booking",
    otro: "app",
    prepare: widenBookingHorizon,
    llamar: async (s, entre) => {
      const { sql, params } = bookingArgs(B.slug, B_TYPE, SLOT);
      const r = await una<{ token: string | null }>(s, sql, params);
      expect(r.token).toBeTruthy();
      await entre();
    },
    bitacora: [
      ["patient", "create"],
      ["appointment", "create"],
      ["consent", "create"],
    ],
  },
  {
    nombre: "cancel_booking → not_found",
    rol: "anon",
    origen: "booking_link",
    otro: "app",
    llamar: async (s, entre) => {
      expect((await una<{ r: string }>(s, "select public.cancel_booking(gen_random_uuid()) as r")).r).toBe("not_found");
      await entre();
    },
    bitacora: [],
  },
  {
    nombre: "cancel_booking → already_cancelled",
    rol: "anon",
    origen: "booking_link",
    otro: "app",
    prepare: insertarCitaB("b0000000-0000-4000-8000-000000000301", TOKEN_CANCELLED, SLOT_CANCELLED, "cancelled"),
    llamar: async (s, entre) => {
      expect((await una<{ r: string }>(s, "select public.cancel_booking($1) as r", [TOKEN_CANCELLED])).r).toBe("already_cancelled");
      await entre();
    },
    bitacora: [],
  },
  {
    nombre: "cancel_booking → too_late",
    rol: "anon",
    origen: "booking_link",
    otro: "app",
    llamar: async (s, entre) => {
      expect((await una<{ r: string }>(s, "select public.cancel_booking($1) as r", [B_TOKEN])).r).toBe("too_late");
      await entre();
    },
    bitacora: [],
  },
  {
    nombre: "cancel_booking → cancelled",
    rol: "anon",
    origen: "booking_link",
    otro: "app",
    prepare: insertarCitaB("b0000000-0000-4000-8000-000000000302", TOKEN_SCHEDULED, SLOT_SCHEDULED, "scheduled"),
    llamar: async (s, entre) => {
      expect((await una<{ r: string }>(s, "select public.cancel_booking($1) as r", [TOKEN_SCHEDULED])).r).toBe("cancelled");
      await entre();
    },
    bitacora: [["appointment", "update"]],
  },
  {
    nombre: "create_patient → created",
    rol: "authenticated",
    origen: "app",
    otro: "public_booking",
    llamar: async (s, entre) => {
      const r = await s.try(CREATE_PATIENT, ["Lucía", "Ramírez Ficticia", "1988-02-14", "+528155550101", "lucia@ejemplo.test", []]);
      if (!r.ok) throw new Error(r.message);
      expect(r.res.rows.map((x) => x.outcome)).toEqual(["created"]);
      await entre();
    },
    bitacora: [["patient", "create"]],
  },
  {
    nombre: "create_patient → duplicate (coincidencias, sin escribir)",
    rol: "authenticated",
    origen: "app",
    otro: "public_booking",
    llamar: async (s, entre) => {
      // Misma fecha de nacimiento y celular que una ficha ficticia de la semilla.
      const r = await s.try(CREATE_PATIENT, ["Otra", "Persona Ficticia", "1980-05-10", "+528111111111", "", []]);
      if (!r.ok) throw new Error(r.message);
      expect(r.res.rows.length).toBeGreaterThan(0);
      expect(r.res.rows.every((x) => x.outcome === "duplicate")).toBe(true);
      await entre();
    },
    bitacora: [],
  },
  {
    nombre: "privacy_consent_revoke → revocación nueva",
    rol: "authenticated",
    origen: "app",
    otro: "public_booking",
    llamar: async (s, entre) => {
      const r = await una<{ id: string | null }>(s, "select public.privacy_consent_revoke($1::uuid, $2::text) as id", [A_PATIENT, PRIVACY_NOTICE_VERSION]);
      expect(r.id).toBeTruthy();
      await entre();
    },
    bitacora: [["consent", "create"]],
  },
  {
    nombre: "privacy_consent_revoke → ya revocado (idempotente, sin escribir)",
    rol: "authenticated",
    origen: "app",
    otro: "public_booking",
    llamar: async (s, entre) => {
      const sql = "select public.privacy_consent_revoke($1::uuid, $2::text) as id";
      const r1 = await una<{ id: string }>(s, sql, [A_PATIENT, PRIVACY_NOTICE_VERSION]);
      await entre();
      // Segunda llamada: sale por el return temprano (ya revocado), sin escribir.
      const r2 = await una<{ id: string }>(s, sql, [A_PATIENT, PRIVACY_NOTICE_VERSION]);
      expect(r2.id).toBe(r1.id);
      await entre();
    },
    bitacora: [["consent", "create"]],
  },
  {
    nombre: "load_sample_data (juego de ejemplo)",
    rol: "authenticated",
    origen: "app",
    otro: "public_booking",
    prepare: async (s) => {
      await s.query("delete from public.patients where doctor_id = $1", [A.doctor]);
    },
    llamar: async (s, entre) => {
      const r = await s.try(LOAD_SAMPLE, [JSON.stringify(juegoEjemplo())]);
      if (!r.ok) throw new Error(r.message);
      expect(r.res.rows).toEqual([{ patients: 1, appointments: 1, transactions: 1, invoices: 1 }]);
      await entre();
    },
    bitacora: [
      ["patient", "create"],
      ["appointment", "create"],
      ["transaction", "create"],
      ["invoice", "create"],
    ],
  },
];

const previosDe = (c: { otro: string }): Previo[] => [...PREVIOS_BASE, { nombre: `otro origen ('${c.otro}')`, valor: c.otro }];
const matriz = <T extends { nombre: string; otro: string }>(casos: T[]) =>
  casos.flatMap((c) => previosDe(c).map((p) => [c.nombre, p.nombre, c, p] as const));

// ---------------------------------------------------------------------------
// R1 · sin `SET medicos.*` en la cabecera de ninguna función
// ---------------------------------------------------------------------------

const R1_SQL = `
  select n.nspname || '.' || p.proname as fn, cfg
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  cross join lateral unnest(p.proconfig) as cfg
  where n.nspname not in ('pg_catalog', 'information_schema')
    and n.nspname not like 'pg\\_toast%'
    and n.nspname not like 'pg\\_temp%'
    and lower(cfg) like 'medicos.%'
  order by 1`;

describe.skipIf(!dbAvailable())("R1 · ninguna función fija medicos.* en su cabecera (proconfig)", () => {
  it("el catálogo no tiene entradas medicos.* en proconfig fuera de los esquemas del sistema", () =>
    asOwner(async (s) => {
      expect(await s.rows(R1_SQL)).toEqual([]);
    }));

  it("la consulta sí lee proconfig: las funciones que fijan el origen tienen su search_path ahí", () =>
    asOwner(async (s) => {
      const filas = await s.rows<{ proname: string; cfg: string[] }>(
        `select proname, proconfig as cfg from pg_proc
         where pronamespace = 'public'::regnamespace
           and proname in ('book_appointment', 'cancel_booking', 'create_patient', 'privacy_consent_revoke', 'load_sample_data')
         order by proname`,
      );
      expect(filas.map((f) => f.proname)).toEqual(["book_appointment", "cancel_booking", "create_patient", "load_sample_data", "privacy_consent_revoke"]);
      for (const f of filas) expect(f.cfg, f.proname).toEqual(['search_path=""']);
    }));

  it("detecta la cláusula si vuelve (función de prueba dentro de la transacción que se revierte)", () =>
    asOwner(async (s) => {
      await s.query(
        `create function public.t037_probe() returns void language sql set medicos.access_origin = 'app' as 'select null'`,
      );
      expect(await s.rows(R1_SQL)).toEqual([{ fn: "public.t037_probe", cfg: "medicos.access_origin=app" }]);
    }));
});

// ---------------------------------------------------------------------------
// C1 · cada salida restaura el valor previo
// ---------------------------------------------------------------------------

describe.skipIf(!dbAvailable())("C1 · tras cada salida, la sesión vuelve al valor previo de medicos.access_origin", () => {
  it.each(matriz(CASOS))("%s · previo %s", (_c, _p, caso, previo) =>
    sesion(
      caso.rol,
      previo,
      async ({ s, origen }) => {
        let llamadas = 0;
        await caso.llamar(s, async () => {
          llamadas++;
          expectRestaurado(await origen(), previo);
        });
        expect(llamadas).toBeGreaterThan(0);
      },
      caso.prepare,
    ),
  );
});

// ---------------------------------------------------------------------------
// C2 · un error capturado no deja la etiqueta puesta
// ---------------------------------------------------------------------------

type CasoError = {
  nombre: string;
  rol: Rol;
  otro: string;
  prepare?: (s: Session) => Promise<void>;
  sql: string;
  params: () => unknown[];
  error: RegExp;
};

const ERRORES: CasoError[] = [
  {
    nombre: "book_appointment → consent_required",
    rol: "anon",
    otro: "app",
    prepare: widenBookingHorizon,
    sql: bookingArgs(B.slug, B_TYPE, SLOT, { consent: false }).sql,
    params: () => bookingArgs(B.slug, B_TYPE, SLOT, { consent: false }).params,
    error: /consent_required/,
  },
  {
    nombre: "book_appointment → invalid_name (tras validar marca y médico)",
    rol: "anon",
    otro: "app",
    prepare: widenBookingHorizon,
    sql: bookingArgs(B.slug, B_TYPE, SLOT, { first: "1234" }).sql,
    params: () => bookingArgs(B.slug, B_TYPE, SLOT, { first: "1234" }).params,
    error: /invalid_name/,
  },
  {
    nombre: "cancel_booking → rate_limited",
    rol: "anon",
    otro: "app",
    prepare: async (s) => {
      await s.query(
        "insert into public.link_rate_limit (scope, entity_id, window_started_at, hits) values ('booking_link', $1, now(), 30)",
        [B_APPT_DONE],
      );
    },
    sql: "select public.cancel_booking($1)",
    params: () => [B_TOKEN],
    error: /rate_limited/,
  },
  {
    nombre: "create_patient → error de validación",
    rol: "authenticated",
    otro: "public_booking",
    sql: CREATE_PATIENT,
    params: () => ["", "Ramírez Ficticia", "1988-02-14", "+528155550101", "lucia@ejemplo.test", []],
    error: /invalid_name/,
  },
  {
    nombre: "privacy_consent_revoke → patient_not_found",
    rol: "authenticated",
    otro: "public_booking",
    sql: "select public.privacy_consent_revoke($1::uuid, $2::text)",
    params: () => [B_PATIENT, PRIVACY_NOTICE_VERSION],
    error: /patient_not_found/,
  },
  {
    nombre: "load_sample_data → sample_not_empty (fuera del bloque interno)",
    rol: "authenticated",
    otro: "public_booking",
    sql: LOAD_SAMPLE,
    params: () => [JSON.stringify(juegoEjemplo())],
    error: /sample_not_empty/,
  },
  {
    nombre: "load_sample_data → invalid_sample (relanzado por el bloque interno)",
    rol: "authenticated",
    otro: "public_booking",
    prepare: async (s) => {
      await s.query("delete from public.patients where doctor_id = $1", [A.doctor]);
    },
    sql: LOAD_SAMPLE,
    params: () => [JSON.stringify(juegoEjemplo({ phone: "+52 81 5555 0101" }))],
    error: /invalid_sample/,
  },
];

describe.skipIf(!dbAvailable())("C2 · tras un error capturado con savepoint, la sesión vuelve al valor previo", () => {
  it.each(matriz(ERRORES))("%s · previo %s", (_c, _p, caso, previo) =>
    sesion(
      caso.rol,
      previo,
      async ({ s, origen, lineas, origenPosterior }) => {
        const r = await s.try(caso.sql, caso.params());
        expect(r.ok).toBe(false);
        if (!r.ok) expect(r.message).toMatch(caso.error);
        expectRestaurado(await origen(), previo);
        expect(await lineas()).toEqual([]);
        expect(await origenPosterior()).toBe(origenPorOmision(previo, caso.rol));
      },
      caso.prepare,
    ),
  );

  it.each(PREVIOS_BASE.map((p) => [p.nombre, p] as const))(
    "bloque exception del llamador (privacy_consent_revoke falla y se captura) · previo %s",
    (_p, previo) =>
      sesion("authenticated", previo, async ({ s, origen, origenPosterior }) => {
        await s.query(
          `do $$ begin
             perform public.privacy_consent_revoke('${B_PATIENT}'::uuid, '${PRIVACY_NOTICE_VERSION}');
           exception when others then null;
           end $$`,
        );
        expectRestaurado(await origen(), previo);
        expect(await origenPosterior()).toBe(origenPorOmision(previo, "authenticated"));
      }),
  );
});

// ---------------------------------------------------------------------------
// C3 · origen en la bitácora por camino, con y sin valor previo
// ---------------------------------------------------------------------------

describe.skipIf(!dbAvailable())("C3 · la bitácora registra el origen de cada camino y no lo arrastra después", () => {
  it.each(matriz(CASOS))("%s · previo %s", (_c, _p, caso, previo) =>
    sesion(
      caso.rol,
      previo,
      async ({ s, lineas, origenPosterior }) => {
        await caso.llamar(s, async () => undefined);
        const l = await lineas();
        expect(l.map((x) => [x.entity, x.action])).toEqual(caso.bitacora);
        expect(l.every((x) => x.origin === caso.origen), JSON.stringify(l)).toBe(true);
        // Lo siguiente en la misma transacción lleva el origen de antes, no el de la función.
        expect(await origenPosterior()).toBe(origenPorOmision(previo, caso.rol));
      },
      caso.prepare,
    ),
  );
});
