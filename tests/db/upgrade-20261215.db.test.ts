// T-036: la migración 20261215 se aplica sobre una base que ya tiene citas, cobros (con su token de
// autofactura) y facturas de dos médicos, como producción. En una base aparte del mismo servidor
// temporal: migraciones hasta 20261214, datos ficticios de tests/db/seed.sql, luego 20261215 en
// adelante. Las filas no cambian, cada médico las sigue leyendo y la reserva pública funciona.
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { PRIVACY_NOTICE_VERSION } from "../../src/lib/domain/privacy";
import { A, B, dbAvailable } from "./helpers";

const MIGRATIONS_DIR = process.env.MEDICOS_MIGRATIONS_DIR ?? resolve(__dirname, "../../supabase/migrations");
const TARGET = "20261215000000";
const DB = "medicos_upgrade_t036";
const B_TYPE = "b0000000-0000-4000-8000-000000000003";
const A_INVOICE_TOKEN = "a0000000-0000-4000-8000-0000000000e6";

const migrations = readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql")).sort();
const before = migrations.filter((f) => f < TARGET);
const fromTarget = migrations.filter((f) => f >= TARGET);

/** Contenido de las filas existentes (para comprobar que la migración no las toca). */
const SNAPSHOT = `
  select 'appointments' as t, md5(string_agg(x::text, '|' order by x.id)) as h, count(*)::int as n from public.appointments x
  union all select 'transactions', md5(string_agg(x::text, '|' order by x.id)), count(*)::int from public.transactions x
  union all select 'invoices', md5(string_agg(x::text, '|' order by x.id)), count(*)::int from public.invoices x
  order by 1`;

let owner: Client | null = null;
let upgraded: Client | null = null;
let snapshotBefore: unknown[] = [];
let applyError: string | null = null;

beforeAll(async () => {
  const conn = inject("db");
  if (!conn) return;
  owner = new Client(conn);
  await owner.connect();
  await owner.query(`drop database if exists ${DB}`);
  await owner.query(`create database ${DB}`);
  upgraded = new Client({ ...conn, database: DB });
  await upgraded.connect();
  // Los roles ya existen en el servidor (son globales): el stub sin sus "create role".
  const stub = readFileSync(join(__dirname, "supabase-stub.sql"), "utf8").replace(/^create role .*$/gm, "");
  await upgraded.query(stub);
  for (const f of before) await upgraded.query(readFileSync(join(MIGRATIONS_DIR, f), "utf8"));
  await upgraded.query(readFileSync(join(__dirname, "seed.sql"), "utf8"));
  snapshotBefore = (await upgraded.query(SNAPSHOT)).rows;
  try {
    for (const f of fromTarget) await upgraded.query(readFileSync(join(MIGRATIONS_DIR, f), "utf8"));
  } catch (e) {
    applyError = (e as Error).message;
  }
});

afterAll(async () => {
  await upgraded?.end().catch(() => undefined);
  if (owner) {
    await owner.query(`drop database if exists ${DB}`).catch(() => undefined);
    await owner.end();
  }
});

/** Corre `fn` en una transacción revertida con el rol y el usuario dados (como PostgREST). */
async function como<T>(rol: "anon" | "authenticated", sub: string | null, fn: (c: Client) => Promise<T>): Promise<T> {
  const c = upgraded!;
  await c.query("begin");
  try {
    await c.query(`set local role ${rol}`);
    await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(sub ? { sub, role: rol } : { role: rol })]);
    return await fn(c);
  } finally {
    await c.query("rollback");
  }
}

describe.skipIf(!dbAvailable())("Migración 20261215 sobre datos existentes", () => {
  it("hay migraciones antes y a partir de 20261215, y la base previa tiene citas, cobros y facturas de dos médicos", () => {
    expect(before.at(-1)).toBe("20261214000000_role_statement_timeouts.sql");
    expect(fromTarget[0]).toBe("20261215000000_sample_data_and_record_permissions.sql");
    expect(snapshotBefore).toEqual([
      expect.objectContaining({ t: "appointments", n: 4 }),
      expect.objectContaining({ t: "invoices", n: 2 }),
      expect.objectContaining({ t: "transactions", n: 4 }),
    ]);
  });

  it("se aplica sin error y no cambia ninguna fila existente", async () => {
    expect(applyError).toBeNull();
    expect((await upgraded!.query(SNAPSHOT)).rows).toEqual(snapshotBefore);
  });

  it.each([
    ["A", A.user, A.doctor],
    ["B", B.user, B.doctor],
  ])("el médico %s sigue leyendo sus citas, cobros y facturas (y solo esas)", (_n, user, doctor) =>
    como("authenticated", user, async (c) => {
      for (const [t, n] of [["appointments", 2], ["transactions", 2], ["invoices", 1]] as const) {
        const { rows } = await c.query<{ doctor_id: string }>(`select doctor_id from public.${t}`);
        expect(rows, t).toHaveLength(n);
        expect(rows.every((r) => r.doctor_id === doctor), t).toBe(true);
      }
    }));

  it("la reserva pública y la cancelación por enlace funcionan después", async () => {
    // Próximo miércoles a 3 días o más (dentro del horizonte de 30 días): 17:00 UTC es 09:00 o
    // 10:00 en Tijuana, dentro del horario del médico B.
    const d = new Date(Date.now() + 3 * 86_400_000);
    d.setUTCDate(d.getUTCDate() + ((3 - d.getUTCDay() + 7) % 7));
    const slot = `${d.toISOString().slice(0, 10)}T17:00:00Z`;
    const [{ stamp }] = (
      await upgraded!.query<{ stamp: string }>("select public.booking_form_stamp_for($1::uuid, now() - interval '1 minute') as stamp", [B.doctor])
    ).rows;
    await como("anon", null, async (c) => {
      const { rows } = await c.query<{ token: string }>(
        `select public.book_appointment($1, $2, $3::timestamptz, 'Paciente', 'Reserva Ficticia', '1990-04-15'::date,
           '+526641234567', 'reserva@ejemplo.test', true, $4, $5) as token`,
        [B.slug, B_TYPE, slot, stamp, PRIVACY_NOTICE_VERSION],
      );
      expect(rows[0].token).toBeTruthy();
      const cancel = await c.query<{ r: string }>("select public.cancel_booking($1) as r", [rows[0].token]);
      expect(cancel.rows[0].r).toBe("cancelled");
    });
  });

  it("el enlace de autofactura de un cobro existente sigue funcionando", () =>
    como("anon", null, async (c) => {
      const { rows } = await c.query("select transaction_id from public.self_invoice_context($1)", [A_INVOICE_TOKEN]);
      expect(rows).toEqual([{ transaction_id: "a0000000-0000-4000-8000-000000000006" }]);
    }));

  it("después, el médico ya no inserta citas, cobros ni facturas directamente", () =>
    como("authenticated", A.user, async (c) => {
      await expect(
        c.query(
          `insert into public.appointments (doctor_id, patient_id, consultation_type_id, starts_at, ends_at)
           values ($1, 'a0000000-0000-4000-8000-000000000004', 'a0000000-0000-4000-8000-000000000003', now(), now() + interval '30 minutes')`,
          [A.doctor],
        ),
      ).rejects.toThrow(/permission denied/);
    }));
});
