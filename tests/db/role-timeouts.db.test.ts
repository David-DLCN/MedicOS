// T-027: tiempo máximo por consulta por rol (migración 20261214000000, ADR 007).
import { Client } from "pg";
import { afterAll, describe, expect, inject, it } from "vitest";
import { SAMPLE_TYPE_NAMES, buildSampleData } from "@/features/onboarding/sample-rows";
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

  it("el alta de pacientes y la carga completa de ejemplos terminan dentro del tiempo del médico", () =>
    withRoleTimeout(
      { role: "authenticated", sub: A.user },
      async (s) => {
        // El juego real completo (fichas, citas, cobros y facturas, con su bitácora) en una sola
        // llamada, como lo manda la app. Si no cupiera, se reduce el juego, no el tope.
        const juego = buildSampleData({ now: new Date(), timeZone: "America/Monterrey" });
        const inicio = performance.now();
        const [r] = await s.rows("select * from public.load_sample_data($1::jsonb)", [JSON.stringify(juego)]);
        const ms = performance.now() - inicio;
        expect(r).toEqual({
          patients: juego.patients.length,
          appointments: juego.appointments.length,
          transactions: juego.transactions.length,
          invoices: juego.invoices.length,
        });
        // Margen: en este equipo debe quedar muy por debajo de los 8 s del rol.
        expect(ms).toBeLessThan(4000);
        await s.query("select * from public.create_patient('Nuevo', 'Ficticio', '2000-01-01', '+528155550904', '', '{}')");
      },
      async (s) => {
        // Consultorio vacío y con los tipos de consulta que crea el alta (los que usa el juego).
        await s.query("delete from public.patients where doctor_id = $1", [A.doctor]);
        for (const name of SAMPLE_TYPE_NAMES) {
          await s.query(
            "insert into public.consultation_types (doctor_id, name, duration_minutes, price_amount) values ($1, $2, 30, 90000)",
            [A.doctor, name],
          );
        }
      },
    ));
});
