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
