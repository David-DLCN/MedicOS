import { afterAll, describe, expect, it } from "vitest";
import { buildSampleData, SAMPLE_TYPE_NAMES, type SampleData } from "@/features/onboarding/sample-rows";
import { A, B, asA, asAnon, asB, asC, asOwner, closePool, dbAvailable, errorOf, type Session } from "./helpers";

afterAll(closePool);

// T-036: la carga de ejemplos es una sola función (load_sample_data), atómica, con ids de la base,
// solo datos del juego demo y solo en un consultorio vacío. Todo con datos ficticios.

const SQL = "select * from public.load_sample_data($1::jsonb)";
const B_PATIENT = "b0000000-0000-4000-8000-000000000004";
const B_APPT = "b0000000-0000-4000-8000-000000000005";

type Row = Record<string, unknown>;
type Juego = { patients: Row[]; appointments: Row[]; transactions: Row[]; invoices: Row[] };
type Cuentas = { patients: number; appointments: number; transactions: number; invoices: number };

const hace = (dias: number) => new Date(Date.now() - dias * 86_400_000).toISOString();
const en = (dias: number, horas = 0) => new Date(Date.now() + dias * 86_400_000 + horas * 3_600_000).toISOString();

/** Juego mínimo y válido con los tipos de consulta sembrados del consultorio A. */
function mini(): Juego {
  return {
    patients: [
      { key: "p1", first_name: "Lucía", last_name: "Ejemplo Ficticio", date_of_birth: "1988-02-14", email: "lucia@example.com", phone: "+52 81 0000 0001", created_at: hace(30) },
      { key: "p2", first_name: "Mario", last_name: "Muestra Ficticia", date_of_birth: "1975-07-01", email: "", phone: "+52 81 0000 0002", created_at: hace(20) },
    ],
    appointments: [
      { key: "a1", patient_key: "p1", consultation_type: "Consulta A general", starts_at: hace(10), ends_at: new Date(Date.parse(hace(10)) + 1_800_000).toISOString(), status: "completed", modality: "in_person", channel: "doctoralia", external_booking_id: "DOC-1234567", reminder_sent_at: hace(11), reminder_confirmed_at: hace(10.9) },
      { key: "a2", patient_key: "p2", consultation_type: "Teleconsulta A", starts_at: en(3), ends_at: en(3, 0.5), status: "scheduled", modality: "video", channel: "marketplace", external_booking_id: null, reminder_sent_at: null, reminder_confirmed_at: null },
    ],
    transactions: [
      { key: "t1", appointment_key: "a1", amount: 90000, status: "paid", method: "card", created_at: hace(10), settled_at: hace(10) },
      { key: "t2", appointment_key: "a2", amount: 80000, status: "pending", method: "cash", created_at: hace(1), settled_at: null },
    ],
    invoices: [
      { key: "i1", transaction_key: "t1", folio: "A-1001", uuid: "0123ABCD-0123-4567-89AB-0123456789AB", issued_at: hace(9), receiver_rfc: "DEMO880214XX1", receiver_name: "LUCÍA EJEMPLO FICTICIO", receiver_tax_regime: "605", receiver_postal_code: "64000", receiver_cfdi_use: "D01", receiver_email: "lucia@example.com", subtotal_amount: 90000, isr_withheld: 0 },
    ],
  };
}

/** Cambia un campo de la primera fila de un arreglo. */
const con = (tabla: keyof Juego, cambios: Row, i = 0): Juego => {
  const j = mini();
  j[tabla][i] = { ...j[tabla][i], ...cambios };
  return j;
};

/** El juego real como lo arma la app para Monterrey. */
const juegoReal = (): SampleData => buildSampleData({ now: new Date(), timeZone: "America/Monterrey" });

/** Deja vacío el consultorio (como dueño, antes de cambiar de rol). */
const vaciar = (doctor: string) => async (s: Session) => {
  await s.query("delete from public.patients where doctor_id = $1", [doctor]);
};
/** Vacío y con los tipos de consulta del juego real (los que crea el alta del consultorio). */
const vacioConTiposDelJuego = async (s: Session) => {
  await vaciar(A.doctor)(s);
  for (const name of SAMPLE_TYPE_NAMES) {
    await s.query("insert into public.consultation_types (doctor_id, name, duration_minutes, price_amount) values ($1, $2, 30, 90000)", [A.doctor, name]);
  }
};

/** Cuenta como dueño y vuelve a authenticated. */
async function contar(s: Session, sql: string, params: unknown[] = []) {
  await s.query("reset role");
  const [{ n }] = await s.rows<{ n: string }>(`select count(*)::text as n from (${sql}) q`, params);
  await s.query("set local role authenticated");
  return Number(n);
}
const filasDe = async (s: Session, doctor: string): Promise<Cuentas> => ({
  patients: await contar(s, "select 1 from public.patients where doctor_id = $1", [doctor]),
  appointments: await contar(s, "select 1 from public.appointments where doctor_id = $1", [doctor]),
  transactions: await contar(s, "select 1 from public.transactions where doctor_id = $1", [doctor]),
  invoices: await contar(s, "select 1 from public.invoices where doctor_id = $1", [doctor]),
});
const VACIO: Cuentas = { patients: 0, appointments: 0, transactions: 0, invoices: 0 };
const bitacora = (s: Session) => contar(s, "select 1 from public.access_log");
const tamanos = (j: { patients: unknown[]; appointments: unknown[]; transactions: unknown[]; invoices: unknown[] }): Cuentas => ({
  patients: j.patients.length,
  appointments: j.appointments.length,
  transactions: j.transactions.length,
  invoices: j.invoices.length,
});

describe.skipIf(!dbAvailable())("load_sample_data: carga completa en el propio consultorio", () => {
  it("carga el juego real en una sola llamada, con ids de la base, bitácora de origen app y sin consentimientos", () =>
    asA(async (s) => {
      const juego = juegoReal();
      const antes = await bitacora(s);
      const [r] = await s.rows<Cuentas>(SQL, [JSON.stringify(juego)]);
      expect(r).toEqual(tamanos(juego));
      expect(await filasDe(s, A.doctor)).toEqual(tamanos(juego));

      const total = r.patients + r.appointments + r.transactions + r.invoices;
      expect(
        await contar(
          s,
          "select 1 from public.access_log where action = 'create' and origin = 'app' and actor_user_id = $1 and doctor_id = $2",
          [A.user, A.doctor],
        ),
      ).toBe(total);
      expect(await bitacora(s)).toBe(antes + total);
      expect(await contar(s, "select 1 from public.privacy_consents where doctor_id = $1", [A.doctor])).toBe(0);

      // Enlaces coherentes: el paciente del cobro es el de su cita; el de la factura, el de su cobro.
      expect(
        await contar(s, "select 1 from public.transactions t join public.appointments a on a.id = t.appointment_id where t.doctor_id = $1 and t.patient_id <> a.patient_id", [A.doctor]),
      ).toBe(0);
      expect(
        await contar(s, "select 1 from public.invoices i join public.transactions t on t.id = i.transaction_id where i.doctor_id = $1 and (i.patient_id <> t.patient_id or t.status <> 'paid')", [A.doctor]),
      ).toBe(0);
      // Tokens: el de autofactura lo genera la base; las citas cargadas no tienen enlace público.
      expect(await contar(s, "select 1 from public.appointments where doctor_id = $1 and booking_token is not null", [A.doctor])).toBe(0);
      expect(await contar(s, "select distinct invoice_token from public.transactions where doctor_id = $1", [A.doctor])).toBe(r.transactions);
    }, vacioConTiposDelJuego));

  it("lo que manda el cliente como id, médico, paciente o token se ignora", () =>
    asA(async (s) => {
      const antesB = await filasDe(s, B.doctor);
      const j = mini();
      const fijo = "a0000000-0000-4000-8000-000000000999";
      j.patients[0] = { ...j.patients[0], id: fijo, doctor_id: B.doctor };
      j.appointments[0] = { ...j.appointments[0], id: fijo, doctor_id: B.doctor, patient_id: B_PATIENT, booking_token: fijo };
      j.transactions[0] = { ...j.transactions[0], id: fijo, doctor_id: B.doctor, patient_id: B_PATIENT, appointment_id: B_APPT, invoice_token: fijo };
      j.invoices[0] = { ...j.invoices[0], id: fijo, doctor_id: B.doctor, patient_id: B_PATIENT };
      await s.query(SQL, [JSON.stringify(j)]);
      expect(await filasDe(s, A.doctor)).toEqual(tamanos(j));
      expect(await filasDe(s, B.doctor)).toEqual(antesB);
      for (const t of ["patients", "appointments", "transactions", "invoices"]) {
        expect(await contar(s, `select 1 from public.${t} where id = $1`, [fijo]), t).toBe(0);
      }
      expect(await contar(s, "select 1 from public.appointments where booking_token = $1", [fijo])).toBe(0);
      expect(await contar(s, "select 1 from public.transactions where invoice_token = $1 or (doctor_id = $2 and patient_id = $3)", [fijo, A.doctor, B_PATIENT])).toBe(0);
    }, vaciar(A.doctor)));

  it("una clave igual al id de un registro de otro consultorio crea filas nuevas y no toca las de B", () =>
    asA(async (s) => {
      const antesB = await filasDe(s, B.doctor);
      const j = mini();
      j.patients[0].key = B_PATIENT;
      j.appointments[0].patient_key = B_PATIENT;
      j.appointments[0].key = B_APPT;
      j.transactions[0].appointment_key = B_APPT;
      await s.query(SQL, [JSON.stringify(j)]);
      expect(await filasDe(s, B.doctor)).toEqual(antesB);
      expect(await contar(s, "select 1 from public.patients where doctor_id = $1 and id = $2", [A.doctor, B_PATIENT])).toBe(0);
    }, vaciar(A.doctor)));

  it("acepta arreglos vacíos de citas, cobros y facturas", () =>
    asA(async (s) => {
      const j = { ...mini(), appointments: [], transactions: [], invoices: [] };
      expect(await s.rows<Cuentas>(SQL, [JSON.stringify(j)])).toEqual([{ patients: 2, appointments: 0, transactions: 0, invoices: 0 }]);
    }, vaciar(A.doctor)));

  it("un fallo deja el consultorio vacío y el reintento funciona", () =>
    asA(async (s) => {
      const lineas = await bitacora(s);
      // Falla en el último arreglo: nada de lo anterior queda escrito.
      expect(await errorOf(s, SQL, [JSON.stringify(con("invoices", { receiver_rfc: "XAXX010101000" }))])).toBe("invalid_sample");
      expect(await filasDe(s, A.doctor)).toEqual(VACIO);
      expect(await bitacora(s)).toBe(lineas);
      const [r] = await s.rows<Cuentas>(SQL, [JSON.stringify(mini())]);
      expect(r).toEqual(tamanos(mini()));
    }, vaciar(A.doctor)));

  it("B no ve lo que cargó A", () =>
    asA(async (s) => {
      await s.query(SQL, [JSON.stringify(mini())]);
      await s.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: B.user, role: "authenticated" })]);
      for (const t of ["patients", "appointments", "transactions", "invoices"]) {
        expect(await s.rows(`select id from public.${t} where doctor_id = $1`, [A.doctor]), t).toEqual([]);
      }
    }, vaciar(A.doctor)));
});

describe.skipIf(!dbAvailable())("load_sample_data: rechazos", () => {
  it("un consultorio con datos recibe sample_not_empty y no se escribe nada", () =>
    asA(async (s) => {
      const antes = await filasDe(s, A.doctor);
      const lineas = await bitacora(s);
      expect(await errorOf(s, SQL, [JSON.stringify(mini())])).toBe("sample_not_empty");
      expect(await filasDe(s, A.doctor)).toEqual(antes);
      expect(await bitacora(s)).toBe(lineas);
    }));

  it("es de un solo uso: la segunda carga choca con sample_not_empty", () =>
    asA(async (s) => {
      await s.query(SQL, [JSON.stringify(mini())]);
      expect(await errorOf(s, SQL, [JSON.stringify(mini())])).toBe("sample_not_empty");
    }, vaciar(A.doctor)));

  it("B (con pacientes) tampoco puede cargar", () =>
    asB(async (s) => {
      expect(await errorOf(s, SQL, [JSON.stringify(mini())])).toBe("sample_not_empty");
    }));

  const casos: [string, () => unknown][] = [
    ["null", () => null],
    ["un arreglo en vez de objeto", () => mini().patients],
    ["sin arreglo de citas", () => ({ ...mini(), appointments: undefined })],
    ["facturas como objeto", () => ({ ...mini(), invoices: {} })],
    ["sin fichas", () => ({ ...mini(), patients: [] })],
    ["201 fichas", () => ({ ...mini(), patients: Array.from({ length: 201 }, (_, i) => ({ ...mini().patients[0], key: `p${i}` })) })],
    ["2501 citas", () => ({ ...mini(), appointments: Array.from({ length: 2501 }, (_, i) => ({ ...mini().appointments[1], key: `a${i}` })) })],
    ["un elemento que no es objeto", () => ({ ...mini(), appointments: [...mini().appointments, 42] })],
    // Fichas (mismas reglas que T-034)
    ["ficha: nombre inválido", () => con("patients", { first_name: "A" })],
    ["ficha: celular fuera de la central ficticia", () => con("patients", { phone: "+52 81 1234 5678" })],
    ["ficha: correo de otro dominio", () => con("patients", { email: "persona@correo.test" })],
    ["ficha: alta en el futuro", () => con("patients", { created_at: en(1) })],
    ["ficha: clave de más de 64 caracteres", () => con("patients", { key: "k".repeat(65) })],
    ["ficha: claves repetidas", () => con("patients", { key: "p1" }, 1)],
    // Citas
    ["cita: ficha que no está en el juego", () => con("appointments", { patient_key: "p9" })],
    ["cita: tipo de consulta que el médico no tiene", () => con("appointments", { consultation_type: "Consulta B general" })],
    ["cita: sin tipo de consulta", () => con("appointments", { consultation_type: null })],
    ["cita: termina antes de empezar", () => con("appointments", { ends_at: hace(11) })],
    ["cita: dura más de 12 horas", () => con("appointments", { ends_at: hace(9) })],
    ["cita: hace más de un año", () => con("appointments", { starts_at: hace(400), ends_at: new Date(Date.parse(hace(400)) + 1_800_000).toISOString() })],
    ["cita: a más de 90 días", () => con("appointments", { starts_at: en(100), ends_at: en(100, 0.5) })],
    ["cita: estado inexistente", () => con("appointments", { status: "borrada" })],
    ["cita: canal nulo", () => con("appointments", { channel: null })],
    ["cita: folio externo con otra forma", () => con("appointments", { external_booking_id: "ABC-1" })],
    ["cita: recordatorio en el futuro", () => con("appointments", { reminder_sent_at: en(1), reminder_confirmed_at: null })],
    ["cita: confirmación sin recordatorio", () => con("appointments", { reminder_sent_at: null })],
    ["cita: claves repetidas", () => con("appointments", { key: "a1" }, 1)],
    // Cobros
    ["cobro: cita que no está en el juego", () => con("transactions", { appointment_key: "a9" })],
    ["cobro: dos cobros de la misma cita", () => con("transactions", { appointment_key: "a1" }, 1)],
    ["cobro: monto negativo", () => con("transactions", { amount: -1 })],
    ["cobro: monto fuera de rango", () => con("transactions", { amount: 1_000_001 })],
    ["cobro: monto con decimales", () => con("transactions", { amount: 10.5 })],
    ["cobro: alta en el futuro", () => con("transactions", { created_at: en(1) })],
    ["cobro: método inexistente", () => con("transactions", { method: "cheque" })],
    // Facturas
    ["factura: cobro que no está en el juego", () => con("invoices", { transaction_key: "t9" })],
    ["factura: cobro pendiente", () => con("invoices", { transaction_key: "t2" })],
    ["factura: dos facturas del mismo cobro", () => ({ ...mini(), invoices: [mini().invoices[0], { ...mini().invoices[0], key: "i2" }] })],
    ["factura: RFC que no es del demo", () => con("invoices", { receiver_rfc: "XAXX010101000" })],
    ["factura: correo de otro dominio", () => con("invoices", { receiver_email: "persona@correo.test" })],
    ["factura: retención mayor que el subtotal", () => con("invoices", { isr_withheld: 90001 })],
    ["factura: emitida en el futuro", () => con("invoices", { issued_at: en(1) })],
    ["factura: UUID con otra forma", () => con("invoices", { uuid: "no-es-uuid" })],
  ];

  it.each(casos)("%s: invalid_sample, sin escribir nada", (_, datos) =>
    asA(async (s) => {
      const lineas = await bitacora(s);
      expect(await errorOf(s, SQL, [JSON.stringify(datos()) ?? null])).toBe("invalid_sample");
      expect(await filasDe(s, A.doctor)).toEqual(VACIO);
      expect(await bitacora(s)).toBe(lineas);
    }, vaciar(A.doctor)));

  it("un usuario sin consultorio recibe not_allowed", () =>
    asC(async (s) => {
      expect(await errorOf(s, SQL, [JSON.stringify(mini())])).toBe("not_allowed");
    }));

  it("anon no puede ejecutarla", () =>
    asAnon(async (s) => {
      expect(await errorOf(s, SQL, [JSON.stringify(mini())])).toMatch(/permission denied/);
    }));

  it("service_role no puede ejecutarla", () =>
    asOwner(async (s) => {
      await s.query("set local role service_role");
      expect(await errorOf(s, SQL, [JSON.stringify(mini())])).toMatch(/permission denied/);
    }));
});

describe.skipIf(!dbAvailable())("load_sample_data y current_doctor_id: catálogo", () => {
  it("load_sample_data es definer, volátil, con search_path vacío y origen app; solo authenticated la ejecuta", () =>
    asOwner(async (s) => {
      const [f] = await s.rows<{ prosecdef: boolean; provolatile: string; proconfig: string[]; src: string }>(
        "select prosecdef, provolatile, proconfig, prosrc as src from pg_proc where oid = 'public.load_sample_data(jsonb)'::regprocedure",
      );
      expect(f.prosecdef).toBe(true);
      expect(f.provolatile).toBe("v");
      expect(f.proconfig).toEqual(['search_path=""']);
      expect(f.src).toContain("set_config('medicos.access_origin', 'app', true)");
      const rows = await s.rows<{ rol: string; ok: boolean }>(
        `select r as rol, has_function_privilege(r, 'public.load_sample_data(jsonb)', 'execute') as ok
         from unnest(array['anon', 'authenticated', 'service_role']) as r`,
      );
      expect(Object.fromEntries(rows.map((r) => [r.rol, r.ok]))).toEqual({ anon: false, authenticated: true, service_role: false });
    }));

  it("load_sample_patients ya no existe", () =>
    asOwner(async (s) => {
      expect(await s.rows("select 1 from pg_proc where proname = 'load_sample_patients'")).toEqual([]);
    }));

  it("current_doctor_id es definer con search_path vacío; anon no la ejecuta", () =>
    asOwner(async (s) => {
      const [f] = await s.rows<{ prosecdef: boolean; proconfig: string[] }>(
        "select prosecdef, proconfig from pg_proc where oid = 'public.current_doctor_id()'::regprocedure",
      );
      expect(f.prosecdef).toBe(true);
      expect(f.proconfig).toEqual(['search_path=""']);
      const rows = await s.rows<{ rol: string; ok: boolean }>(
        `select r as rol, has_function_privilege(r, 'public.current_doctor_id()', 'execute') as ok
         from unnest(array['anon', 'authenticated']) as r`,
      );
      expect(Object.fromEntries(rows.map((r) => [r.rol, r.ok]))).toEqual({ anon: false, authenticated: true });
    }));

  it("current_doctor_id sigue devolviendo el médico de la sesión (y null sin consultorio)", async () => {
    await asA(async (s) => {
      expect(await s.rows("select public.current_doctor_id() as id")).toEqual([{ id: A.doctor }]);
    });
    await asC(async (s) => {
      expect(await s.rows("select public.current_doctor_id() as id")).toEqual([{ id: null }]);
    });
  });
});
