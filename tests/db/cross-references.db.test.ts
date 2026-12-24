import { afterAll, describe, expect, it } from "vitest";
import { A, as, asA, closePool, dbAvailable, errorOf, type Session } from "./helpers";

afterAll(closePool);

const id = (o: "a" | "b", n: string) => `${o}0000000-0000-4000-8000-${n}`;

// 0004 paciente y 0003 tipo sembrados; 0205 cita y 0206 cobro libres, creados por `escenario`.
const own = { patient: id("a", "000000000004"), type: id("a", "000000000003"), appt: id("a", "000000000205"), tx: id("a", "000000000206") };
const foreign = { patient: id("b", "000000000004"), type: id("b", "000000000003"), appt: id("b", "000000000205"), tx: id("b", "000000000206") };

/** Crea, como dueño de la base, una cita y un cobro libres por consultorio (para no chocar con llaves únicas). */
async function escenario(s: Session) {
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

const invoiceInsert = (transactionId: string, patientId: string) => ({
  sql: `insert into public.invoices (doctor_id, transaction_id, patient_id, folio, uuid, receiver_rfc, receiver_name,
          receiver_tax_regime, receiver_postal_code, receiver_cfdi_use, receiver_email, subtotal_amount)
        values ($1, $2, $3, 'X-1', 'uuid-x', 'XAXX010101000', 'Receptor', '616', '64000', 'D01', 'r@ejemplo.test', 1000)`,
  params: [A.doctor, transactionId, patientId],
});

const apptInsert = (patientId: string, typeId: string) => ({
  sql: `insert into public.appointments (doctor_id, patient_id, consultation_type_id, starts_at, ends_at)
        values ($1, $2, $3, '2027-03-01 16:00+00', '2027-03-01 16:30+00')`,
  params: [A.doctor, patientId, typeId],
});

const txInsert = (apptId: string, patientId: string) => ({
  sql: `insert into public.transactions (doctor_id, appointment_id, patient_id, amount, status, method)
        values ($1, $2, $3, 1000, 'paid', 'cash')`,
  params: [A.doctor, apptId, patientId],
});

const FK = /violates foreign key constraint/;

// Desde T-036 la app no inserta citas, cobros ni facturas y no edita sus referencias: solo las
// funciones security definer escriben esas columnas, y corren como dueño. Por eso las llaves
// foráneas se prueban como dueño de la base (sin RLS ni permisos de por medio): son la última
// defensa aunque una función tuviera un error.
const comoDueno = <T>(fn: (s: Session) => Promise<T>) => as({ role: "postgres" }, fn, escenario);

describe.skipIf(!dbAvailable())("Referencias cruzadas: un registro no puede apuntar a datos de otro consultorio", () => {
  describe("al crear", () => {
    const cases: [string, () => { sql: string; params: unknown[] }][] = [
      ["una cita no puede usar el tipo de consulta de otro médico", () => apptInsert(own.patient, foreign.type)],
      ["una cita no puede usar el paciente de otro médico", () => apptInsert(foreign.patient, own.type)],
      ["un cobro no puede apuntar al paciente de otro médico", () => txInsert(own.appt, foreign.patient)],
      ["un cobro no puede apuntar a la cita de otro médico", () => txInsert(foreign.appt, own.patient)],
      ["una factura no puede apuntar al cobro de otro médico", () => invoiceInsert(foreign.tx, own.patient)],
      ["una factura no puede apuntar al paciente de otro médico", () => invoiceInsert(own.tx, foreign.patient)],
    ];
    it.each(cases)("%s", (_name, build) =>
      comoDueno(async (s) => {
        const q = build();
        expect(await errorOf(s, q.sql, q.params)).toMatch(FK);
      }),
    );

    it("con referencias propias las mismas altas sí funcionan", () =>
      comoDueno(async (s) => {
        for (const q of [apptInsert(own.patient, own.type), txInsert(own.appt, own.patient), invoiceInsert(own.tx, own.patient)]) {
          const r = await s.query(q.sql, q.params);
          expect(r.rowCount).toBe(1);
        }
      }));

    it("el médico no puede hacer esas altas directamente (van solo por funciones)", () =>
      asA(async (s) => {
        for (const q of [apptInsert(own.patient, own.type), txInsert(own.appt, own.patient), invoiceInsert(own.tx, own.patient)]) {
          expect(await errorOf(s, q.sql, q.params)).toMatch(/permission denied/);
        }
      }, escenario));
  });

  describe("al editar", () => {
    const cases: [string, string, string, string][] = [
      ["una cita no puede pasar a un tipo de consulta de otro médico", "appointments", "consultation_type_id", foreign.type],
      ["una cita no puede pasar a un paciente de otro médico", "appointments", "patient_id", foreign.patient],
      ["un cobro no puede pasar a un paciente de otro médico", "transactions", "patient_id", foreign.patient],
      ["un cobro no puede pasar a una cita de otro médico", "transactions", "appointment_id", foreign.appt],
      ["una factura no puede pasar a un cobro de otro médico", "invoices", "transaction_id", foreign.tx],
      ["una factura no puede pasar a un paciente de otro médico", "invoices", "patient_id", foreign.patient],
    ];
    const ownRow: Record<string, string> = {
      appointments: own.appt,
      transactions: own.tx,
      invoices: id("a", "000000000007"),
    };
    it.each(cases)("%s", (_name, table, column, value) =>
      comoDueno(async (s) => {
        const msg = await errorOf(s, `update public.${table} set ${column} = $1 where id = $2`, [value, ownRow[table]]);
        expect(msg).toMatch(FK);
      }),
    );

    it("el médico sí puede cambiar el tipo de consulta de su cita, pero no a uno de otro médico", () =>
      asA(async (s) => {
        expect(await errorOf(s, "update public.appointments set consultation_type_id = $1 where id = $2", [foreign.type, own.appt])).toMatch(FK);
        expect((await s.query("update public.appointments set consultation_type_id = $1 where id = $2", [own.type, own.appt])).rowCount).toBe(1);
      }, escenario));
  });

  describe("en el catálogo", () => {
    it("las llaves foráneas entre tablas del consultorio incluyen siempre doctor_id", () =>
      asA(async (s) => {
        await s.query("reset role");
        const rows = await s.rows<{ tabla: string; destino: string; columnas: string[] }>(
          `select c.conrelid::regclass::text as tabla, c.confrelid::regclass::text as destino,
                  array(select a.attname::text from unnest(c.conkey) k join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k) as columnas
           from pg_constraint c
           where c.contype = 'f' and c.connamespace = 'public'::regnamespace
             and c.confrelid::regclass::text in ('patients', 'consultation_types', 'appointments', 'transactions')`,
        );
        const esperadas = [
          ["appointments", "patients"],
          ["appointments", "consultation_types"],
          ["transactions", "appointments"],
          ["transactions", "patients"],
          ["invoices", "transactions"],
          ["invoices", "patients"],
        ];
        for (const [tabla, destino] of esperadas) {
          const fk = rows.find((r) => r.tabla.endsWith(tabla) && r.destino.endsWith(destino));
          expect(fk, `falta la llave foránea de ${tabla} hacia ${destino}`).toBeDefined();
          expect(fk?.columnas, `${tabla} -> ${destino} no incluye doctor_id`).toContain("doctor_id");
        }
      }));
  });
});
