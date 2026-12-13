import { Client, Pool, type PoolClient, type QueryResult } from "pg";
import { inject } from "vitest";
import { PRIVACY_NOTICE_VERSION } from "../../src/lib/domain/privacy";

export const A = {
  user: "a0000000-0000-4000-8000-0000000000a1",
  clinic: "a0000000-0000-4000-8000-000000000001",
  doctor: "a0000000-0000-4000-8000-000000000002",
  slug: "dra-ana-prueba",
};
export const B = {
  user: "b0000000-0000-4000-8000-0000000000b1",
  clinic: "b0000000-0000-4000-8000-000000000001",
  doctor: "b0000000-0000-4000-8000-000000000002",
  slug: "dr-beto-prueba",
};
export const C = { user: "c0000000-0000-4000-8000-0000000000c1" };

let pool: Pool | null = null;
export function getPool(): Pool {
  const conn = inject("db");
  if (!conn) throw new Error("Sin base de datos de pruebas");
  pool ??= new Pool({ ...conn, max: 4 });
  return pool;
}
export const dbAvailable = () => inject("db") !== null;
export async function closePool() {
  await pool?.end();
  pool = null;
}

export type Session = {
  /** Consulta y deja que el error se propague (aborta la transacción). */
  query: PoolClient["query"];
  /** Ejecuta con un savepoint: devuelve el resultado o el error, sin abortar la sesión. */
  try: (sql: string, params?: unknown[]) => Promise<{ ok: true; res: QueryResult } | { ok: false; code?: string; message: string; detail?: string }>;
  /** Filas devueltas. */
  rows: <T = Record<string, unknown>>(sql: string, params?: unknown[]) => Promise<T[]>;
};

export type Actor = { role: "anon" } | { role: "authenticated"; sub: string } | { role: "postgres" };

/**
 * Corre `fn` dentro de una transacción que siempre se revierte, con el rol y el
 * usuario (claim `sub`) indicados, como lo hace PostgREST. `prepare` corre antes
 * del cambio de rol (como dueño de la base) para ajustar el escenario.
 */
export async function as<T>(actor: Actor, fn: (s: Session) => Promise<T>, prepare?: (s: Session) => Promise<void>): Promise<T> {
  const client = await getPool().connect();
  let n = 0;
  const session: Session = {
    query: client.query.bind(client) as PoolClient["query"],
    try: async (sql, params) => {
      const sp = `sp_${n++}`;
      await client.query(`savepoint ${sp}`);
      try {
        const res = await client.query(sql, params as unknown[]);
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
  try {
    await client.query("begin");
    // Marcas válidas (emitidas hace 1 min) para los dos médicos de prueba, emitidas como dueño de la base.
    await client.query(
      `select set_config('medicos_test.stamps', jsonb_build_object(
         $1::text, public.booking_form_stamp_for($2::uuid, now() - interval '1 minute'),
         $3::text, public.booking_form_stamp_for($4::uuid, now() - interval '1 minute'))::text, true)`,
      [A.slug, A.doctor, B.slug, B.doctor],
    );
    if (prepare) await prepare(session);
    if (actor.role === "authenticated") {
      await client.query("set local role authenticated");
      await client.query("select set_config('request.jwt.claims', $1, true)", [
        JSON.stringify({ sub: actor.sub, role: "authenticated" }),
      ]);
    } else if (actor.role === "anon") {
      await client.query("set local role anon");
      await client.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ role: "anon" })]);
    }
    return await fn(session);
  } finally {
    await client.query("rollback").catch(() => undefined);
    client.release();
  }
}

/**
 * Concurrencia real: abre `n` conexiones distintas, cada una con su transacción, rol y claims;
 * lanza la misma consulta en todas a la vez (`Promise.all`) y cada una CONFIRMA (commit) al terminar. Lo que
 * escriba queda en la base: quien lo use debe limpiar. Devuelve las filas de cada conexión.
 */
export async function concurrently(
  n: number,
  actor: Exclude<Actor, { role: "postgres" }>,
  sql: string,
  params: unknown[] = [],
): Promise<Record<string, unknown>[][]> {
  const conn = inject("db");
  if (!conn) throw new Error("Sin base de datos de pruebas");
  const clients = Array.from({ length: n }, () => new Client(conn));
  try {
    await Promise.all(clients.map((c) => c.connect()));
    await Promise.all(
      clients.map(async (c) => {
        await c.query("begin");
        await c.query(`set local role ${actor.role}`);
        const claims = actor.role === "authenticated" ? { sub: actor.sub, role: "authenticated" } : { role: "anon" };
        await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(claims)]);
      }),
    );
    // Cada conexión confirma en cuanto termina su consulta (si no, un candado de transacción la bloquearía para siempre).
    const results = await Promise.all(
      clients.map(async (c) => {
        const r = await c.query(sql, params);
        await c.query("commit");
        return r.rows;
      }),
    );
    return results;
  } finally {
    await Promise.all(
      clients.map(async (c) => {
        await c.query("rollback").catch(() => undefined);
        await c.end().catch(() => undefined);
      }),
    );
  }
}

export const asA =<T>(fn: (s: Session) => Promise<T>, prepare?: (s: Session) => Promise<void>) =>
  as({ role: "authenticated", sub: A.user }, fn, prepare);
export const asB = <T>(fn: (s: Session) => Promise<T>, prepare?: (s: Session) => Promise<void>) =>
  as({ role: "authenticated", sub: B.user }, fn, prepare);
export const asC = <T>(fn: (s: Session) => Promise<T>) => as({ role: "authenticated", sub: C.user }, fn);
export const asAnon = <T>(fn: (s: Session) => Promise<T>) => as({ role: "anon" }, fn);
export const asOwner = <T>(fn: (s: Session) => Promise<T>) => as({ role: "postgres" }, fn);

/** Mensaje de error esperado (falla la prueba si la consulta no falló). */
export async function errorOf(s: Session, sql: string, params?: unknown[]): Promise<string> {
  const r = await s.try(sql, params);
  if (r.ok) throw new Error(`Se esperaba un error y la consulta tuvo éxito: ${sql}`);
  return r.message;
}

/** Quita el tope de 180 días de reserva (solo dentro de la transacción de prueba) para usar fechas de verano e invierno. */
export async function widenBookingHorizon(s: Session) {
  const [{ name }] = await s.rows<{ name: string }>(
    `select conname as name from pg_constraint
     where conrelid = 'public.doctors'::regclass and contype = 'c'
       and pg_get_constraintdef(oid) like '%booking_horizon_days%'
     limit 1`,
  );
  await s.query(`alter table public.doctors drop constraint ${name}`);
  await s.query("update public.doctors set booking_horizon_days = 2000");
}

/** Primer miércoles entre el día 14 y el 20 del mes dado (0 = enero), al menos 10 días a futuro. Devuelve "AAAA-MM-DD". */
export function futureWednesday(month: number): string {
  const min = Date.now() + 10 * 86_400_000;
  for (let year = new Date().getUTCFullYear(); ; year++) {
    for (let day = 14; day <= 20; day++) {
      const d = new Date(Date.UTC(year, month, day));
      if (d.getUTCDay() === 3 && d.getTime() > min) return d.toISOString().slice(0, 10);
    }
  }
}

/**
 * Datos válidos de paciente para book_appointment. La marca del formulario sale de `as()` (válida, de hace 1 min);
 * `extra.stamp` la reemplaza (también con `null` o texto basura). El parámetro 11 (versión del aviso) es
 * `PRIVACY_NOTICE_VERSION` del dominio; `extra.noticeVersion` lo reemplaza (también con `null`).
 */
export function bookingArgs(slug: string, typeId: string, startsAtIso: string, extra: Partial<Record<string, unknown>> = {}) {
  const { stamp, noticeVersion, ...datos } = extra;
  const v = { first: "Paciente", last: "Reserva", dob: "1990-04-15", phone: "+526641234567", email: "reserva@ejemplo.test", consent: true, ...datos };
  return {
    sql: `select public.book_appointment($1, $2, $3::timestamptz, $4, $5, $6::date, $7, $8, $9,
            case when $11::boolean then $10::text else current_setting('medicos_test.stamps', true)::jsonb ->> $1 end,
            $12::text) as token`,
    params: [slug, typeId, startsAtIso, v.first, v.last, v.dob, v.phone, v.email, v.consent, stamp ?? null, "stamp" in extra, "noticeVersion" in extra ? noticeVersion : PRIVACY_NOTICE_VERSION],
  };
}
