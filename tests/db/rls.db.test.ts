import { afterAll, describe, expect, it } from "vitest";
import { A, B, as, asA, asAnon, closePool, dbAvailable, errorOf, type Session } from "./helpers";

afterAll(closePool);

const id = (prefix: "a" | "b", n: string) => `${prefix}0000000-0000-4000-8000-${n}`;

/** Una tabla con datos de un médico, y cómo insertar/editar una fila suya. */
type Spec = {
  table: string;
  /** Filas sembradas de cada consultorio. */
  count: number;
  ownId: string;
  otherId: string;
  /** Columna y valor para una edición inocua. */
  edit: [string, unknown];
  insert: (doctor: string, owner: "a" | "b") => { sql: string; params: unknown[] };
  /** Sin insert directo (T-034 y T-036): las altas van solo por funciones. */
  insertViaFunctionsOnly?: boolean;
  /** Sin ninguna columna editable para la app (facturas, T-036): `edit` falla por permiso. */
  readOnly?: boolean;
};

const tenantTables: Spec[] = [
  {
    table: "consultation_types",
    count: 2,
    ownId: id("a", "000000000003"),
    otherId: id("b", "000000000003"),
    edit: ["name", "Consulta renombrada"],
    insert: (doctor) => ({
      sql: "insert into public.consultation_types (doctor_id, name, duration_minutes, price_amount) values ($1, 'Consulta nueva', 20, 50000)",
      params: [doctor],
    }),
  },
  {
    table: "patients",
    count: 2,
    ownId: id("a", "000000000004"),
    otherId: id("b", "000000000004"),
    edit: ["first_name", "Renombrado"],
    insertViaFunctionsOnly: true,
    insert: (doctor) => ({
      sql: "insert into public.patients (doctor_id, first_name, last_name, date_of_birth) values ($1, 'Nuevo', 'Paciente', '2000-01-01')",
      params: [doctor],
    }),
  },
  {
    table: "appointments",
    count: 2,
    ownId: id("a", "000000000005"),
    otherId: id("b", "000000000005"),
    edit: ["status", "cancelled"],
    insertViaFunctionsOnly: true,
    insert: (doctor, o) => ({
      sql: `insert into public.appointments (doctor_id, patient_id, consultation_type_id, starts_at, ends_at)
            values ($1, $2, $3, '2027-03-01 16:00+00', '2027-03-01 16:30+00')`,
      params: [doctor, id(o, "000000000004"), id(o, "000000000003")],
    }),
  },
  {
    table: "transactions",
    count: 2,
    ownId: id("a", "000000000006"),
    otherId: id("b", "000000000006"),
    edit: ["status", "refunded"],
    insertViaFunctionsOnly: true,
    // Usa la cita extra 0205 que crea `conCitaLibre`.
    insert: (doctor, o) => ({
      sql: `insert into public.transactions (doctor_id, appointment_id, patient_id, amount, status, method)
            values ($1, $2, $3, 50000, 'paid', 'cash')`,
      params: [doctor, id(o, "000000000205"), id(o, "000000000004")],
    }),
  },
  {
    table: "invoices",
    count: 1,
    ownId: id("a", "000000000007"),
    otherId: id("b", "000000000007"),
    edit: ["folio", "A-9999"],
    insertViaFunctionsOnly: true,
    readOnly: true,
    // Usa la transacción extra 0206 que crea `conCitaLibre`.
    insert: (doctor, o) => ({
      sql: `insert into public.invoices (doctor_id, transaction_id, patient_id, folio, uuid, receiver_rfc, receiver_name,
              receiver_tax_regime, receiver_postal_code, receiver_cfdi_use, receiver_email, subtotal_amount)
            values ($1, $2, $3, 'X-1', 'uuid-x', 'XAXX010101000', 'Receptor', '616', '64000', 'D01', 'r@ejemplo.test', 1000)`,
      params: [doctor, id(o, "000000000206"), id(o, "000000000004")],
    }),
  },
  {
    table: "calendar_events",
    count: 2,
    ownId: id("a", "000000000008"),
    otherId: id("b", "000000000008"),
    edit: ["title", "Evento renombrado"],
    insert: (doctor) => ({
      sql: `insert into public.calendar_events (doctor_id, external_uid, starts_at, ends_at)
            values ($1, 'nuevo', '2027-03-01 10:00+00', '2027-03-01 11:00+00')`,
      params: [doctor],
    }),
  },
];

/** Escenario para insertar en citas/cobros/facturas: una cita y un cobro libres por consultorio. */
async function conCitaLibre(s: Session) {
  for (const o of ["a", "b"] as const) {
    await s.query(
      `insert into public.appointments (id, doctor_id, patient_id, consultation_type_id, starts_at, ends_at)
       values ($1, $2, $3, $4, '2026-03-01 16:00+00', '2026-03-01 16:30+00')`,
      [id(o, "000000000205"), id(o, "000000000002"), id(o, "000000000004"), id(o, "000000000003")],
    );
    await s.query(
      `insert into public.appointments (id, doctor_id, patient_id, consultation_type_id, starts_at, ends_at)
       values ($1, $2, $3, $4, '2026-03-02 16:00+00', '2026-03-02 16:30+00')`,
      [id(o, "000000000305"), id(o, "000000000002"), id(o, "000000000004"), id(o, "000000000003")],
    );
    await s.query(
      `insert into public.transactions (id, doctor_id, appointment_id, patient_id, amount, status, method)
       values ($1, $2, $3, $4, 1000, 'paid', 'cash')`,
      [id(o, "000000000206"), id(o, "000000000002"), id(o, "000000000305"), id(o, "000000000004")],
    );
  }
}

const allTables = ["clinics", "doctors", ...tenantTables.map((t) => t.table), ] as const;

describe.skipIf(!dbAvailable())("RLS: un médico solo ve y edita lo de su consultorio", () => {
  describe("consultorio y perfil", () => {
    it("el médico A ve solo su consultorio", () =>
      asA(async (s) => {
        const rows = await s.rows<{ id: string }>("select id from public.clinics");
        expect(rows.map((r) => r.id)).toEqual([A.clinic]);
      }));

    it("el médico A ve solo su propio perfil", () =>
      asA(async (s) => {
        const rows = await s.rows<{ id: string }>("select id from public.doctors");
        expect(rows.map((r) => r.id)).toEqual([A.doctor]);
      }));

    it("el médico B ve solo su consultorio y su perfil", async () => {
      await as({ role: "authenticated", sub: B.user }, async (s) => {
        expect((await s.rows<{ id: string }>("select id from public.clinics")).map((r) => r.id)).toEqual([B.clinic]);
        expect((await s.rows<{ id: string }>("select id from public.doctors")).map((r) => r.id)).toEqual([B.doctor]);
      });
    });

    it("el médico A puede editar su consultorio y su perfil", () =>
      asA(async (s) => {
        const c = await s.query("update public.clinics set name = 'Consultorio renombrado' where id = $1", [A.clinic]);
        const d = await s.query("update public.doctors set phone = '+528199999999' where id = $1", [A.doctor]);
        expect(c.rowCount).toBe(1);
        expect(d.rowCount).toBe(1);
      }));

    it("el médico A no puede editar el consultorio de otro médico", () =>
      asA(async (s) => {
        const r = await s.query("update public.clinics set name = 'Cambiado' where id = $1", [B.clinic]);
        expect(r.rowCount).toBe(0);
        await s.query("reset role");
        const [row] = await s.rows<{ name: string }>("select name from public.clinics where id = $1", [B.clinic]);
        expect(row.name).toBe("Consultorio Ficticio Frontera");
      }));

    it("el médico A no puede editar el perfil de otro médico", () =>
      asA(async (s) => {
        const r = await s.query("update public.doctors set phone = '+520000000000' where id = $1", [B.doctor]);
        expect(r.rowCount).toBe(0);
      }));

    it("el médico no puede crear consultorios ni perfiles directamente (el alta va por la función)", () =>
      asA(async (s) => {
        expect(await errorOf(s, "insert into public.clinics (name) values ('Otro consultorio')")).toMatch(/permission denied/);
        expect(
          await errorOf(s, "insert into public.doctors (user_id, clinic_id, full_name) values ($1, $2, 'Intruso')", [A.user, B.clinic]),
        ).toMatch(/permission denied/);
      }));

    it("el médico no puede borrar su consultorio ni su perfil directamente", () =>
      asA(async (s) => {
        for (const sql of ["delete from public.clinics", "delete from public.doctors"]) {
          expect(await errorOf(s, sql)).toMatch(/permission denied/);
        }
        await s.query("reset role");
        const [{ n }] = await s.rows<{ n: string }>("select count(*) as n from public.doctors");
        expect(Number(n)).toBe(2);
      }));
  });

  describe.each(tenantTables)("$table", (spec) => {
    it("el médico A ve solo sus filas", () =>
      asA(async (s) => {
        const rows = await s.rows<{ id: string }>(`select id from public.${spec.table}`);
        expect(rows).toHaveLength(spec.count);
        expect(rows.every((r) => r.id.startsWith("a"))).toBe(true);
      }));

    it("el médico A no ve la fila de B aunque pida su identificador", () =>
      asA(async (s) => {
        const rows = await s.rows(`select id from public.${spec.table} where id = $1`, [spec.otherId]);
        expect(rows).toEqual([]);
      }));

    it("el médico A puede crear (salvo lo que va solo por funciones) y editar (salvo facturas) filas propias", () =>
      asA(
        async (s) => {
          const ins = spec.insert(A.doctor, "a");
          if (spec.insertViaFunctionsOnly) {
            expect(await errorOf(s, ins.sql, ins.params)).toMatch(/permission denied/);
          } else {
            expect((await s.query(ins.sql, ins.params)).rowCount).toBe(1);
          }
          const [col, value] = spec.edit;
          const sql = `update public.${spec.table} set ${col} = $1 where id = $2`;
          if (spec.readOnly) {
            expect(await errorOf(s, sql, [value, spec.ownId])).toMatch(/permission denied/);
          } else {
            expect((await s.query(sql, [value, spec.ownId])).rowCount).toBe(1);
          }
        },
        conCitaLibre,
      ));

    it("el médico A no puede crear filas a nombre de otro médico", () =>
      asA(async (s) => {
        const ins = spec.insert(B.doctor, "b");
        const msg = await errorOf(s, ins.sql, ins.params);
        expect(msg).toMatch(spec.insertViaFunctionsOnly ? /permission denied/ : /row-level security/);
      }, conCitaLibre));

    it("el médico A no puede editar filas de otro médico", () =>
      asA(async (s) => {
        const [col, value] = spec.edit;
        const sql = `update public.${spec.table} set ${col} = $1 where id = $2`;
        if (spec.readOnly) {
          expect(await errorOf(s, sql, [value, spec.otherId])).toMatch(/permission denied/);
        } else {
          expect((await s.query(sql, [value, spec.otherId])).rowCount).toBe(0);
        }
      }));

    it("el médico A no puede borrar filas de otro médico", () =>
      asA(async (s) => {
        const r = await s.query(`delete from public.${spec.table} where id = $1`, [spec.otherId]);
        expect(r.rowCount).toBe(0);
        await s.query("reset role");
        const rows = await s.rows(`select id from public.${spec.table} where id = $1`, [spec.otherId]);
        expect(rows).toHaveLength(1);
      }));

    it("el médico A no puede pasar una fila suya al otro consultorio", () =>
      asA(async (s) => {
        const msg = await errorOf(s, `update public.${spec.table} set doctor_id = $1 where id = $2`, [B.doctor, spec.ownId]);
        // patients, citas, cobros y facturas: doctor_id no está entre las columnas editables (T-034, T-036).
        expect(msg).toMatch(spec.insertViaFunctionsOnly ? /permission denied/ : /row-level security/);
      }));
  });

  // La llave foránea que lo impide se prueba como dueño en cross-references.db.test.ts.
  it("el médico no puede crear una cita directamente, tampoco con el paciente de otro médico", () =>
    asA(async (s) => {
      const msg = await errorOf(
        s,
        `insert into public.appointments (doctor_id, patient_id, consultation_type_id, starts_at, ends_at)
         values ($1, $2, $3, '2027-03-01 16:00+00', '2027-03-01 16:30+00')`,
        [A.doctor, id("b", "000000000004"), id("a", "000000000003")],
      );
      expect(msg).toMatch(/permission denied/);
    }));

  it("el médico A puede borrar un evento de calendario propio", () =>
    asA(async (s) => {
      const r = await s.query("delete from public.calendar_events where id = $1", [id("a", "000000000008")]);
      expect(r.rowCount).toBe(1);
    }));

  it("un usuario sin consultorio no ve ni edita nada", async () => {
    await as({ role: "authenticated", sub: "d0000000-0000-4000-8000-0000000000d1" }, async (s) => {
      for (const t of allTables) {
        expect(await s.rows(`select 1 from public.${t}`)).toEqual([]);
      }
    });
  });
});

describe.skipIf(!dbAvailable())("RLS: un visitante sin sesión no lee tablas", () => {
  // Sin privilegio de lectura para anon (T-036): fichas, citas, cobros y facturas.
  const SIN_SELECT_ANON = ["patients", "appointments", "transactions", "invoices"];

  it.each(allTables)("anon no lee %s directamente", (table) =>
    asAnon(async (s) => {
      if (SIN_SELECT_ANON.includes(table)) {
        expect(await errorOf(s, `select * from public.${table}`)).toMatch(/permission denied/);
        return;
      }
      // En el resto el mecanismo es RLS (0 filas).
      const r = await s.try(`select * from public.${table}`);
      expect(r.ok && r.res.rowCount === 0, `anon debe ver 0 filas por RLS en ${table}`).toBe(true);
    }),
  );

  it.each(allTables)("anon no puede editar ni borrar filas de %s", (table) =>
    asAnon(async (s) => {
      if (table === "doctors" || table === "clinics") {
        // La migración T-021 retira UPDATE/DELETE a anon: falla por permiso, no por RLS.
        expect(await errorOf(s, `update public.${table} set id = id`)).toMatch(/permission denied/);
        expect(await errorOf(s, `delete from public.${table}`)).toMatch(/permission denied/);
        return;
      }
      if (SIN_SELECT_ANON.includes(table)) {
        // T-034 y T-036 retiran UPDATE, SELECT y DELETE a anon: falla por permiso.
        expect(await errorOf(s, `update public.${table} set id = id`)).toMatch(/permission denied/);
        expect(await errorOf(s, `delete from public.${table}`)).toMatch(/permission denied/);
        return;
      } else {
        const upd = await s.try(`update public.${table} set id = id`);
        expect(upd.ok && upd.res.rowCount === 0, `anon debe afectar 0 filas por RLS en ${table}`).toBe(true);
      }
      const del = await s.try(`delete from public.${table}`);
      expect(del.ok && del.res.rowCount === 0, `anon debe afectar 0 filas por RLS en ${table}`).toBe(true);
    }),
  );

  it.each(tenantTables)("anon no puede insertar en $table", (spec) =>
    as({ role: "anon" }, async (s) => {
      const ins = spec.insert(B.doctor, "b");
      expect(await errorOf(s, ins.sql, ins.params)).toMatch(/row-level security|permission denied/);
    }, conCitaLibre),
  );

  it("anon no puede crear consultorios ni perfiles", () =>
    asAnon(async (s) => {
      expect(await errorOf(s, "insert into public.clinics (name) values ('X')")).toMatch(/permission denied/);
      expect(
        await errorOf(s, "insert into public.doctors (user_id, clinic_id, full_name) values ($1, $2, 'X')", [B.user, B.clinic]),
      ).toMatch(/permission denied/);
    }));

  it("anon no puede crear pacientes directamente", () =>
    asAnon(async (s) => {
      expect(
        await errorOf(
          s,
          "insert into public.patients (doctor_id, first_name, last_name, date_of_birth) values ($1, 'X', 'Y', '2000-01-01')",
          [B.doctor],
        ),
      ).toMatch(/permission denied|row-level security/);
    }));

  it("anon no puede ejecutar las funciones internas ni el alta de consultorio", () =>
    asAnon(async (s) => {
      expect(await errorOf(s, "select public.current_doctor_id()")).toMatch(/permission denied/);
      expect(await errorOf(s, "select public.available_doctor_slug('x', null)")).toMatch(/permission denied/);
      expect(await errorOf(s, "select public.create_my_practice('Dr X', 'Dr.', '', '', 'Clínica', 'Tijuana')")).toMatch(/permission denied/);
    }));

  it("anon no lee access_log directamente ni ejecuta las funciones de la bitácora", () =>
    asAnon(async (s) => {
      expect(await errorOf(s, "select * from public.access_log")).toMatch(/permission denied/);
      for (const fn of [
        "public.record_view('patient', gen_random_uuid())",
        "public.purge_access_log()",
        "public.access_log_write()",
        "public.access_log_retention()",
        "public.access_log_reject_change()",
        "public.access_log_reject_recent_delete()",
        "public.access_log_public_view(gen_random_uuid(), 'patient', gen_random_uuid(), null, 'app')",
      ]) {
        expect(await errorOf(s, `select ${fn}`), fn).toMatch(/permission denied/);
      }
    }));

  it("el médico autenticado no puede ejecutar las funciones internas de la bitácora", () =>
    asA(async (s) => {
      for (const fn of [
        "public.purge_access_log()",
        "public.access_log_write()",
        "public.access_log_retention()",
        "public.access_log_reject_change()",
        "public.access_log_reject_recent_delete()",
        "public.access_log_public_view(gen_random_uuid(), 'patient', gen_random_uuid(), null, 'app')",
      ]) {
        expect(await errorOf(s, `select ${fn}`), fn).toMatch(/permission denied/);
      }
    }));

  it("anon y el médico no pueden ejecutar las funciones internas del consentimiento ni la purga", async () => {
    const funciones = [
      "public.privacy_consent_policy()",
      "public.privacy_notice_accepts('2026-12')",
      "public.privacy_consent_needs_new(gen_random_uuid(), gen_random_uuid(), true, '2026-12')",
      "public.privacy_consent_retention()",
      "public.privacy_consents_reject_change()",
      "public.privacy_consents_reject_recent_delete()",
      "public.purge_privacy_consents()",
    ];
    for (const entrar of [asAnon, asA]) {
      await entrar(async (s) => {
        for (const fn of funciones) expect(await errorOf(s, `select ${fn}`), fn).toMatch(/permission denied/);
      });
    }
  });

  it("anon no lee ni escribe las tablas del consentimiento", () =>
    asAnon(async (s) => {
      for (const t of ["privacy_consents", "privacy_notice_versions"]) {
        expect(await errorOf(s, `select * from public.${t}`), t).toMatch(/permission denied/);
        expect(await errorOf(s, `delete from public.${t}`), t).toMatch(/permission denied/);
      }
    }));

  it("el médico autenticado no puede ejecutar la función del trigger de slug", () =>
    asA(async (s) => {
      expect(await errorOf(s, "select public.doctors_default_slug()")).toMatch(/permission denied/);
    }));
});
