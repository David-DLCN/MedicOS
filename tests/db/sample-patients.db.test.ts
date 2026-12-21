import { afterAll, describe, expect, it } from "vitest";
import { buildSampleRows, withPatientIds } from "@/features/onboarding/sample-rows";
import { consultationTypes as sampleTypes } from "@/lib/data/mock/seed";
import { A, B, as, asA, asAnon, asB, asC, asOwner, closePool, dbAvailable, errorOf, type Session } from "./helpers";

afterAll(closePool);

// T-034: las fichas solo se crean por funciones. load_sample_patients (carga de ejemplos: ids de la
// base, solo datos del juego demo), el insert directo en patients rechazado y el update solo de
// columnas de datos de la persona. Todo con datos ficticios (el juego de la demo).

const A_TYPE = "a0000000-0000-4000-8000-000000000003";
const A_PATIENT = "a0000000-0000-4000-8000-000000000004";
const B_PATIENT = "b0000000-0000-4000-8000-000000000004";
const SQL = "select * from public.load_sample_patients($1::jsonb)";
const PATIENT_FIELDS = ["first_name", "last_name", "date_of_birth", "email", "phone", "created_at"] as const;

type Mapa = { sample_key: string; patient_id: string };

type Row = Record<string, unknown>;

/** El juego de ejemplo real, como lo arma la app para el consultorio A (Monterrey). */
function juegoA(): [string, Row[]][] {
  const typeIdByName = new Map(sampleTypes.map((t) => [t.name, A_TYPE]));
  return buildSampleRows({ doctorId: A.doctor, typeIdByName, now: new Date(), timeZone: "America/Monterrey" });
}
/** Las fichas del juego como las envía la app: la clave es el id inventado que usan las citas. */
const pacientesDelJuego = (tablas: [string, Row[]][]): Row[] =>
  tablas
    .find(([t]) => t === "patients")![1]
    .map((row) => ({ key: row.id, ...Object.fromEntries(PATIENT_FIELDS.map((k) => [k, row[k]])) }));

/** Una ficha válida y ficticia, con cambios opcionales. */
const ficha = (extra: Row = {}): Row => ({
  key: crypto.randomUUID(),
  first_name: "Lucía",
  last_name: "Ejemplo Ficticio",
  date_of_birth: "1988-02-14",
  email: "lucia@example.com",
  phone: "+52 81 0000 0001",
  created_at: new Date(Date.now() - 86_400_000).toISOString(),
  ...extra,
});

/** Deja vacío el consultorio (como dueño, antes de cambiar de rol). */
const vaciar = (doctor: string) => async (s: Session) => {
  await s.query("delete from public.patients where doctor_id = $1", [doctor]);
};

/** Cuenta como dueño y vuelve a authenticated. */
async function contar(s: Session, sql: string, params: unknown[] = [], volver: string | null = "authenticated") {
  await s.query("reset role");
  const [{ n }] = await s.rows<{ n: string }>(`select count(*)::text as n from (${sql}) q`, params);
  if (volver) await s.query(`set local role ${volver}`);
  return Number(n);
}
const pacientesDe = (s: Session, doctor: string, volver: string | null = "authenticated") =>
  contar(s, "select 1 from public.patients where doctor_id = $1", [doctor], volver);
const bitacora = (s: Session) => contar(s, "select 1 from public.access_log");

describe.skipIf(!dbAvailable())("load_sample_patients: carga de ejemplos en el propio consultorio", () => {
  it("carga las fichas del juego real en el consultorio vacío del médico, con su bitácora y sin consentimientos; citas, cobros y facturas entran después", () =>
    asA(async (s) => {
      const tablas = juegoA();
      const pacientes = pacientesDelJuego(tablas);
      expect(pacientes.length).toBeGreaterThan(0);
      expect(pacientes.length).toBeLessThanOrEqual(200);
      const antes = await bitacora(s);

      const mapa = await s.rows<Mapa>(SQL, [JSON.stringify(pacientes)]);
      expect(mapa).toHaveLength(pacientes.length);
      // Una entrada por clave enviada, con un id nuevo de la base (nunca la clave).
      expect(new Set(mapa.map((m) => m.sample_key))).toEqual(new Set(pacientes.map((p) => p.key)));
      expect(mapa.every((m) => m.patient_id !== m.sample_key)).toBe(true);
      expect(await pacientesDe(s, A.doctor)).toBe(pacientes.length);
      // Una línea 'create' por ficha, origen app, actor el médico.
      expect(
        await contar(
          s,
          "select 1 from public.access_log where action = 'create' and entity = 'patient' and origin = 'app' and actor_user_id = $1 and doctor_id = $2",
          [A.user, A.doctor],
        ),
      ).toBe(pacientes.length);
      expect(await bitacora(s)).toBe(antes + pacientes.length);
      expect(await contar(s, "select 1 from public.privacy_consents where doctor_id = $1", [A.doctor])).toBe(0);

      // El resto, por insert con RLS como hoy, con patient_id reescrito a los ids de la base (como la app).
      const ids = new Map(mapa.map((m) => [m.sample_key, m.patient_id]));
      for (const [tabla, filas] of tablas) {
        if (tabla === "patients") continue;
        const enlazadas = withPatientIds(filas, ids);
        expect(enlazadas).not.toBeNull();
        for (const fila of enlazadas!) {
          const cols = Object.keys(fila);
          const r = await s.query(
            `insert into public.${tabla} (${cols.join(", ")}) values (${cols.map((_, i) => `$${i + 1}`).join(", ")})`,
            cols.map((c) => fila[c]),
          );
          expect(r.rowCount).toBe(1);
        }
      }
    }, vaciar(A.doctor)));

  it("el médico lo pone la base: un doctor_id de otro consultorio en las filas se ignora", () =>
    asA(async (s) => {
      const antesB = await pacientesDe(s, B.doctor);
      await s.query(SQL, [JSON.stringify([ficha({ doctor_id: B.doctor })])]);
      expect(await pacientesDe(s, A.doctor)).toBe(1);
      expect(await pacientesDe(s, B.doctor)).toBe(antesB);
    }, vaciar(A.doctor)));

  it("normaliza nombres y correo y guarda el celular como llega", () =>
    asA(async (s) => {
      const f = ficha({ first_name: "  María   José ", email: " LUCIA@Example.COM " });
      const [m] = await s.rows<Mapa>(SQL, [JSON.stringify([f])]);
      const [p] = await s.rows<{ first_name: string; email: string; phone: string }>(
        "select first_name, email, phone from public.patients where id = $1",
        [m.patient_id],
      );
      expect(p).toEqual({ first_name: "María José", email: "lucia@example.com", phone: "+52 81 0000 0001" });
    }, vaciar(A.doctor)));

  it("acepta exactamente 200 filas", () =>
    asA(async (s) => {
      const filas = Array.from({ length: 200 }, (_, i) => ficha({ phone: `+52 81 0000 ${String(i + 1).padStart(4, "0")}` }));
      expect(await s.rows<Mapa>(SQL, [JSON.stringify(filas)])).toHaveLength(200);
    }, vaciar(A.doctor)));

  it("acepta correo vacío", () =>
    asA(async (s) => {
      expect(await s.rows<Mapa>(SQL, [JSON.stringify([ficha({ email: "" })])])).toHaveLength(1);
    }, vaciar(A.doctor)));

  it("los ids los genera la base: un id de ficha borrada (con historia en la bitácora) no se reutiliza, ni como clave ni como id", () =>
    asA(async (s) => {
      // La ficha borrada en la preparación dejó líneas en la bitácora con su id.
      expect(await contar(s, "select 1 from public.access_log where patient_id = $1", [A_PATIENT])).toBeGreaterThan(0);
      const filas = [ficha({ key: A_PATIENT, id: A_PATIENT }), ficha({ phone: "+52 81 0000 0002", id: A_PATIENT })];
      const mapa = await s.rows<Mapa>(SQL, [JSON.stringify(filas)]);
      expect(mapa.map((m) => m.sample_key)).toContain(A_PATIENT);
      expect(mapa.map((m) => m.patient_id)).not.toContain(A_PATIENT);
      expect(await contar(s, "select 1 from public.patients where id = $1", [A_PATIENT])).toBe(0);
      expect(await pacientesDe(s, A.doctor)).toBe(2);
    }, vaciar(A.doctor)));

  it("entre consultorios: una clave igual al id de una ficha de B crea una ficha nueva de A y B queda intacta", () =>
    asA(async (s) => {
      const antesB = await pacientesDe(s, B.doctor);
      const [m] = await s.rows<Mapa>(SQL, [JSON.stringify([ficha({ key: B_PATIENT })])]);
      expect(m.patient_id).not.toBe(B_PATIENT);
      expect(await pacientesDe(s, B.doctor)).toBe(antesB);
      await s.query("reset role");
      const [b] = await s.rows<{ doctor_id: string; first_name: string }>("select doctor_id, first_name from public.patients where id = $1", [B_PATIENT]);
      expect(b).toEqual({ doctor_id: B.doctor, first_name: "Paciente" });
    }, vaciar(A.doctor)));
});

describe.skipIf(!dbAvailable())("load_sample_patients: rechazos", () => {
  it("un consultorio con pacientes recibe sample_not_empty y no se escribe nada", () =>
    asA(async (s) => {
      const antes = await pacientesDe(s, A.doctor);
      const lineas = await bitacora(s);
      expect(await errorOf(s, SQL, [JSON.stringify([ficha()])])).toBe("sample_not_empty");
      expect(await pacientesDe(s, A.doctor)).toBe(antes);
      expect(await bitacora(s)).toBe(lineas);
    }));

  it("es de un solo uso: la segunda carga choca con sample_not_empty", () =>
    asA(async (s) => {
      await s.query(SQL, [JSON.stringify([ficha()])]);
      expect(await errorOf(s, SQL, [JSON.stringify([ficha()])])).toBe("sample_not_empty");
    }, vaciar(A.doctor)));

  const futuro = new Date(Date.now() + 86_400_000).toISOString();
  const casos: [string, () => unknown][] = [
    ["arreglo vacío", () => []],
    ["201 filas", () => Array.from({ length: 201 }, () => ficha())],
    ["un objeto en vez de arreglo", () => ficha()],
    ["un elemento que no es objeto", () => [ficha(), 42]],
    ["nombre inválido", () => [ficha({ first_name: "A" })]],
    ["apellido con dígitos", () => [ficha({ last_name: "Ficticio 2" })]],
    ["celular inválido", () => [ficha({ phone: "+52 0000" })]],
    ["celular con letras", () => [ficha({ phone: "+52 81 abcd 0001" })]],
    ["celular válido pero fuera de la central ficticia", () => [ficha({ phone: "+52 81 1234 5678" })]],
    ["celular de la central ficticia sin espacios", () => [ficha({ phone: "+528100000001" })]],
    ["celular con espacios de más", () => [ficha({ phone: "+52 81 0000  0001" })]],
    ["celular con muchos espacios", () => [ficha({ phone: `+52 81 0000 0001${" ".repeat(500)}` })]],
    ["sin celular", () => [ficha({ phone: null })]],
    ["correo inválido", () => [ficha({ email: "no-es-correo" })]],
    ["correo de otro dominio", () => [ficha({ email: "persona@correo.test" })]],
    ["correo de un subdominio de example.com", () => [ficha({ email: "persona@mx.example.com" })]],
    ["nacimiento en el futuro", () => [ficha({ date_of_birth: "2999-01-01" })]],
    ["nacimiento con texto", () => [ficha({ date_of_birth: "ayer" })]],
    ["sin clave", () => [ficha({ key: null })]],
    ["clave vacía", () => [ficha({ key: "" })]],
    ["clave de más de 64 caracteres", () => [ficha({ key: "k".repeat(65) })]],
    ["claves repetidas", () => [ficha({ key: "pat_001" }), ficha({ key: "pat_001", phone: "+52 81 0000 0002" })]],
    ["alta en el futuro", () => [ficha({ created_at: futuro })]],
    ["alta de hace más de 10 años", () => [ficha({ created_at: "2000-01-01T00:00:00Z" })]],
    ["sin fecha de alta", () => [ficha({ created_at: null })]],
    ["una fila buena y una mala", () => [ficha(), ficha({ phone: "" })]],
  ];

  it.each(casos)("%s: invalid_sample, sin escribir fichas ni bitácora", (_, filas) =>
    asA(async (s) => {
      const lineas = await bitacora(s);
      expect(await errorOf(s, SQL, [JSON.stringify(filas())])).toBe("invalid_sample");
      expect(await pacientesDe(s, A.doctor)).toBe(0);
      expect(await bitacora(s)).toBe(lineas);
    }, vaciar(A.doctor)));

  it("null: invalid_sample", () =>
    asA(async (s) => {
      expect(await errorOf(s, SQL, [null])).toBe("invalid_sample");
    }, vaciar(A.doctor)));

  it("entre consultorios: B no ve las fichas que cargó A", async () => {
    const f = ficha();
    await asB(async (s) => {
      // B tiene pacientes: no puede cargar.
      expect(await errorOf(s, SQL, [JSON.stringify([f])])).toBe("sample_not_empty");
    });
    await as({ role: "authenticated", sub: A.user }, async (s) => {
      const [m] = await s.rows<Mapa>(SQL, [JSON.stringify([f])]);
      await s.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: B.user, role: "authenticated" })]);
      expect(await s.rows("select id from public.patients where id = $1", [m.patient_id])).toEqual([]);
    }, vaciar(A.doctor));
  });

  it("un usuario sin consultorio recibe not_allowed", () =>
    asC(async (s) => {
      expect(await errorOf(s, SQL, [JSON.stringify([ficha()])])).toBe("not_allowed");
    }));

  it("anon no puede ejecutarla", () =>
    asAnon(async (s) => {
      expect(await errorOf(s, SQL, [JSON.stringify([ficha()])])).toMatch(/permission denied/);
    }));

  it("service_role no puede ejecutarla", () =>
    asOwner(async (s) => {
      await s.query("set local role service_role");
      expect(await errorOf(s, SQL, [JSON.stringify([ficha()])])).toMatch(/permission denied/);
    }));
});

describe.skipIf(!dbAvailable())("Altas de pacientes solo por funciones: catálogo y permisos", () => {
  it("load_sample_patients es definer, volátil, con search_path vacío y origen app; solo authenticated la ejecuta", () =>
    asOwner(async (s) => {
      const [f] = await s.rows<{ prosecdef: boolean; provolatile: string; proconfig: string[] }>(
        "select prosecdef, provolatile, proconfig from pg_proc where oid = 'public.load_sample_patients(jsonb)'::regprocedure",
      );
      expect(f.prosecdef).toBe(true);
      expect(f.provolatile).toBe("v");
      expect(f.proconfig).toEqual(expect.arrayContaining(['search_path=""']));
      expect((await s.rows<{ src: string }>("select prosrc as src from pg_proc where oid = 'public.load_sample_patients(jsonb)'::regprocedure"))[0].src).toContain("set_config('medicos.access_origin', 'app', true)");
      const rows = await s.rows<{ rol: string; ok: boolean }>(
        `select r as rol, has_function_privilege(r, 'public.load_sample_patients(jsonb)', 'execute') as ok
         from unnest(array['anon', 'authenticated', 'service_role']) as r`,
      );
      expect(Object.fromEntries(rows.map((r) => [r.rol, r.ok]))).toEqual({ anon: false, authenticated: true, service_role: false });
    }));

  it("patients: políticas de select, update y delete, ninguna de insert ni 'for all'", () =>
    asOwner(async (s) => {
      const rows = await s.rows<{ cmd: string; roles: string[] }>(
        "select cmd, roles::text[] as roles from pg_policies where schemaname = 'public' and tablename = 'patients' order by cmd",
      );
      expect(rows.map((r) => r.cmd)).toEqual(["DELETE", "SELECT", "UPDATE"]);
      expect(rows.every((r) => r.roles.length === 1 && r.roles[0] === "authenticated")).toBe(true);
    }));

  it("ni anon ni authenticated tienen el privilegio de insert en patients", () =>
    asOwner(async (s) => {
      const rows = await s.rows<{ rol: string; ok: boolean }>(
        `select r as rol, has_table_privilege(r, 'public.patients', 'insert') as ok from unnest(array['anon', 'authenticated']) as r`,
      );
      expect(Object.fromEntries(rows.map((r) => [r.rol, r.ok]))).toEqual({ anon: false, authenticated: false });
    }));

  it("el médico no puede insertar fichas directamente, ni en su consultorio ni en otro, y no se escribe nada", () =>
    asA(async (s) => {
      const antes = await pacientesDe(s, A.doctor);
      for (const doctor of [A.doctor, B.doctor]) {
        expect(
          await errorOf(
            s,
            "insert into public.patients (doctor_id, first_name, last_name, date_of_birth, phone) values ($1, 'Directo', 'Ficticio', '1990-01-01', '+528155550001')",
            [doctor],
          ),
        ).toMatch(/permission denied/);
      }
      expect(await pacientesDe(s, A.doctor)).toBe(antes);
    }));

  it("el médico sigue leyendo, editando y borrando sus fichas (y no las de otro)", () =>
    asA(async (s) => {
      expect((await s.rows("select id from public.patients")).length).toBe(2);
      expect((await s.query("update public.patients set first_name = 'Editado' where id = 'a0000000-0000-4000-8000-000000000104'")).rowCount).toBe(1);
      expect((await s.query("delete from public.patients where id = 'a0000000-0000-4000-8000-000000000104'")).rowCount).toBe(1);
      expect((await s.query("update public.patients set first_name = 'Editado' where id = $1", [B_PATIENT])).rowCount).toBe(0);
      expect((await s.query("delete from public.patients where id = $1", [B_PATIENT])).rowCount).toBe(0);
    }));

});
