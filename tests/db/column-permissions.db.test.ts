import { afterAll, describe, expect, it } from "vitest";
import { A, B, C, asA, asAnon, asC, asOwner, closePool, dbAvailable, errorOf } from "./helpers";

afterAll(closePool);

const PROTECTED_DOCTOR_COLUMNS = ["id", "user_id", "clinic_id", "created_at"];

// Columnas que la app escribe en Ajustes (T-021).
const editableDoctorColumns: [string, string, unknown][] = [
  ["title", "$1", "Dra."],
  ["full_name", "$1", "Ana Editada"],
  ["specialty", "$1", "Cardiología"],
  ["phone", "$1", "+528100000099"],
  ["billing_legal_name", "$1", "Ana Editada SA"],
  ["billing_rfc", "$1", "XEXX010101000"],
  ["billing_tax_regime", "$1", "621"],
  ["billing_postal_code", "$1", "64000"],
  ["license_number", "$1", "1234567"],
  ["billing_address", "$1", "Calle Tres 300"],
  ["slug", "$1", "dra-ana-nueva"],
  ["bio", "$1", "Biografía de prueba"],
  ["schedule", "$1::jsonb", '{"1":[["09:00","12:00"]]}'],
  ["booking_notice_minutes", "$1", 60],
  ["booking_horizon_days", "$1", 60],
  ["published", "$1", true],
];

const editableClinicColumns: [string, unknown][] = [
  ["name", "Consultorio nuevo"],
  ["city", "Guadalajara"],
  ["time_zone", "America/Mexico_City"],
  ["address", "Avenida Cuatro 400"],
];

describe.skipIf(!dbAvailable())("Columnas editables de doctors y clinics (T-021)", () => {
  describe("lo que la app sí edita", () => {
    it.each(editableDoctorColumns)("el médico puede actualizar doctors.%s de su perfil", (col, expr, value) =>
      asA(async (s) => {
        const r = await s.query(`update public.doctors set ${col} = ${expr} where id = $2`, [value, A.doctor]);
        expect(r.rowCount).toBe(1);
      }),
    );

    it.each(editableClinicColumns)("el médico puede actualizar clinics.%s de su consultorio", (col, value) =>
      asA(async (s) => {
        const r = await s.query(`update public.clinics set ${col} = $1 where id = $2`, [value, A.clinic]);
        expect(r.rowCount).toBe(1);
      }),
    );

    it("el médico puede actualizar varias columnas del perfil en una sola sentencia", () =>
      asA(async (s) => {
        const r = await s.query(
          "update public.doctors set full_name = 'Ana Combinada', phone = '+528100000011', published = true where user_id = $1",
          [A.user],
        );
        expect(r.rowCount).toBe(1);
      }));
  });

  describe("lo que nadie edita desde la app", () => {
    it("el médico no puede cambiar el consultorio de su perfil", () =>
      asA(async (s) => {
        expect(await errorOf(s, "update public.doctors set clinic_id = $1 where id = $2", [B.clinic, A.doctor])).toMatch(/permission denied/);
        await s.query("reset role");
        const [row] = await s.rows<{ clinic_id: string }>("select clinic_id from public.doctors where id = $1", [A.doctor]);
        expect(row.clinic_id).toBe(A.clinic);
      }));

    it("el médico no puede cambiar el usuario dueño de su perfil", () =>
      asA(async (s) => {
        expect(await errorOf(s, "update public.doctors set user_id = $1 where id = $2", [C.user, A.doctor])).toMatch(/permission denied/);
        await s.query("reset role");
        const [row] = await s.rows<{ user_id: string }>("select user_id from public.doctors where id = $1", [A.doctor]);
        expect(row.user_id).toBe(A.user);
      }));

    it("el médico no puede cambiar el identificador de su perfil", () =>
      asA(async (s) => {
        expect(await errorOf(s, "update public.doctors set id = gen_random_uuid() where id = $1", [A.doctor])).toMatch(/permission denied/);
      }));

    it("el médico no puede cambiar el identificador de su consultorio", () =>
      asA(async (s) => {
        expect(await errorOf(s, "update public.clinics set id = gen_random_uuid() where id = $1", [A.clinic])).toMatch(/permission denied/);
      }));

    it("el médico no puede cambiar la fecha de alta de su perfil ni de su consultorio", () =>
      asA(async (s) => {
        expect(await errorOf(s, "update public.doctors set created_at = now() where id = $1", [A.doctor])).toMatch(/permission denied/);
        expect(await errorOf(s, "update public.clinics set created_at = now() where id = $1", [A.clinic])).toMatch(/permission denied/);
      }));

    it("el médico no puede editar el consultorio de otro médico", () =>
      asA(async (s) => {
        const r = await s.query("update public.clinics set name = 'Cambiado', address = 'Otra' where id = $1", [B.clinic]);
        expect(r.rowCount).toBe(0);
      }));

    it("el médico no puede editar el perfil de otro médico", () =>
      asA(async (s) => {
        const r = await s.query("update public.doctors set published = false, bio = 'x' where id = $1", [B.doctor]);
        expect(r.rowCount).toBe(0);
      }));

    it("anon no puede editar doctors ni clinics", () =>
      asAnon(async (s) => {
        for (const sql of [
          "update public.doctors set bio = 'x'",
          "update public.clinics set name = 'x'",
          "update public.doctors set clinic_id = clinic_id",
        ]) {
          expect(await errorOf(s, sql)).toMatch(/permission denied/);
        }
      }));
  });

  describe("permisos y reglas en el catálogo", () => {
    it.each([
      ["doctors", PROTECTED_DOCTOR_COLUMNS],
      ["clinics", ["id", "created_at"]],
    ])("authenticated y anon no tienen permiso de UPDATE sobre las llaves de %s", (table, columns) =>
      asOwner(async (s) => {
        for (const role of ["authenticated", "anon"]) {
          for (const col of columns) {
            const [{ ok }] = await s.rows<{ ok: boolean }>(
              "select has_column_privilege($1, $2, $3, 'UPDATE') as ok",
              [role, `public.${table}`, col],
            );
            expect(ok, `${role} puede actualizar ${table}.${col}`).toBe(false);
          }
        }
      }),
    );

    it("authenticated y anon no tienen insert ni delete directos en doctors y clinics", () =>
      asOwner(async (s) => {
        for (const role of ["authenticated", "anon"]) {
          for (const table of ["doctors", "clinics"]) {
            for (const priv of ["INSERT", "DELETE"]) {
              const [{ ok }] = await s.rows<{ ok: boolean }>("select has_table_privilege($1, $2, $3) as ok", [
                role,
                `public.${table}`,
                priv,
              ]);
              expect(ok, `${role} tiene ${priv} en ${table}`).toBe(false);
            }
          }
        }
      }));

    it("la política de actualización de consultorios valida también la fila nueva", () =>
      asOwner(async (s) => {
        const rows = await s.rows<{ with_check: string | null }>(
          "select with_check from pg_policies where schemaname = 'public' and tablename = 'clinics' and cmd = 'UPDATE'",
        );
        expect(rows).toHaveLength(1);
        expect(rows[0].with_check).not.toBeNull();
      }));

    // Con el permiso de columna concedido a propósito (solo dentro de la transacción revertida), el
    // bloqueo ya no viene de los privilegios: lo da el `with check` de la política. La política deja
    // pasar `using` (la fila es suya) y rechaza la fila nueva porque su id ya no es el del perfil.
    // Ojo: en un update, Postgres también aplica a la fila nueva la política de lectura (select), que
    // daría el mismo mensaje y taparía al `with check`. Por eso el escenario sustituye, solo en la
    // transacción revertida, la política de lectura por una abierta: así solo el `with check` puede
    // rechazar. El error de RLS ocurre antes que cualquier llave foránea, que se revisa después.
    it("el `with check` de la política impide al médico cambiar el id de su consultorio aunque tuviera el permiso de columna", () =>
      asA(
        async (s) => {
          const msg = await errorOf(s, "update public.clinics set id = gen_random_uuid() where id = $1", [A.clinic]);
          expect(msg).toMatch(/new row violates row-level security policy/);
        },
        async (s) => {
          await s.query("grant update (id) on public.clinics to authenticated");
          await s.query('drop policy "clinic: el médico ve su consultorio" on public.clinics');
          await s.query("create policy lectura_abierta_de_prueba on public.clinics for select to authenticated using (true)");
        },
      ));

    it("el vínculo del perfil con su consultorio y su usuario no cambia ni para el dueño de la tabla", () =>
      asOwner(async (s) => {
        expect(await errorOf(s, "update public.doctors set clinic_id = $1 where id = $2", [B.clinic, A.doctor])).toMatch(
          /doctor_identity_immutable/,
        );
        expect(await errorOf(s, "update public.doctors set user_id = $1 where id = $2", [C.user, A.doctor])).toMatch(
          /doctor_identity_immutable/,
        );
        expect(await errorOf(s, "update public.doctors set id = gen_random_uuid() where id = $1", [A.doctor])).toMatch(
          /doctor_identity_immutable/,
        );
      }));

    it("el dueño de la tabla sí puede cambiar otras columnas del perfil", () =>
      asOwner(async (s) => {
        const r = await s.query("update public.doctors set phone = '+528100000077' where id = $1", [A.doctor]);
        expect(r.rowCount).toBe(1);
      }));
  });

  describe("las funciones de la app siguen funcionando", () => {
    it("el alta de consultorio crea consultorio, perfil y tipos de consulta", () =>
      asC(async (s) => {
        const [{ id }] = await s.rows<{ id: string }>(
          "select public.create_my_practice('Dr. Nuevo', 'Dr.', 'Pediatría', '+528100000000', 'Consultorio Nuevo', 'Tijuana', 'America/Tijuana') as id",
        );
        const [doc] = await s.rows<{ id: string }>("select id from public.doctors");
        expect(doc.id).toBe(id);
        expect(await s.rows("select 1 from public.consultation_types")).toHaveLength(4);
      }));

    it("un perfil nuevo recibe su dirección pública (slug) automática", () =>
      asC(async (s) => {
        await s.query("select public.create_my_practice('Lucía Ejemplo', 'Dra.', '', '', 'Consultorio', 'Monterrey')");
        const [row] = await s.rows<{ slug: string }>("select slug from public.doctors");
        expect(row.slug).toBe("dra-lucia-ejemplo");
      }));
  });
});

// T-034: en patients el médico solo edita los datos de la persona. El id, el médico y la fecha de
// alta no cambian: la bitácora y los consentimientos guardan el id de la ficha y sobreviven a ella.
const A_PATIENT = "a0000000-0000-4000-8000-000000000004";
const A_OTHER_PATIENT = "a0000000-0000-4000-8000-000000000104";
const PROTECTED_PATIENT_COLUMNS: [string, unknown][] = [
  ["id", "a0000000-0000-4000-8000-000000000999"],
  ["doctor_id", "a0000000-0000-4000-8000-000000000002"],
  ["created_at", "2026-01-01T00:00:00Z"],
];
const editablePatientColumns: [string, unknown][] = [
  ["first_name", "Editado"],
  ["last_name", "Ficticio Editado"],
  ["date_of_birth", "1980-05-11"],
  ["email", "editado@ejemplo.test"],
  ["phone", "+528111111119"],
];

describe.skipIf(!dbAvailable())("Columnas editables de patients (T-034)", () => {
  it.each(editablePatientColumns)("el médico puede actualizar %s de su ficha", (col, value) =>
    asA(async (s) => {
      const r = await s.query(`update public.patients set ${col} = $1 where id = $2`, [value, A_PATIENT]);
      expect(r.rowCount).toBe(1);
    }));

  it.each(PROTECTED_PATIENT_COLUMNS)("el médico no puede cambiar %s de su ficha", (col, value) =>
    asA(async (s) => {
      expect(await errorOf(s, `update public.patients set ${col} = $1 where id = $2`, [value, A_PATIENT])).toMatch(/permission denied/);
    }));

  it("el médico no puede pasar el id de una ficha borrada a otra de sus fichas", () =>
    asA(async (s) => {
      await s.query("delete from public.patients where id = $1", [A_PATIENT]);
      expect(await errorOf(s, "update public.patients set id = $1 where id = $2", [A_PATIENT, A_OTHER_PATIENT])).toMatch(/permission denied/);
    }));

  it("anon no puede actualizar ninguna columna de patients", () =>
    asAnon(async (s) => {
      expect(await errorOf(s, "update public.patients set first_name = 'X'")).toMatch(/permission denied/);
    }));

  it("en el catálogo, authenticated solo tiene UPDATE en las columnas de datos de la persona y anon en ninguna", () =>
    asOwner(async (s) => {
      const rows = await s.rows<{ col: string; auth: boolean; anon: boolean }>(
        `select a.attname as col,
                has_column_privilege('authenticated', 'public.patients', a.attname, 'UPDATE') as auth,
                has_column_privilege('anon', 'public.patients', a.attname, 'UPDATE') as anon
         from pg_attribute a
         where a.attrelid = 'public.patients'::regclass and a.attnum > 0 and not a.attisdropped
         order by a.attname`,
      );
      expect(rows.filter((r) => r.auth).map((r) => r.col)).toEqual(["date_of_birth", "email", "first_name", "last_name", "phone"]);
      expect(rows.some((r) => r.anon)).toBe(false);
      expect(rows.map((r) => r.col)).toEqual(expect.arrayContaining(["id", "doctor_id", "created_at"]));
    }));
});

// T-036: citas, cobros y facturas con el mismo criterio. Sin insert directo; en update solo las
// columnas que la app podrá editar. Ids, médico, paciente, referencias, tokens de los enlaces
// públicos y fechas de alta nunca cambian desde la API; una factura emitida no se edita.
const A_APPT = "a0000000-0000-4000-8000-000000000005";
const A_TX = "a0000000-0000-4000-8000-000000000006";
const A_INVOICE = "a0000000-0000-4000-8000-000000000007";
const EDITABLE_RECORD_COLUMNS: Record<string, string[]> = {
  appointments: [
    "cancelled_at", "consultation_type_id", "ends_at", "modality", "reminder_confirmed_at", "reminder_sent_at", "starts_at", "status",
  ],
  transactions: ["amount", "method", "settled_at", "status"],
  invoices: [],
};
const editableRecordValues: [string, string, string, unknown][] = [
  ["appointments", A_APPT, "consultation_type_id", "a0000000-0000-4000-8000-000000000103"],
  ["appointments", A_APPT, "starts_at", "2026-01-12T15:30:00Z"],
  ["appointments", A_APPT, "ends_at", "2026-01-12T16:45:00Z"],
  ["appointments", A_APPT, "status", "no_show"],
  ["appointments", A_APPT, "modality", "video"],
  ["appointments", A_APPT, "reminder_sent_at", "2026-01-11T16:00:00Z"],
  ["appointments", A_APPT, "reminder_confirmed_at", "2026-01-11T17:00:00Z"],
  ["appointments", A_APPT, "cancelled_at", "2026-01-11T18:00:00Z"],
  ["transactions", A_TX, "amount", 95000],
  ["transactions", A_TX, "status", "refunded"],
  ["transactions", A_TX, "method", "cash"],
  ["transactions", A_TX, "settled_at", "2026-01-13T16:00:00Z"],
];
const protectedRecordValues: [string, string, string, unknown][] = [
  ["appointments", A_APPT, "id", "a0000000-0000-4000-8000-000000000999"],
  ["appointments", A_APPT, "doctor_id", "a0000000-0000-4000-8000-000000000002"],
  ["appointments", A_APPT, "patient_id", "a0000000-0000-4000-8000-000000000104"],
  ["appointments", A_APPT, "channel", "walk_in"],
  ["appointments", A_APPT, "external_booking_id", "DOC-1234567"],
  ["appointments", A_APPT, "booking_token", "a0000000-0000-4000-8000-0000000009f5"],
  ["appointments", A_APPT, "created_at", "2026-01-01T00:00:00Z"],
  ["transactions", A_TX, "id", "a0000000-0000-4000-8000-000000000999"],
  ["transactions", A_TX, "doctor_id", "a0000000-0000-4000-8000-000000000002"],
  ["transactions", A_TX, "appointment_id", "a0000000-0000-4000-8000-000000000105"],
  ["transactions", A_TX, "patient_id", "a0000000-0000-4000-8000-000000000104"],
  ["transactions", A_TX, "currency", "USD"],
  ["transactions", A_TX, "created_at", "2026-01-01T00:00:00Z"],
  ["transactions", A_TX, "invoice_token", "a0000000-0000-4000-8000-0000000009e6"],
  ["invoices", A_INVOICE, "id", "a0000000-0000-4000-8000-000000000999"],
  ["invoices", A_INVOICE, "doctor_id", "a0000000-0000-4000-8000-000000000002"],
  ["invoices", A_INVOICE, "transaction_id", "a0000000-0000-4000-8000-000000000106"],
  ["invoices", A_INVOICE, "patient_id", "a0000000-0000-4000-8000-000000000104"],
  ["invoices", A_INVOICE, "folio", "A-9999"],
  ["invoices", A_INVOICE, "uuid", "uuid-otro"],
  ["invoices", A_INVOICE, "receiver_rfc", "XEXX010101000"],
  ["invoices", A_INVOICE, "subtotal_amount", 1],
  ["invoices", A_INVOICE, "issued_at", "2026-01-01T00:00:00Z"],
];

describe.skipIf(!dbAvailable())("Columnas editables de citas, cobros y facturas (T-036)", () => {
  it.each(editableRecordValues)("el médico puede actualizar %s de su registro (%s) · %s", (table, id, col, value) =>
    asA(async (s) => {
      const r = await s.query(`update public.${table} set ${col} = $1 where id = $2`, [value, id]);
      expect(r.rowCount).toBe(1);
    }));

  it.each(protectedRecordValues)("el médico no puede cambiar %s (%s) · %s", (table, id, col, value) =>
    asA(async (s) => {
      expect(await errorOf(s, `update public.${table} set ${col} = $1 where id = $2`, [value, id])).toMatch(/permission denied/);
    }));

  it.each(["appointments", "transactions", "invoices"])("anon no puede actualizar ninguna columna de %s", (table) =>
    asAnon(async (s) => {
      expect(await errorOf(s, `update public.${table} set id = id`)).toMatch(/permission denied/);
    }));

  it.each(Object.entries(EDITABLE_RECORD_COLUMNS))(
    "en el catálogo, authenticated solo tiene UPDATE en las columnas editables de %s y anon en ninguna",
    (table, editable) =>
      asOwner(async (s) => {
        const rows = await s.rows<{ col: string; auth: boolean; anon: boolean }>(
          `select a.attname as col,
                  has_column_privilege('authenticated', $1::regclass, a.attname, 'UPDATE') as auth,
                  has_column_privilege('anon', $1::regclass, a.attname, 'UPDATE') as anon
           from pg_attribute a
           where a.attrelid = $1::regclass and a.attnum > 0 and not a.attisdropped
           order by a.attname`,
          [`public.${table}`],
        );
        expect(rows.filter((r) => r.auth).map((r) => r.col)).toEqual(editable);
        expect(rows.some((r) => r.anon)).toBe(false);
      }),
  );

  it("ni anon ni authenticated tienen INSERT en citas, cobros y facturas", () =>
    asOwner(async (s) => {
      const rows = await s.rows<{ t: string; rol: string; ok: boolean }>(
        `select t, r as rol, has_table_privilege(r, 'public.' || t, 'INSERT') as ok
         from unnest(array['appointments', 'transactions', 'invoices']) as t, unnest(array['anon', 'authenticated']) as r`,
      );
      expect(rows.filter((r) => r.ok)).toEqual([]);
    }));

  it.each(["appointments", "transactions", "invoices"])("%s: políticas de select, update y delete para authenticated, ninguna de insert ni 'for all'", (table) =>
    asOwner(async (s) => {
      const rows = await s.rows<{ cmd: string; roles: string[] }>(
        "select cmd, roles::text[] as roles from pg_policies where schemaname = 'public' and tablename = $1 order by cmd",
        [table],
      );
      expect(rows.map((r) => r.cmd)).toEqual(["DELETE", "SELECT", "UPDATE"]);
      expect(rows.every((r) => r.roles.length === 1 && r.roles[0] === "authenticated")).toBe(true);
    }));

  it("el médico sigue leyendo y borrando sus registros, y no los de otro", () =>
    asA(async (s) => {
      expect(await s.rows("select id from public.appointments")).toHaveLength(2);
      expect((await s.query("delete from public.invoices where id = $1", [A_INVOICE])).rowCount).toBe(1);
      expect((await s.query("delete from public.transactions where id = $1", [A_TX])).rowCount).toBe(1);
      expect((await s.query("delete from public.appointments where id = $1", [A_APPT])).rowCount).toBe(1);
      expect((await s.query("delete from public.appointments where id = $1", ["b0000000-0000-4000-8000-000000000005"])).rowCount).toBe(0);
    }));
});

// T-036 (seguridad M1): privilegios de tabla esperados por rol en las cuatro tablas con datos de
// pacientes. Solo lo que usan las políticas; los visitantes no tienen ninguno.
describe.skipIf(!dbAvailable())("Privilegios de tabla de fichas, citas, cobros y facturas (T-036)", () => {
  const TABLAS = ["patients", "appointments", "transactions", "invoices"];
  const PRIVS = ["SELECT", "INSERT", "UPDATE", "DELETE", "TRUNCATE", "REFERENCES", "TRIGGER"];

  it.each(TABLAS)("%s: anon ninguno; authenticated solo select y delete (update solo por columna)", (table) =>
    asOwner(async (s) => {
      const rows = await s.rows<{ rol: string; priv: string; ok: boolean }>(
        `select r as rol, p as priv, has_table_privilege(r, $1::regclass, p) as ok
         from unnest(array['anon', 'authenticated']) as r, unnest($2::text[]) as p`,
        [`public.${table}`, PRIVS],
      );
      const de = (rol: string) => rows.filter((r) => r.rol === rol && r.ok).map((r) => r.priv).sort();
      expect(de("anon")).toEqual([]);
      expect(de("authenticated")).toEqual(["DELETE", "SELECT"]);
      // PUBLIC tampoco conserva nada directo.
      const [{ acl }] = await s.rows<{ acl: string[] | null }>("select relacl::text[] as acl from pg_class where oid = $1::regclass", [`public.${table}`]);
      expect((acl ?? []).filter((e) => e.startsWith("="))).toEqual([]);
    }));

  it("toda función que anon puede ejecutar y toca esas tablas es security definer", () =>
    asOwner(async (s) => {
      const rows = await s.rows<{ fn: string; definer: boolean }>(
        `select p.oid::regprocedure::text as fn, p.prosecdef as definer
         from pg_proc p
         where p.pronamespace = 'public'::regnamespace
           and has_function_privilege('anon', p.oid, 'execute')
           and p.prosrc ~ 'public\\.(patients|appointments|transactions|invoices)\\M'`,
      );
      expect(rows.length).toBeGreaterThan(0);
      expect(rows.filter((r) => !r.definer).map((r) => r.fn)).toEqual([]);
      expect(rows.map((r) => r.fn.split("(")[0])).toEqual(
        expect.arrayContaining(["book_appointment", "cancel_booking", "booking_view", "self_invoice_context"]),
      );
    }));
});
