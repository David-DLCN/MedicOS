// T-027: tiempo máximo por consulta por rol (migración 20261214000000, ADR 007).
import { Client } from "pg";
import { afterAll, describe, expect, inject, it } from "vitest";
import { A, B, as, asOwner, bookingArgs, closePool, dbAvailable, futureWednesday, widenBookingHorizon, type Actor, type Session } from "./helpers";

afterAll(closePool);

/** `statement_timeout` guardado en el rol, o null si el rol no tiene. */
const roleTimeout = (role: string) =>
  asOwner(async (s) => {
    const rows = await s.rows<{ rolconfig: string[] | null }>("select rolconfig from pg_roles where rolname = $1", [role]);
    expect(rows).toHaveLength(1); // un rol mal escrito no debe pasar como "sin tiempo"
    const entry = rows[0].rolconfig?.find((c) => c.startsWith("statement_timeout="));
    return entry?.split("=")[1] ?? null;
  });

/**
 * `set local role` no carga la configuración del rol (PostgREST sí la aplica en cada petición):
 * aquí se copia del catálogo a la transacción.
 */
async function withRoleTimeout(actor: Exclude<Actor, { role: "postgres" }>, fn: (s: Session) => Promise<void>, prepare?: (s: Session) => Promise<unknown>) {
  const timeout = await roleTimeout(actor.role);
  expect(timeout).not.toBeNull();
  await as(
    actor,
    async (s) => {
      await s.query("select set_config('statement_timeout', $1, true)", [timeout]);
      await fn(s);
    },
    async (s) => {
      await widenBookingHorizon(s);
      await prepare?.(s);
    },
  );
}

describe.skipIf(!dbAvailable())("Tiempo máximo por consulta por rol", () => {
  it.each([
    ["anon", "3s"],
    ["authenticated", "8s"],
  ])("el rol %s tiene statement_timeout = %s", async (role, expected) => {
    expect(await roleTimeout(role)).toBe(expected);
  });

  it.each(["postgres", "service_role"])("el rol %s (migraciones, purgas, servidor) queda sin tope", async (role) => {
    expect(await roleTimeout(role)).toBeNull();
  });

  it("una sesión de anon arranca con 3 s y Postgres corta la consulta que los rebasa (57014)", async () => {
    // anon no puede iniciar sesión: se le permite solo durante esta prueba, en la base desechable.
    const owner = new Client(inject("db")!);
    const visitor = new Client({ ...inject("db")!, user: "anon" });
    await owner.connect();
    try {
      await owner.query("alter role anon login");
      await visitor.connect();
      expect((await visitor.query("show statement_timeout")).rows[0].statement_timeout).toBe("3s");
      await expect(visitor.query("select pg_sleep(3.2)")).rejects.toMatchObject({ code: "57014" });
    } finally {
      await visitor.end().catch(() => undefined);
      await owner.query("alter role anon nologin");
      await owner.end();
    }
  });

  it("las funciones de un visitante terminan dentro de su tiempo", () =>
    withRoleTimeout({ role: "anon" }, async (s) => {
      expect((await s.rows("select * from public.public_doctors()")).length).toBeGreaterThan(0);
      const booking = bookingArgs(B.slug, "b0000000-0000-4000-8000-000000000003", `${futureWednesday(0)}T17:00:00Z`);
      const [{ token }] = await s.rows<{ token: string }>(booking.sql, booking.params);
      const [{ v }] = await s.rows<{ v: unknown }>("select public.booking_view($1) as v", [token]);
      expect(v).not.toBeNull();
      await s.query("select * from public.self_invoice_context(gen_random_uuid())");
    }));

  it("el alta de pacientes y la carga de ejemplos terminan dentro del tiempo del médico", () =>
    withRoleTimeout(
      { role: "authenticated", sub: A.user },
      async (s) => {
        // 150 fichas ficticias en el consultorio vacío (la carga exige que no haya pacientes).
        const rows = Array.from({ length: 150 }, (_, i) => ({
          key: crypto.randomUUID(),
          first_name: "Muestra",
          last_name: "Ficticia",
          date_of_birth: "1980-01-01",
          email: "muestra@example.com",
          phone: `+52 81 0000 ${String(i + 1).padStart(4, "0")}`,
          created_at: new Date(Date.now() - 86_400_000).toISOString(),
        }));
        expect(await s.rows("select * from public.load_sample_patients($1::jsonb)", [JSON.stringify(rows)])).toHaveLength(150);
        await s.query("select * from public.create_patient('Nuevo', 'Ficticio', '2000-01-01', '+528155550904', '', '{}')");
      },
      (s) => s.query("delete from public.patients where doctor_id = $1", [A.doctor]),
    ));
});
