import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  A,
  B,
  C,
  as,
  bookingArgs,
  closePool,
  concurrently,
  dbAvailable,
  errorOf,
  futureWednesday,
  getPool,
  widenBookingHorizon,
  type Actor,
  type Session,
} from "./helpers";

afterAll(closePool);

// T-009: bitácora de acceso (ADR 002). La fila solo guarda quién, qué, cuándo y
// los NOMBRES de columnas cambiadas; nunca valores.

const A_PATIENT = "a0000000-0000-4000-8000-000000000004";
const A_APPT = "a0000000-0000-4000-8000-000000000005";
const A_TX_PAID = "a0000000-0000-4000-8000-000000000006";
const A_INVOICE = "a0000000-0000-4000-8000-000000000007";
const A_TYPE = "a0000000-0000-4000-8000-000000000003";
const B_PATIENT = "b0000000-0000-4000-8000-000000000004";
const B_APPT = "b0000000-0000-4000-8000-000000000005";
const B_TX_PAID = "b0000000-0000-4000-8000-000000000006";
const B_TOKEN = "b0000000-0000-4000-8000-0000000000f5";
const B_INVOICE_PAID = "b0000000-0000-4000-8000-0000000000e6";
const B_INVOICE_PENDING = "b0000000-0000-4000-8000-0000000000e7";
const B_TYPE = "b0000000-0000-4000-8000-000000000003";
const SLOT = `${futureWednesday(0)}T17:00:00Z`; // 09:00 en Tijuana, invierno

const actorA: Actor = { role: "authenticated", sub: A.user };
const actorB: Actor = { role: "authenticated", sub: B.user };
const actorC: Actor = { role: "authenticated", sub: C.user };
const anon: Actor = { role: "anon" };
const owner: Actor = { role: "postgres" };

type Linea = {
  id: string;
  doctor_id: string;
  action: string;
  entity: string;
  entity_id: string;
  patient_id: string | null;
  origin: string;
  actor_user_id: string | null;
  changed_fields: string[] | null;
};

type Ctx = {
  s: Session;
  /** Líneas nuevas desde que empezó la prueba (se leen como dueño; el seed deja líneas `system`). */
  leer: (filtro?: string, params?: unknown[]) => Promise<Linea[]>;
};

const roleSql = (actor: Actor) => (actor.role === "postgres" ? null : `set local role ${actor.role}`);

/** Corre `fn` con el actor indicado; `leer` devuelve solo las líneas creadas durante la prueba. */
async function escenario(actor: Actor, fn: (c: Ctx) => Promise<void>, extra?: (s: Session) => Promise<void>) {
  let base = "0";
  await as(
    actor,
    async (s) => {
      const restore = roleSql(actor);
      await fn({
        s,
        leer: async (filtro = "true", params = []) => {
          await s.query("reset role");
          const rows = await s.rows<Linea>(
            `select id::text, doctor_id, action, entity, entity_id, patient_id, origin, actor_user_id, changed_fields
             from public.access_log where id > $1 and (${filtro}) order by id`,
            [base, ...params],
          );
          if (restore) await s.query(restore);
          return rows;
        },
      });
    },
    async (s) => {
      await extra?.(s);
      base = (await s.rows<{ m: string }>("select coalesce(max(id), 0)::text as m from public.access_log"))[0].m;
    },
  );
}

const conHorizonte = (s: Session) => widenBookingHorizon(s);

async function reservar(s: Session, extra: Partial<Record<string, unknown>> = {}) {
  const { sql, params } = bookingArgs(B.slug, B_TYPE, SLOT, extra);
  const r = await s.try(sql, params);
  if (!r.ok) throw new Error(r.message);
  return (r.res.rows[0] as { token: string }).token;
}

const insertarCitaA = (s: Session, id: string) =>
  s.query(
    `insert into public.appointments (id, doctor_id, patient_id, consultation_type_id, starts_at, ends_at)
     values ($1, $2, $3, $4, '2026-03-01 16:00+00', '2026-03-01 16:30+00')`,
    [id, A.doctor, A_PATIENT, A_TYPE],
  );

describe.skipIf(!dbAvailable())("Bitácora: cambios (triggers)", () => {
  // Desde T-036 la app no inserta citas (solo funciones definer; la carga de ejemplos deja sus
  // líneas 'create' con origen app en sample-data.db.test.ts): la cita se crea como dueño.
  it("edición y borrado de una cita propia dejan 2 líneas con origen app, usuario y solo nombres de columna", () =>
    escenario(
      actorA,
      async ({ s, leer }) => {
        const id = "a0000000-0000-4000-8000-000000000205";
        await s.query("update public.appointments set status = 'cancelled' where id = $1", [id]);
        await s.query("delete from public.appointments where id = $1", [id]);
        const lineas = await leer("entity_id = $2", [id]);
        expect(lineas.map((l) => [l.action, l.entity, l.origin])).toEqual([
          ["update", "appointment", "app"],
          ["delete", "appointment", "app"],
        ]);
        expect(lineas.every((l) => l.actor_user_id === A.user && l.doctor_id === A.doctor && l.patient_id === A_PATIENT)).toBe(true);
        expect(lineas.map((l) => l.changed_fields)).toEqual([["status"], null]);
      },
      async (s) => {
        await insertarCitaA(s, "a0000000-0000-4000-8000-000000000205");
      },
    ));

  it("un update que no cambia nada no deja línea", () =>
    escenario(actorA, async ({ s, leer }) => {
      await s.query("update public.appointments set status = status where id = $1", [A_APPT]);
      await s.query("update public.patients set first_name = first_name where id = $1", [A_PATIENT]);
      expect(await leer()).toEqual([]);
    }));

  it.each([
    ["patients", "patient", A_PATIENT, "first_name", "'ValorSecretoXyz'", A_PATIENT],
    ["appointments", "appointment", A_APPT, "status", "'cancelled'", A_PATIENT],
    ["transactions", "transaction", A_TX_PAID, "method", "'cash'", A_PATIENT],
  ])("editar %s deja una línea con el nombre de la columna y sin el valor", (tabla, entidad, id, columna, valor, paciente) =>
    escenario(actorA, async ({ s, leer }) => {
      await s.query(`update public.${tabla} set ${columna} = ${valor} where id = $1`, [id]);
      const lineas = await leer();
      expect(lineas).toHaveLength(1);
      expect(lineas[0]).toMatchObject({
        action: "update",
        entity: entidad,
        entity_id: id,
        patient_id: paciente,
        origin: "app",
        actor_user_id: A.user,
        changed_fields: [columna],
      });
      expect(JSON.stringify(lineas)).not.toContain("ValorSecretoXyz");
    }));

  // Las facturas no tienen columnas editables para la app (T-036): el cambio se hace como dueño.
  it("editar una factura deja una línea con el nombre de la columna y sin el valor", () =>
    escenario(owner, async ({ s, leer }) => {
      await s.query("update public.invoices set receiver_name = 'ValorSecretoXyz' where id = $1", [A_INVOICE]);
      const lineas = await leer();
      expect(lineas).toHaveLength(1);
      expect(lineas[0]).toMatchObject({
        action: "update",
        entity: "invoice",
        entity_id: A_INVOICE,
        patient_id: A_PATIENT,
        origin: "system",
        changed_fields: ["receiver_name"],
      });
      expect(JSON.stringify(lineas)).not.toContain("ValorSecretoXyz");
    }));

  it("altas y borrados de pacientes, cobros y facturas se registran con su entidad", () =>
    escenario(actorA, async ({ s, leer }) => {
      // El alta de pacientes va solo por create_patient (T-034).
      const [alta] = await s.rows<{ outcome: string; patient_id: string }>(
        "select * from public.create_patient('Nuevo', 'Ficticio', '2000-01-01', '+528155550904', '', '{}')",
      );
      expect(alta.outcome).toBe("created");
      await s.query("delete from public.invoices where id = $1", [A_INVOICE]);
      await s.query("delete from public.transactions where id = $1", [A_TX_PAID]);
      const lineas = await leer();
      expect(lineas.map((l) => [l.action, l.entity])).toEqual([
        ["create", "patient"],
        ["delete", "invoice"],
        ["delete", "transaction"],
      ]);
      expect(lineas[0]).toMatchObject({ entity_id: alta.patient_id, patient_id: alta.patient_id, origin: "app", actor_user_id: A.user });
    }));

  it("borrar un paciente deja una línea de borrado por cada fila en cascada, todas con su patient_id", () =>
    escenario(actorA, async ({ s, leer }) => {
      const cuenta = async (t: string) =>
        Number((await s.rows<{ n: string }>(`select count(*)::text as n from public.${t} where patient_id = $1`, [A_PATIENT]))[0].n);
      const esperadas = { appointment: await cuenta("appointments"), transaction: await cuenta("transactions"), invoice: await cuenta("invoices") };
      expect(esperadas.appointment + esperadas.transaction + esperadas.invoice).toBeGreaterThan(0);

      await s.query("delete from public.patients where id = $1", [A_PATIENT]);
      const lineas = await leer();
      expect(lineas.every((l) => l.action === "delete" && l.patient_id === A_PATIENT && l.origin === "app")).toBe(true);
      const por = (e: string) => lineas.filter((l) => l.entity === e).length;
      expect(por("patient")).toBe(1);
      expect(por("appointment")).toBe(esperadas.appointment);
      expect(por("transaction")).toBe(esperadas.transaction);
      expect(por("invoice")).toBe(esperadas.invoice);
    }));

  it("un cambio de B queda en la bitácora de B, no en la de A", () =>
    escenario(actorB, async ({ s, leer }) => {
      await s.query("update public.patients set first_name = 'Otro' where id = $1", [B_PATIENT]);
      const lineas = await leer();
      expect(lineas).toHaveLength(1);
      expect(lineas[0].doctor_id).toBe(B.doctor);
    }));

  it("un cambio como dueño, sin sesión, queda con origen system y sin usuario", () =>
    escenario(owner, async ({ s, leer }) => {
      await s.query("update public.patients set first_name = 'Otro' where id = $1", [A_PATIENT]);
      const [l] = await leer();
      expect(l).toMatchObject({ origin: "system", actor_user_id: null, changed_fields: ["first_name"] });
    }));
});

describe.skipIf(!dbAvailable())("Bitácora: reserva y cancelación públicas", () => {
  it("la reserva de un paciente nuevo registra paciente, cita y consentimiento con origen public_booking y sin usuario", () =>
    escenario(
      anon,
      async ({ s, leer }) => {
        await reservar(s);
        const lineas = await leer();
        expect(lineas.map((l) => [l.action, l.entity, l.origin]).sort()).toEqual([
          ["create", "appointment", "public_booking"],
          ["create", "consent", "public_booking"],
          ["create", "patient", "public_booking"],
        ]);
        expect(lineas.every((l) => l.actor_user_id === null && l.doctor_id === B.doctor)).toBe(true);
      },
      conHorizonte,
    ));

  it("la reserva de un paciente existente crea la cita y un consentimiento: no modifica su ficha", () =>
    escenario(
      anon,
      async ({ s, leer }) => {
        await s.query("reset role");
        const [antes] = await s.rows<{ ficha: string }>("select to_jsonb(p)::text as ficha from public.patients p where id = $1", [B_PATIENT]);
        await s.query("set local role anon");
        await reservar(s, { first: "Paciente", last: "Uno Beta", dob: "1975-03-21", phone: "+526641111111" });
        const lineas = await leer();
        expect(lineas.map((l) => [l.action, l.entity, l.origin]).sort()).toEqual([
          ["create", "appointment", "public_booking"],
          ["create", "consent", "public_booking"],
        ]);
        expect(lineas.every((l) => l.patient_id === B_PATIENT)).toBe(true);
        expect(lineas.some((l) => l.entity === "patient")).toBe(false);
        await s.query("reset role");
        const [despues] = await s.rows<{ ficha: string }>("select to_jsonb(p)::text as ficha from public.patients p where id = $1", [B_PATIENT]);
        expect(despues.ficha).toBe(antes.ficha);
      },
      conHorizonte,
    ));

  it("cancel_booking registra la cita con origen booking_link y los campos cancelled_at y status", () =>
    escenario(
      anon,
      async ({ s, leer }) => {
        const token = await reservar(s);
        const antes = (await leer()).length;
        const [{ c }] = await s.rows<{ c: string }>("select public.cancel_booking($1) as c", [token]);
        expect(c).toBe("cancelled");
        const nuevas = (await leer()).slice(antes);
        expect(nuevas).toHaveLength(1);
        expect(nuevas[0]).toMatchObject({
          action: "update",
          entity: "appointment",
          origin: "booking_link",
          actor_user_id: null,
          changed_fields: ["cancelled_at", "status"],
        });
      },
      conHorizonte,
    ));

  it("el origen no se queda pegado: un cambio posterior en la misma transacción vuelve a system", () =>
    escenario(
      anon,
      async ({ s, leer }) => {
        const token = await reservar(s);
        await s.query("select public.cancel_booking($1)", [token]);
        const antes = (await leer()).length;
        await s.query("reset role");
        await s.query("update public.patients set last_name = 'Posterior' where id = $1", [B_PATIENT]);
        await s.query("update public.appointments set status = 'confirmed' where id = $1", ["b0000000-0000-4000-8000-000000000105"]);
        const posteriores = (await leer()).slice(antes);
        expect(posteriores).toHaveLength(2);
        expect(posteriores.every((l) => l.origin === "system")).toBe(true);
      },
      conHorizonte,
    ));

  it("el origen tampoco se pega después de la reserva para un médico en la misma transacción", () =>
    escenario(
      anon,
      async ({ s, leer }) => {
        await reservar(s);
        const antes = (await leer()).length;
        await s.query("reset role");
        await s.query("set local role authenticated");
        await s.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: B.user, role: "authenticated" })]);
        await s.query("update public.patients set last_name = 'Posterior' where id = $1", [B_PATIENT]);
        const [l] = (await leer()).slice(antes);
        expect(l).toMatchObject({ origin: "app", actor_user_id: B.user });
      },
      conHorizonte,
    ));
});

describe.skipIf(!dbAvailable())("Bitácora: lecturas por enlaces públicos", () => {
  it("booking_view registra una lectura booking_link y la segunda dentro de 60 minutos no se duplica", () =>
    escenario(anon, async ({ s, leer }) => {
      await s.query("select public.booking_view($1)", [B_TOKEN]);
      await s.query("select public.booking_view($1)", [B_TOKEN]);
      const lineas = await leer();
      expect(lineas).toHaveLength(1);
      expect(lineas[0]).toMatchObject({
        action: "view",
        entity: "appointment",
        entity_id: B_APPT,
        patient_id: B_PATIENT,
        origin: "booking_link",
        actor_user_id: null,
        doctor_id: B.doctor,
        changed_fields: null,
      });
    }));

  it("booking_view vuelve a registrar cuando la lectura anterior tiene más de 60 minutos", () =>
    escenario(
      anon,
      async ({ s, leer }) => {
        await s.query("select public.booking_view($1)", [B_TOKEN]);
        expect(await leer()).toHaveLength(1);
      },
      async (s) => {
        await s.query(
          `insert into public.access_log (doctor_id, occurred_at, action, entity, entity_id, patient_id, origin)
           values ($1, now() - interval '61 minutes', 'view', 'appointment', $2, $3, 'booking_link')`,
          [B.doctor, B_APPT, B_PATIENT],
        );
      },
    ));

  it("booking_view sigue devolviendo la cita aunque registre la lectura", () =>
    escenario(anon, async ({ s }) => {
      const [{ v }] = await s.rows<{ v: { patientFirstName: string } }>("select public.booking_view($1) as v", [B_TOKEN]);
      expect(v.patientFirstName).toBe("Paciente");
    }));

  it("booking_view con un token inexistente no registra nada", () =>
    escenario(anon, async ({ s, leer }) => {
      const [{ v }] = await s.rows<{ v: unknown }>("select public.booking_view(gen_random_uuid()) as v");
      expect(v).toBeNull();
      expect(await leer()).toEqual([]);
    }));

  it("self_invoice_context de un cobro pagado registra una lectura invoice_link (sin duplicar)", () =>
    escenario(anon, async ({ s, leer }) => {
      expect(await s.rows("select * from public.self_invoice_context($1)", [B_INVOICE_PAID])).toHaveLength(1);
      await s.query("select * from public.self_invoice_context($1)", [B_INVOICE_PAID]);
      const lineas = await leer();
      expect(lineas).toHaveLength(1);
      expect(lineas[0]).toMatchObject({
        action: "view",
        entity: "transaction",
        entity_id: B_TX_PAID,
        patient_id: B_PATIENT,
        origin: "invoice_link",
        actor_user_id: null,
        doctor_id: B.doctor,
      });
    }));

  it("self_invoice_context con un cobro pendiente o un token inexistente no registra nada", () =>
    escenario(anon, async ({ s, leer }) => {
      expect(await s.rows("select * from public.self_invoice_context($1)", [B_INVOICE_PENDING])).toEqual([]);
      expect(await s.rows("select * from public.self_invoice_context(gen_random_uuid())")).toEqual([]);
      expect(await leer()).toEqual([]);
    }));
});

describe.skipIf(!dbAvailable())("Bitácora: record_view (lecturas en la app)", () => {
  it("abrir la ficha propia dos veces seguidas deja una sola línea view con origen app", () =>
    escenario(actorA, async ({ s, leer }) => {
      await s.query("select public.record_view('patient', $1)", [A_PATIENT]);
      await s.query("select public.record_view('patient', $1)", [A_PATIENT]);
      const lineas = await leer();
      expect(lineas).toHaveLength(1);
      expect(lineas[0]).toMatchObject({
        action: "view",
        entity: "patient",
        entity_id: A_PATIENT,
        patient_id: A_PATIENT,
        origin: "app",
        actor_user_id: A.user,
        doctor_id: A.doctor,
      });
    }));

  it("vuelve a registrar cuando la lectura anterior tiene más de 1 minuto", () =>
    escenario(
      actorA,
      async ({ s, leer }) => {
        await s.query("select public.record_view('patient', $1)", [A_PATIENT]);
        expect(await leer()).toHaveLength(1);
      },
      async (s) => {
        await s.query(
          `insert into public.access_log (doctor_id, occurred_at, action, entity, entity_id, patient_id, origin, actor_user_id)
           values ($1, now() - interval '2 minutes', 'view', 'patient', $2, $2, 'app', $3)`,
          [A.doctor, A_PATIENT, A.user],
        );
      },
    ));

  it.each([
    ["appointment", A_APPT],
    ["transaction", A_TX_PAID],
  ])("record_view de %s propio registra la lectura con el paciente de la fila", (entidad, id) =>
    escenario(actorA, async ({ s, leer }) => {
      await s.query("select public.record_view($1, $2)", [entidad, id]);
      const [l] = await leer();
      expect(l).toMatchObject({ action: "view", entity: entidad, entity_id: id, patient_id: A_PATIENT, origin: "app" });
    }));

  it("record_view de una fila de otro consultorio o inexistente no escribe ni avisa", () =>
    escenario(actorA, async ({ s, leer }) => {
      await s.query("select public.record_view('patient', $1)", [B_PATIENT]);
      await s.query("select public.record_view('appointment', $1)", [B_APPT]);
      await s.query("select public.record_view('transaction', $1)", [B_TX_PAID]);
      await s.query("select public.record_view('patient', gen_random_uuid())");
      await s.query("select public.record_view('patient', null)");
      expect(await leer()).toEqual([]);
    }));

  it.each(["invoice", "x", ""])("record_view con la entidad %j falla con invalid_entity", (entidad) =>
    escenario(actorA, async ({ s }) => {
      expect(await errorOf(s, "select public.record_view($1, $2)", [entidad, A_PATIENT])).toMatch(/invalid_entity/);
    }));

  it("un usuario sin consultorio no registra nada ni recibe error", () =>
    escenario(actorC, async ({ s, leer }) => {
      await s.query("select public.record_view('patient', $1)", [A_PATIENT]);
      expect(await leer()).toEqual([]);
    }));

  it("anon no puede ejecutar record_view", () =>
    escenario(anon, async ({ s }) => {
      expect(await errorOf(s, "select public.record_view('patient', $1)", [B_PATIENT])).toMatch(/permission denied/);
    }));
});

// Concurrencia real: varias conexiones, cada una con su transacción confirmada. Usa datos
// propios (paciente, cita y cobro con ids fijos `…0f0x`) para que la ventana anti-duplicado
// no afecte a las demás pruebas, y los borra al terminar (también sus líneas de bitácora).
describe.skipIf(!dbAvailable())("Bitácora: lecturas simultáneas (varias conexiones)", () => {
  const N = 20;
  const CB = {
    patient: "b0000000-0000-4000-8000-000000000f01",
    appt: "b0000000-0000-4000-8000-000000000f02",
    token: "b0000000-0000-4000-8000-000000000f03",
    tx: "b0000000-0000-4000-8000-000000000f04",
    invoice: "b0000000-0000-4000-8000-000000000f05",
  };
  const CA = { patient: "a0000000-0000-4000-8000-000000000f01" };

  async function limpiar() {
    const c = await getPool().connect();
    try {
      await c.query("begin");
      await c.query("delete from public.link_rate_limit where entity_id = any($1)", [[CB.appt, CB.tx]]);
      await c.query("delete from public.transactions where id = $1", [CB.tx]);
      await c.query("delete from public.appointments where id = $1", [CB.appt]);
      await c.query("delete from public.patients where id = any($1)", [[CB.patient, CA.patient]]);
      await c.query("alter table public.access_log disable trigger user");
      await c.query("delete from public.access_log where patient_id = any($1) or entity_id = any($2)", [
        [CB.patient, CA.patient],
        [CB.patient, CA.patient, CB.appt, CB.tx],
      ]);
      await c.query("alter table public.access_log enable trigger user");
      await c.query("commit");
    } catch (e) {
      await c.query("rollback").catch(() => undefined);
      throw e;
    } finally {
      c.release();
    }
  }

  beforeAll(async () => {
    await limpiar();
    const pool = getPool();
    await pool.query(
      `insert into public.patients (id, doctor_id, first_name, last_name, date_of_birth) values
         ($1, $3, 'Concurrente', 'Beta', '1980-01-01'), ($2, $4, 'Concurrente', 'Alfa', '1980-01-01')`,
      [CB.patient, CA.patient, B.doctor, A.doctor],
    );
    await pool.query(
      `insert into public.appointments (id, doctor_id, patient_id, consultation_type_id, starts_at, ends_at, status, channel, booking_token)
       values ($1, $2, $3, $4, '2026-01-14 17:00+00', '2026-01-14 17:30+00', 'completed', 'phone', $5)`,
      [CB.appt, B.doctor, CB.patient, B_TYPE, CB.token],
    );
    await pool.query(
      `insert into public.transactions (id, doctor_id, appointment_id, patient_id, amount, status, method, invoice_token)
       values ($1, $2, $3, $4, 100000, 'paid', 'card', $5)`,
      [CB.tx, B.doctor, CB.appt, CB.patient, CB.invoice],
    );
  });
  afterAll(limpiar);

  const lecturas = async (entidad: string, id: string) =>
    (
      await getPool().query(
        "select origin, actor_user_id from public.access_log where action = 'view' and entity = $1 and entity_id = $2",
        [entidad, id],
      )
    ).rows;

  it(`${N} llamadas simultáneas a booking_view con el mismo token dejan exactamente 1 lectura`, async () => {
    const res = await concurrently(N, { role: "anon" }, "select public.booking_view($1) as v", [CB.token]);
    expect(res.every((r) => r[0].v !== null)).toBe(true);
    expect(await lecturas("appointment", CB.appt)).toEqual([{ origin: "booking_link", actor_user_id: null }]);
  });

  it(`${N} llamadas simultáneas a self_invoice_context con el mismo token dejan exactamente 1 lectura`, async () => {
    const res = await concurrently(N, { role: "anon" }, "select * from public.self_invoice_context($1)", [CB.invoice]);
    expect(res.every((r) => r.length === 1)).toBe(true);
    expect(await lecturas("transaction", CB.tx)).toEqual([{ origin: "invoice_link", actor_user_id: null }]);
  });

  it(`${N} llamadas simultáneas a record_view del médico A sobre la misma ficha dejan exactamente 1 lectura`, async () => {
    await concurrently(N, { role: "authenticated", sub: A.user }, "select public.record_view('patient', $1)", [CA.patient]);
    expect(await lecturas("patient", CA.patient)).toEqual([{ origin: "app", actor_user_id: A.user }]);
  });
});

describe.skipIf(!dbAvailable())("Bitácora: aislamiento entre consultorios", () => {
  const ver = (actor: Actor, esperado: string) =>
    escenario(actor, async ({ s }) => {
      const filas = await s.rows<{ doctor_id: string }>("select doctor_id from public.access_log");
      expect(filas.length).toBeGreaterThan(0);
      expect(new Set(filas.map((f) => f.doctor_id))).toEqual(new Set([esperado]));
    });

  it("A solo ve las líneas de su consultorio", () => ver(actorA, A.doctor));
  it("B solo ve las líneas de su consultorio", () => ver(actorB, B.doctor));

  it("un usuario sin consultorio no ve ninguna línea", () =>
    escenario(actorC, async ({ s }) => {
      expect(await s.rows("select * from public.access_log")).toEqual([]);
    }));

  it("anon no puede leer la bitácora", () =>
    escenario(anon, async ({ s }) => {
      expect(await errorOf(s, "select * from public.access_log")).toMatch(/permission denied/);
    }));

  it("las lecturas nuevas de B no aparecen para A", () =>
    escenario(actorB, async ({ s }) => {
      await s.query("select public.record_view('patient', $1)", [B_PATIENT]);
      await s.query("reset role");
      await s.query("set local role authenticated");
      await s.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: A.user, role: "authenticated" })]);
      const filas = await s.rows<{ doctor_id: string }>("select doctor_id from public.access_log where entity_id = $1", [B_PATIENT]);
      expect(filas).toEqual([]);
    }));
});

describe.skipIf(!dbAvailable())("Bitácora: nadie la edita ni la borra desde la app", () => {
  const actores: [string, Actor][] = [
    ["el médico A", actorA],
    ["el médico B", actorB],
    ["anon", anon],
  ];

  describe.each(actores)("%s", (_nombre, actor) => {
    it.each([
      ["insert", `insert into public.access_log (doctor_id, action, entity, entity_id, origin) values ('${A.doctor}', 'view', 'patient', gen_random_uuid(), 'app')`],
      ["update", "update public.access_log set origin = 'app'"],
      ["delete", "delete from public.access_log"],
      ["truncate", "truncate public.access_log"],
    ])("%s directo falla con permission denied", (_op, sql) =>
      escenario(actor, async ({ s }) => {
        expect(await errorOf(s, sql)).toMatch(/permission denied/);
      }));
  });

  it("el dueño no puede editar una línea (access_log_append_only)", () =>
    escenario(owner, async ({ s }) => {
      expect(await errorOf(s, "update public.access_log set origin = 'app'")).toMatch(/access_log_append_only/);
    }));

  it("el dueño no puede borrar una línea de menos de 5 años (access_log_retention)", () =>
    escenario(owner, async ({ s }) => {
      expect(await errorOf(s, "delete from public.access_log")).toMatch(/access_log_retention/);
    }));

  it("el dueño no puede vaciar la tabla (access_log_append_only)", () =>
    escenario(owner, async ({ s }) => {
      expect(await errorOf(s, "truncate public.access_log")).toMatch(/access_log_append_only/);
    }));

  describe("service_role", () => {
    const comoServicio = (fn: (s: Session) => Promise<void>) =>
      escenario(owner, async ({ s }) => {
        await s.query("set local role service_role");
        await fn(s);
      });

    it.each([
      ["insert", `insert into public.access_log (doctor_id, action, entity, entity_id, origin) values ('${A.doctor}', 'view', 'patient', gen_random_uuid(), 'system')`],
      ["update", "update public.access_log set origin = 'app'"],
      ["delete", "delete from public.access_log"],
      ["truncate", "truncate public.access_log"],
    ])("%s directo falla con permission denied (solo purge_access_log borra)", (_op, sql) =>
      comoServicio(async (s) => {
        expect(await errorOf(s, sql)).toMatch(/permission denied/);
      }));

    it("sí puede leer la bitácora", () =>
      comoServicio(async (s) => {
        expect((await s.rows("select 1 from public.access_log limit 1")).length).toBe(1);
      }));
  });

  it.each([
    ["origin", "insert into public.access_log (doctor_id, action, entity, entity_id, origin) values ($1, 'view', 'patient', gen_random_uuid(), 'otro')"],
    ["action", "insert into public.access_log (doctor_id, action, entity, entity_id, origin) values ($1, 'x', 'patient', gen_random_uuid(), 'app')"],
    ["entity", "insert into public.access_log (doctor_id, action, entity, entity_id, origin) values ($1, 'view', 'x', gen_random_uuid(), 'app')"],
    ["changed_fields", "insert into public.access_log (doctor_id, action, entity, entity_id, origin, changed_fields) values ($1, 'view', 'patient', gen_random_uuid(), 'app', '{status}')"],
  ])("el check de %s rechaza valores fuera de la lista", (_columna, sql) =>
    escenario(owner, async ({ s }) => {
      expect(await errorOf(s, sql, [A.doctor])).toMatch(/violates check constraint/);
    }));

  it("un origen forjado en la sesión del médico no cambia quién hizo el cambio", () =>
    escenario(actorA, async ({ s, leer }) => {
      // Aun si el médico fija el valor en su sesión, solo cambia la etiqueta de sus propias filas:
      // actor_user_id y doctor_id siguen saliendo de auth.uid() y de la fila.
      await s.query("select set_config('medicos.access_origin', 'public_booking', true)");
      await s.query("update public.patients set first_name = 'Forjado' where id = $1", [A_PATIENT]);
      const [l] = await leer();
      expect(l).toMatchObject({ actor_user_id: A.user, doctor_id: A.doctor });
    }));
});

describe.skipIf(!dbAvailable())("Bitácora: retención de 5 años y purga", () => {
  const insertarVieja = (s: Session, intervalo: string) =>
    s.query(
      `insert into public.access_log (doctor_id, occurred_at, action, entity, entity_id, origin)
       values ($1, now() - interval '${intervalo}', 'view', 'patient', gen_random_uuid(), 'system')`,
      [A.doctor],
    );
  const prepararDosFilas = async (s: Session) => {
    await insertarVieja(s, "5 years 1 day");
    await insertarVieja(s, "4 years 364 days");
  };

  it("la retención es de 5 años", () =>
    escenario(owner, async ({ s }) => {
      const [{ r }] = await s.rows<{ r: string }>("select public.access_log_retention()::text as r");
      expect(r).toMatch(/^(5 years|60 mons)/);
    }));

  it("purge_access_log borra la fila de 5 años y 1 día, deja la de 4 años 364 días y devuelve 1", () =>
    escenario(
      owner,
      async ({ s }) => {
        await s.query("set local role service_role");
        const [{ n }] = await s.rows<{ n: number }>("select public.purge_access_log() as n");
        expect(n).toBe(1);
        const [{ n: otra }] = await s.rows<{ n: number }>("select public.purge_access_log() as n");
        expect(otra).toBe(0);
        await s.query("reset role");
        const [{ vencidas, casi }] = await s.rows<{ vencidas: string; casi: string }>(
          `select count(*) filter (where occurred_at < now() - interval '5 years')::text as vencidas,
                  count(*) filter (where occurred_at < now() - interval '4 years 363 days' and occurred_at >= now() - interval '5 years')::text as casi
           from public.access_log`,
        );
        expect({ vencidas, casi }).toEqual({ vencidas: "0", casi: "1" });
      },
      prepararDosFilas,
    ));

  it("purge_access_log respeta el límite por lote", () =>
    escenario(
      owner,
      async ({ s }) => {
        await insertarVieja(s, "6 years");
        await s.query("set local role service_role");
        expect((await s.rows<{ n: number }>("select public.purge_access_log(1) as n"))[0].n).toBe(1);
        expect((await s.rows<{ n: number }>("select public.purge_access_log(1) as n"))[0].n).toBe(1);
        expect((await s.rows<{ n: number }>("select public.purge_access_log(1) as n"))[0].n).toBe(0);
      },
      prepararDosFilas,
    ));

  it("purge_access_log nunca borra filas recientes", () =>
    escenario(owner, async ({ s }) => {
      const [{ antes }] = await s.rows<{ antes: string }>("select count(*)::text as antes from public.access_log");
      await s.query("set local role service_role");
      expect((await s.rows<{ n: number }>("select public.purge_access_log() as n"))[0].n).toBe(0);
      await s.query("reset role");
      const [{ despues }] = await s.rows<{ despues: string }>("select count(*)::text as despues from public.access_log");
      expect(despues).toBe(antes);
    }));

  it("un médico no puede borrar una fila vencida directamente", () =>
    escenario(
      actorA,
      async ({ s }) => {
        expect(await errorOf(s, "delete from public.access_log where occurred_at < now() - interval '5 years'")).toMatch(/permission denied/);
      },
      prepararDosFilas,
    ));

  it.each([
    ["anon", anon],
    ["el médico autenticado", actorA],
  ] as [string, Actor][])("%s no puede ejecutar purge_access_log", (_n, actor) =>
    escenario(actor, async ({ s }) => {
      expect(await errorOf(s, "select public.purge_access_log()")).toMatch(/permission denied/);
    }));
});

describe.skipIf(!dbAvailable())("Bitácora: catálogo y permisos de funciones", () => {
  const publicas = [
    "book_appointment(text, uuid, timestamptz, text, text, date, text, text, boolean, text, text)",
    "booking_view(uuid)",
    "cancel_booking(uuid)",
    "self_invoice_context(uuid)",
  ];

  it.each(["booking_view", "self_invoice_context"])("%s es volatile (con stable PostgREST usaría solo lectura y no podría registrar)", (nombre) =>
    escenario(owner, async ({ s }) => {
      const [{ v }] = await s.rows<{ v: string }>(
        "select provolatile::text as v from pg_proc where proname = $1 and pronamespace = 'public'::regnamespace",
        [nombre],
      );
      expect(v).toBe("v");
    }));

  it.each(publicas)("la función pública %s sigue ejecutable por anon y authenticated", (firma) =>
    escenario(owner, async ({ s }) => {
      const [{ a, b }] = await s.rows<{ a: boolean; b: boolean }>(
        "select has_function_privilege('anon', $1, 'execute') as a, has_function_privilege('authenticated', $1, 'execute') as b",
        [`public.${firma}`],
      );
      expect({ anon: a, authenticated: b }).toEqual({ anon: true, authenticated: true });
    }));

  it.each([
    "access_log_write()",
    "access_log_public_view(uuid, text, uuid, uuid, text)",
    "access_log_retention()",
    "access_log_reject_change()",
    "access_log_reject_recent_delete()",
    "purge_access_log(integer)",
  ])("la función interna %s no es ejecutable por anon ni authenticated", (firma) =>
    escenario(owner, async ({ s }) => {
      const [{ a, b }] = await s.rows<{ a: boolean; b: boolean }>(
        "select has_function_privilege('anon', $1, 'execute') as a, has_function_privilege('authenticated', $1, 'execute') as b",
        [`public.${firma}`],
      );
      expect({ anon: a, authenticated: b }).toEqual({ anon: false, authenticated: false });
    }));

  it("record_view solo es ejecutable por authenticated y purge_access_log solo por service_role", () =>
    escenario(owner, async ({ s }) => {
      const [r] = await s.rows<Record<string, boolean>>(
        `select has_function_privilege('anon', 'public.record_view(text, uuid)', 'execute') as rv_anon,
                has_function_privilege('authenticated', 'public.record_view(text, uuid)', 'execute') as rv_auth,
                has_function_privilege('service_role', 'public.purge_access_log(integer)', 'execute') as pg_service`,
      );
      expect(r).toEqual({ rv_anon: false, rv_auth: true, pg_service: true });
    }));

  it("las funciones que escriben son security definer con search_path vacío (search_path=\"\" exacto)", () =>
    escenario(owner, async ({ s }) => {
      const filas = await s.rows<{ proname: string; prosecdef: boolean; fijo: boolean }>(
        `select proname, prosecdef, coalesce('search_path=""' = any(proconfig), false) as fijo
         from pg_proc where pronamespace = 'public'::regnamespace
           and proname in ('access_log_write', 'record_view', 'purge_access_log', 'book_appointment', 'cancel_booking', 'booking_view', 'self_invoice_context')`,
      );
      expect(filas).toHaveLength(7);
      for (const f of filas) expect(f, f.proname).toMatchObject({ prosecdef: true, fijo: true });
    }));

  it("las cuatro tablas con datos del paciente tienen sus triggers de bitácora", () =>
    escenario(owner, async ({ s }) => {
      const filas = await s.rows<{ tabla: string }>(
        `select distinct c.relname as tabla from pg_trigger t join pg_class c on c.oid = t.tgrelid
         where not t.tgisinternal and t.tgname like '%access_log%' and c.relname in ('patients','appointments','transactions','invoices')`,
      );
      expect(filas.map((f) => f.tabla).sort()).toEqual(["appointments", "invoices", "patients", "transactions"]);
    }));

  it("no se registran las tablas sin datos del paciente", () =>
    escenario(owner, async ({ s }) => {
      const filas = await s.rows<{ tabla: string }>(
        `select distinct c.relname as tabla from pg_trigger t join pg_class c on c.oid = t.tgrelid
         where not t.tgisinternal and t.tgname like '%access_log%' and c.relname in ('doctors','clinics','consultation_types','calendar_events')`,
      );
      expect(filas).toEqual([]);
    }));
});
