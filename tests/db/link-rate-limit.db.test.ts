import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { B, as, asOwner, closePool, concurrently, dbAvailable, errorOf, getPool, type Actor, type Session } from "./helpers";

afterAll(closePool);

// T-026 (ADR 003): límite de 30 peticiones por enlace cada 10 minutos, dentro de
// booking_view, self_invoice_context y cancel_booking. Solo datos ficticios.

const anon = { role: "anon" } as const;
const B_PATIENT = "b0000000-0000-4000-8000-000000000004";
const B_APPT = "b0000000-0000-4000-8000-000000000005";
const B_TOKEN = "b0000000-0000-4000-8000-0000000000f5";
const B_TX_PAID = "b0000000-0000-4000-8000-000000000006";
const B_INVOICE_PAID = "b0000000-0000-4000-8000-0000000000e6";
const B_INVOICE_PENDING = "b0000000-0000-4000-8000-0000000000e7";
const B_TYPE = "b0000000-0000-4000-8000-000000000003";
const LIMITE = 30;

// Cita futura agendada y propia de las pruebas de cancelación (se revierte con la transacción).
const CANCEL = {
  patient: "b0000000-0000-4000-8000-000000000e01",
  appt: "b0000000-0000-4000-8000-000000000e02",
  token: "b0000000-0000-4000-8000-000000000e03",
};
async function crearCitaCancelable(s: Session) {
  await s.query(
    `insert into public.patients (id, doctor_id, first_name, last_name, date_of_birth)
     values ($1, $2, 'Cancela', 'Prueba', '1985-02-02')`,
    [CANCEL.patient, B.doctor],
  );
  await s.query(
    `insert into public.appointments (id, doctor_id, patient_id, consultation_type_id, starts_at, ends_at, status, channel, booking_token)
     values ($1, $2, $3, $4, now() + interval '30 days', now() + interval '30 days 30 minutes', 'scheduled', 'phone', $5)`,
    [CANCEL.appt, B.doctor, CANCEL.patient, B_TYPE, CANCEL.token],
  );
}

/** Ejecuta `fn` como dueño dentro de una sesión anónima y vuelve a anon. */
async function comoDueno<T>(s: Session, fn: () => Promise<T>): Promise<T> {
  await s.query("reset role");
  try {
    return await fn();
  } finally {
    await s.query("set local role anon");
  }
}
const contador = (s: Session, scope: string, id: string) =>
  comoDueno(s, async () => {
    const f = await s.rows<{ hits: number }>("select hits from public.link_rate_limit where scope = $1 and entity_id = $2", [scope, id]);
    return f[0]?.hits ?? null;
  });
const totalFilas = (s: Session) =>
  comoDueno(s, async () => (await s.rows<{ n: string }>("select count(*)::text as n from public.link_rate_limit"))[0].n);
const lecturas = (s: Session, id: string) =>
  comoDueno(s, async () => (await s.rows<{ n: string }>("select count(*)::text as n from public.access_log where entity_id = $1 and action = 'view'", [id]))[0].n);
const fijarInicio = (s: Session, scope: string, id: string, intervalo: string) =>
  comoDueno(s, () =>
    s.query("update public.link_rate_limit set window_started_at = now() - $3::interval where scope = $1 and entity_id = $2", [scope, id, intervalo]),
  );

/** Llama `n` veces con savepoint y devuelve los resultados. */
async function repetir(s: Session, n: number, sql: string, params: unknown[]) {
  const out = [];
  for (let i = 0; i < n; i++) out.push(await s.try(sql, params));
  return out;
}
const VISTA = "select public.booking_view($1) as v";
const FACTURA = "select * from public.self_invoice_context($1)";
const CANCELAR = "select public.cancel_booking($1) as r";

/** Error de la base con su `detail` (segundos). */
async function limitado(s: Session, sql: string, params: unknown[]) {
  const sp = "sp_detail";
  await s.query(`savepoint ${sp}`);
  try {
    await s.query(sql, params);
  } catch (e) {
    await s.query(`rollback to savepoint ${sp}`);
    return e as { message: string; detail?: string };
  }
  throw new Error("Se esperaba rate_limited");
}

describe.skipIf(!dbAvailable())("Límite de frecuencia: booking_view", () => {
  it("las primeras 30 llamadas pasan y la 31 da rate_limited con los segundos en detail", () =>
    as(anon, async (s) => {
      const r = await repetir(s, LIMITE, VISTA, [B_TOKEN]);
      expect(r.every((x) => x.ok)).toBe(true);
      const e = await limitado(s, VISTA, [B_TOKEN]);
      expect(e.message).toBe("rate_limited");
      const seg = Number(e.detail);
      expect(Number.isInteger(seg)).toBe(true);
      expect(seg).toBeGreaterThanOrEqual(1);
      expect(seg).toBeLessThanOrEqual(600);
    }));

  it("tras exceder, el contador se queda en 30 y no se escribe lectura nueva en la bitácora", () =>
    as(anon, async (s) => {
      await repetir(s, LIMITE, VISTA, [B_TOKEN]);
      const antes = await lecturas(s, B_APPT);
      for (let i = 0; i < 5; i++) await limitado(s, VISTA, [B_TOKEN]);
      expect(await contador(s, "booking_link", B_APPT)).toBe(LIMITE);
      expect(await lecturas(s, B_APPT)).toBe(antes);
    }));

  it("con el límite agotado no se registra lectura aunque la ventana de duplicados ya hubiera vencido", () =>
    as(
      anon,
      async (s) => {
        const antes = await lecturas(s, B_APPT);
        await limitado(s, VISTA, [B_TOKEN]);
        expect(await lecturas(s, B_APPT)).toBe(antes);
      },
      async (s) => {
        await s.query(
          "insert into public.link_rate_limit (scope, entity_id, window_started_at, hits) values ('booking_link', $1, now(), $2)",
          [B_APPT, LIMITE],
        );
      },
    ));

  it("un token inexistente devuelve null y no crea fila en el contador", () =>
    as(anon, async (s) => {
      const antes = await totalFilas(s);
      const r = await repetir(s, 40, "select public.booking_view(gen_random_uuid()) as v", []);
      expect(r.every((x) => x.ok && (x.res.rows[0] as { v: unknown }).v === null)).toBe(true);
      expect(await totalFilas(s)).toBe(antes);
    }));

  it("la ventana vencida reinicia el contador y vuelve a dejar pasar", () =>
    as(anon, async (s) => {
      await repetir(s, LIMITE, VISTA, [B_TOKEN]);
      await limitado(s, VISTA, [B_TOKEN]);
      await fijarInicio(s, "booking_link", B_APPT, "11 minutes");
      const r = await s.try(VISTA, [B_TOKEN]);
      expect(r.ok).toBe(true);
      expect(await contador(s, "booking_link", B_APPT)).toBe(1);
    }));

  it("dentro de la ventana (9 minutos) sigue limitado", () =>
    as(anon, async (s) => {
      await repetir(s, LIMITE, VISTA, [B_TOKEN]);
      await fijarInicio(s, "booking_link", B_APPT, "9 minutes");
      const e = await limitado(s, VISTA, [B_TOKEN]);
      expect(e.message).toBe("rate_limited");
      expect(Number(e.detail)).toBeLessThanOrEqual(60);
    }));

  it("la lectura anterior de hace 30 minutos no se duplica (ventana de 60 minutos)", () =>
    as(
      anon,
      async (s) => {
        const antes = await lecturas(s, B_APPT);
        await s.query(VISTA, [B_TOKEN]);
        expect(await lecturas(s, B_APPT)).toBe(antes);
      },
      async (s) => {
        await s.query(
          `insert into public.access_log (doctor_id, occurred_at, action, entity, entity_id, patient_id, origin)
           values ($1, now() - interval '30 minutes', 'view', 'appointment', $2, $3, 'booking_link')`,
          [B.doctor, B_APPT, B_PATIENT],
        );
      },
    ));

  it("el límite de una cita no afecta a otra", () =>
    as(anon, async (s) => {
      await repetir(s, LIMITE + 1, VISTA, [B_TOKEN]);
      const r = await s.try(VISTA, ["a0000000-0000-4000-8000-0000000000f5"]);
      expect(r.ok).toBe(true);
    }));

  it("los alcances son independientes: agotar la cita no limita el cobro", () =>
    as(anon, async (s) => {
      await repetir(s, LIMITE + 1, VISTA, [B_TOKEN]);
      expect((await s.try(FACTURA, [B_INVOICE_PAID])).ok).toBe(true);
    }));
});

describe.skipIf(!dbAvailable())("Límite de frecuencia: self_invoice_context", () => {
  it("las primeras 30 llamadas pasan y la 31 da rate_limited con los segundos en detail", () =>
    as(anon, async (s) => {
      const r = await repetir(s, LIMITE, FACTURA, [B_INVOICE_PAID]);
      expect(r.every((x) => x.ok && x.res.rows.length === 1)).toBe(true);
      const e = await limitado(s, FACTURA, [B_INVOICE_PAID]);
      expect(e.message).toBe("rate_limited");
      expect(Number(e.detail)).toBeGreaterThanOrEqual(1);
    }));

  it("tras exceder no sube el contador ni se escribe lectura", () =>
    as(anon, async (s) => {
      await repetir(s, LIMITE, FACTURA, [B_INVOICE_PAID]);
      const antes = await lecturas(s, B_TX_PAID);
      await limitado(s, FACTURA, [B_INVOICE_PAID]);
      await limitado(s, FACTURA, [B_INVOICE_PAID]);
      expect(await contador(s, "invoice_link", B_TX_PAID)).toBe(LIMITE);
      expect(await lecturas(s, B_TX_PAID)).toBe(antes);
    }));

  it("un token inexistente o de un cobro pendiente no crea fila", () =>
    as(anon, async (s) => {
      const antes = await totalFilas(s);
      await repetir(s, 35, FACTURA, [B_INVOICE_PENDING]);
      await repetir(s, 35, "select * from public.self_invoice_context(gen_random_uuid())", []);
      expect(await totalFilas(s)).toBe(antes);
    }));

  it("la ventana vencida reinicia el contador", () =>
    as(anon, async (s) => {
      await repetir(s, LIMITE, FACTURA, [B_INVOICE_PAID]);
      await limitado(s, FACTURA, [B_INVOICE_PAID]);
      await fijarInicio(s, "invoice_link", B_TX_PAID, "11 minutes");
      expect((await s.try(FACTURA, [B_INVOICE_PAID])).ok).toBe(true);
      expect(await contador(s, "invoice_link", B_TX_PAID)).toBe(1);
    }));
});

describe.skipIf(!dbAvailable())("Límite de frecuencia: cancel_booking", () => {
  it("con el límite agotado no cancela la cita y responde rate_limited", () =>
    as(
      anon,
      async (s) => {
        const e = await limitado(s, CANCELAR, [CANCEL.token]);
        expect(e.message).toBe("rate_limited");
        const estado = await comoDueno(s, async () => (await s.rows<{ status: string }>("select status from public.appointments where id = $1", [CANCEL.appt]))[0].status);
        expect(estado).toBe("scheduled");
        expect(await contador(s, "booking_link", CANCEL.appt)).toBe(LIMITE);
      },
      async (s) => {
        await crearCitaCancelable(s);
        await s.query(
          "insert into public.link_rate_limit (scope, entity_id, window_started_at, hits) values ('booking_link', $1, now(), $2)",
          [CANCEL.appt, LIMITE],
        );
      },
    ));

  it("con margen cancela y cuenta contra el mismo contador de la cita", () =>
    as(anon, async (s) => {
      await s.query(VISTA, [CANCEL.token]);
      const [{ r }] = await s.rows<{ r: string }>(CANCELAR, [CANCEL.token]);
      expect(r).toBe("cancelled");
      expect(await contador(s, "booking_link", CANCEL.appt)).toBe(2);
    }, crearCitaCancelable));

  it("un token inexistente da not_found y no crea fila", () =>
    as(anon, async (s) => {
      const antes = await totalFilas(s);
      const [{ r }] = await s.rows<{ r: string }>("select public.cancel_booking(gen_random_uuid()) as r");
      expect(r).toBe("not_found");
      expect(await totalFilas(s)).toBe(antes);
    }));

  it("la ventana vencida permite cancelar de nuevo", () =>
    as(
      anon,
      async (s) => {
        await fijarInicio(s, "booking_link", CANCEL.appt, "11 minutes");
        const [{ r }] = await s.rows<{ r: string }>(CANCELAR, [CANCEL.token]);
        expect(r).toBe("cancelled");
        expect(await contador(s, "booking_link", CANCEL.appt)).toBe(1);
      },
      async (s) => {
        await crearCitaCancelable(s);
        await s.query(
          "insert into public.link_rate_limit (scope, entity_id, window_started_at, hits) values ('booking_link', $1, now(), $2)",
          [CANCEL.appt, LIMITE],
        );
      },
    ));
});

describe.skipIf(!dbAvailable())("Límite de frecuencia: errores y purga", () => {
  it("link_rate_limit_take rechaza un alcance desconocido (invalid_scope) y una entidad nula (invalid_entity)", () =>
    asOwner(async (s) => {
      expect(await errorOf(s, "select public.link_rate_limit_take('otro', gen_random_uuid())")).toBe("invalid_scope");
      expect(await errorOf(s, "select public.link_rate_limit_take('booking_link', null)")).toBe("invalid_entity");
    }));

  it("el dueño recibe 0 mientras cabe y segundos entre 1 y 600 al excederse", () =>
    asOwner(async (s) => {
      const id = "b0000000-0000-4000-8000-000000000e10";
      for (let i = 0; i < LIMITE; i++) {
        const [{ w }] = await s.rows<{ w: number }>("select public.link_rate_limit_take('invoice_link', $1) as w", [id]);
        expect(w).toBe(0);
      }
      const [{ w }] = await s.rows<{ w: number }>("select public.link_rate_limit_take('invoice_link', $1) as w", [id]);
      expect(w).toBeGreaterThanOrEqual(1);
      expect(w).toBeLessThanOrEqual(600);
    }));

  it("la tabla rechaza alcances fuera del check y contadores no positivos", () =>
    asOwner(async (s) => {
      const id = "b0000000-0000-4000-8000-000000000e11";
      expect(await errorOf(s, "insert into public.link_rate_limit values ('otro', $1, now(), 1)", [id])).toMatch(/check/);
      expect(await errorOf(s, "insert into public.link_rate_limit values ('booking_link', $1, now(), 0)", [id])).toMatch(/check/);
    }));

  it("purge_link_rate_limit borra solo filas de más de dos días", () =>
    asOwner(async (s) => {
      const ids = [1, 2, 3, 4].map((n) => `b0000000-0000-4000-8000-000000000e2${n}`);
      await s.query(
        `insert into public.link_rate_limit (scope, entity_id, window_started_at, hits) values
           ('booking_link', $1, now() - interval '47 hours', 3),
           ('invoice_link', $2, now() - interval '3 days', 3),
           ('booking_link', $3, now() - interval '23 hours', 3),
           ('invoice_link', $4, now(), 3)`,
        ids,
      );
      const [{ n }] = await s.rows<{ n: number }>("select public.purge_link_rate_limit(1000000) as n");
      expect(n).toBeGreaterThanOrEqual(1);
      const quedan = await s.rows<{ entity_id: string }>("select entity_id from public.link_rate_limit where entity_id = any($1) order by entity_id", [ids]);
      expect(quedan.map((f) => f.entity_id)).toEqual([ids[0], ids[2], ids[3]]);
    }));

  it("purge_link_rate_limit respeta el tamaño del lote", () =>
    asOwner(async (s) => {
      await s.query("delete from public.link_rate_limit");
      await s.query(
        `insert into public.link_rate_limit (scope, entity_id, window_started_at, hits)
         select 'booking_link', gen_random_uuid(), now() - interval '3 days', 1 from generate_series(1, 5)`,
      );
      const [{ n }] = await s.rows<{ n: number }>("select public.purge_link_rate_limit(3) as n");
      expect(n).toBe(3);
      expect((await s.rows("select 1 from public.link_rate_limit")).length).toBe(2);
    }));
});

describe.skipIf(!dbAvailable())("Límite de frecuencia: permisos", () => {
  const roles = ["anon", "authenticated", "service_role"] as const;
  const actor = (r: (typeof roles)[number]): Actor => (r === "anon" ? anon : { role: "authenticated", sub: B.user });

  for (const rol of roles) {
    it(`${rol} no puede escribir en link_rate_limit`, () =>
      as(actor(rol), async (s) => {
        if (rol === "service_role") await s.query("reset role; set local role service_role");
        const id = "b0000000-0000-4000-8000-000000000e30";
        expect(await errorOf(s, "insert into public.link_rate_limit values ('booking_link', $1, now(), 1)", [id])).toMatch(/permission denied/);
        expect(await errorOf(s, "update public.link_rate_limit set hits = 1")).toMatch(/permission denied/);
        expect(await errorOf(s, "delete from public.link_rate_limit")).toMatch(/permission denied/);
      }));

    it(`${rol} no puede ejecutar link_rate_limit_take ni purge_link_rate_limit`, () =>
      as(actor(rol), async (s) => {
        if (rol === "service_role") await s.query("reset role; set local role service_role");
        expect(await errorOf(s, "select public.link_rate_limit_take('booking_link', gen_random_uuid())")).toMatch(/permission denied/);
        expect(await errorOf(s, "select public.purge_link_rate_limit()")).toMatch(/permission denied/);
      }));
  }

  it("anon y authenticated no leen la tabla de contadores", () =>
    as(anon, async (s) => {
      expect(await errorOf(s, "select * from public.link_rate_limit")).toMatch(/permission denied/);
    }));

  it("la tabla tiene RLS activada y sin políticas", () =>
    asOwner(async (s) => {
      const [t] = await s.rows<{ rls: boolean }>("select relrowsecurity as rls from pg_class where oid = 'public.link_rate_limit'::regclass");
      expect(t.rls).toBe(true);
      expect(await s.rows("select 1 from pg_policies where tablename = 'link_rate_limit'")).toEqual([]);
    }));

  it("las tres funciones públicas siguen security definer, con search_path vacío y ejecutables por anon", () =>
    asOwner(async (s) => {
      const f = await s.rows<{ proname: string; secdef: boolean; config: string[] | null; anon: boolean }>(
        `select proname, prosecdef as secdef, proconfig as config, has_function_privilege('anon', oid, 'execute') as anon
         from pg_proc where pronamespace = 'public'::regnamespace
           and proname in ('booking_view', 'self_invoice_context', 'cancel_booking') order by proname`,
      );
      expect(f.map((x) => x.proname)).toEqual(["booking_view", "cancel_booking", "self_invoice_context"]);
      for (const x of f) {
        expect(x.secdef).toBe(true);
        expect(x.config).toContain('search_path=""');
        expect(x.anon).toBe(true);
      }
    }));

  it("las funciones internas son security definer con search_path vacío", () =>
    asOwner(async (s) => {
      const f = await s.rows<{ secdef: boolean; config: string[] | null }>(
        `select prosecdef as secdef, proconfig as config from pg_proc
         where pronamespace = 'public'::regnamespace and proname in ('link_rate_limit_take', 'purge_link_rate_limit')`,
      );
      expect(f).toHaveLength(2);
      for (const x of f) {
        expect(x.secdef).toBe(true);
        expect(x.config).toContain('search_path=""');
      }
    }));
});

// Concurrencia real: conexiones distintas con commit; limpia lo que escribe.
describe.skipIf(!dbAvailable())("Límite de frecuencia: concurrencia real", () => {
  const CC = {
    patient: "b0000000-0000-4000-8000-000000000e41",
    appt: "b0000000-0000-4000-8000-000000000e42",
    token: "b0000000-0000-4000-8000-000000000e43",
    tx: "b0000000-0000-4000-8000-000000000e44",
    invoice: "b0000000-0000-4000-8000-000000000e45",
  };

  async function limpiar() {
    const c = await getPool().connect();
    try {
      await c.query("begin");
      await c.query("alter table public.access_log disable trigger user");
      await c.query("delete from public.link_rate_limit where entity_id = any($1)", [[CC.appt, CC.tx]]);
      await c.query("delete from public.access_log where entity_id = any($1) or patient_id = $2", [[CC.appt, CC.tx], CC.patient]);
      await c.query("delete from public.transactions where id = $1", [CC.tx]);
      await c.query("delete from public.appointments where id = $1", [CC.appt]);
      await c.query("delete from public.patients where id = $1", [CC.patient]);
      await c.query("alter table public.access_log enable trigger user");
      await c.query("commit");
    } catch (e) {
      await c.query("rollback").catch(() => undefined);
      throw e;
    } finally {
      c.release();
    }
  }
  const reiniciarContador = () =>
    getPool().query("delete from public.link_rate_limit where entity_id = any($1)", [[CC.appt, CC.tx]]);
  const hits = async (scope: string, id: string) =>
    (await getPool().query("select hits from public.link_rate_limit where scope = $1 and entity_id = $2", [scope, id])).rows[0]?.hits ?? 0;

  beforeAll(async () => {
    await limpiar();
    const pool = getPool();
    await pool.query("insert into public.patients (id, doctor_id, first_name, last_name, date_of_birth) values ($1, $2, 'Carrera', 'Prueba', '1980-01-01')", [CC.patient, B.doctor]);
    await pool.query(
      `insert into public.appointments (id, doctor_id, patient_id, consultation_type_id, starts_at, ends_at, status, channel, booking_token)
       values ($1, $2, $3, $4, now() + interval '40 days', now() + interval '40 days 30 minutes', 'scheduled', 'phone', $5)`,
      [CC.appt, B.doctor, CC.patient, B_TYPE, CC.token],
    );
    await pool.query(
      `insert into public.transactions (id, doctor_id, appointment_id, patient_id, amount, status, method, invoice_token)
       values ($1, $2, $3, $4, 100000, 'paid', 'card', $5)`,
      [CC.tx, B.doctor, CC.appt, CC.patient, CC.invoice],
    );
  });
  afterAll(limpiar);

  /** Cuenta pasadas y limitadas: cada conexión lleva su propia transacción, así que el error se ve como excepción. */
  async function disparar(n: number, sql: string, token: string) {
    const conn = await Promise.allSettled(Array.from({ length: n }, () => concurrently(1, anon, sql, [token])));
    const ok = conn.filter((r) => r.status === "fulfilled").length;
    const limitadas = conn.filter((r) => r.status === "rejected" && /rate_limited/.test(String((r as PromiseRejectedResult).reason?.message))).length;
    return { ok, limitadas, otras: n - ok - limitadas };
  }

  it("40 llamadas simultáneas a booking_view desde cero dejan pasar exactamente 30", async () => {
    await reiniciarContador();
    const r = await disparar(40, VISTA, CC.token);
    expect(r).toEqual({ ok: LIMITE, limitadas: 10, otras: 0 });
    expect(await hits("booking_link", CC.appt)).toBe(LIMITE);
  });

  it("20 llamadas simultáneas con 15 ya tomadas dejan pasar exactamente 15", async () => {
    await reiniciarContador();
    await getPool().query("insert into public.link_rate_limit values ('booking_link', $1, now(), 15)", [CC.appt]);
    const r = await disparar(20, VISTA, CC.token);
    expect(r).toEqual({ ok: 15, limitadas: 5, otras: 0 });
    expect(await hits("booking_link", CC.appt)).toBe(LIMITE);
  });

  it("40 llamadas simultáneas a self_invoice_context dejan pasar exactamente 30", async () => {
    await reiniciarContador();
    const r = await disparar(40, FACTURA, CC.invoice);
    expect(r).toEqual({ ok: LIMITE, limitadas: 10, otras: 0 });
    expect(await hits("invoice_link", CC.tx)).toBe(LIMITE);
  });

  it("mezcla simultánea de lecturas y cancelaciones deja pasar exactamente 30 y limita 10", async () => {
    await reiniciarContador();
    await getPool().query("update public.appointments set status = 'scheduled', cancelled_at = null where id = $1", [CC.appt]);
    const [a, b] = await Promise.all([disparar(20, VISTA, CC.token), disparar(20, CANCELAR, CC.token)]);
    expect(a.otras + b.otras).toBe(0);
    expect(a.ok + b.ok).toBe(LIMITE);
    expect(a.limitadas + b.limitadas).toBe(10);
    expect(await hits("booking_link", CC.appt)).toBe(LIMITE);
  });
});
