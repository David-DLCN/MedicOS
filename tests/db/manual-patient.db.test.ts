import { afterAll, describe, expect, it } from "vitest";
import {
  celularesInvalidos, celularesValidos, correosInvalidos, correosValidos, nombresInvalidos, nombresValidos,
} from "../fixtures/person-input-cases";
import {
  A, B, as, asA, asAnon, asB, asC, asOwner, bookingArgs, closePool, concurrently, dbAvailable, errorOf, futureWednesday,
  getPool, widenBookingHorizon, type Session,
} from "./helpers";

afterAll(closePool);

// Alta manual de pacientes (T-032, migración manual_patient_creation; T-034 la pasa a security definer
// y usa las 20 coincidencias más recientes): create_patient,
// person_input_error y person_name_normalize. Todo con datos ficticios.

const A_PATIENT = "a0000000-0000-4000-8000-000000000004"; // Paciente / Uno Alfa / 1980-05-10 / +528111111111
const A_DOB = "1980-05-10";
const A_PHONE = "+528111111111";
const B_PATIENT = "b0000000-0000-4000-8000-000000000004"; // Paciente / Uno Beta / 1975-03-21 / +526641111111
const B_TYPE = "b0000000-0000-4000-8000-000000000003";
const SLOT = `${futureWednesday(0)}T17:00:00Z`;

type Fila = { outcome: string; patient_id: string; first_name: string; last_name: string; created_at: string };
type Datos = { first: string; last: string; dob: string | null; phone: string | null; email: string; ack: string[] };

/** Datos válidos y nuevos (sin coincidencia con la semilla), con cambios opcionales. */
const datos = (extra: Partial<Datos> = {}): Datos => ({
  first: "Lucía", last: "Ramírez Ficticia", dob: "1988-02-14", phone: "+528155550101", email: "lucia@ejemplo.test", ack: [], ...extra,
});

const SQL = "select * from public.create_patient($1, $2, $3::date, $4, $5, $6::uuid[])";
const params = (d: Datos) => [d.first, d.last, d.dob, d.phone, d.email, d.ack];

const crear = (s: Session, extra: Partial<Datos> = {}) => s.try(SQL, params(datos(extra)));

/** Resultado de create_patient dentro de un savepoint que se revierte: "ok" o el código del error. */
async function codigoAlta(s: Session, extra: Partial<Datos> = {}) {
  await s.query("savepoint probar_alta");
  const r = await crear(s, extra);
  await s.query("rollback to savepoint probar_alta");
  return r.ok ? (r.res.rows[0].outcome === "created" ? "ok" : r.res.rows[0].outcome as string) : r.message;
}

const filas = async (s: Session, extra: Partial<Datos> = {}) => {
  const r = await crear(s, extra);
  if (!r.ok) throw new Error(`create_patient falló: ${r.message}`);
  return r.res.rows as Fila[];
};

/** Lee como dueño y vuelve al rol que la sesión tenía. */
async function comoDueno<T>(s: Session, volver: "authenticated" | "anon" | null, fn: () => Promise<T>): Promise<T> {
  await s.query("reset role");
  const r = await fn();
  if (volver) await s.query(`set local role ${volver}`);
  return r;
}

const pacientesDe = (s: Session, doctor: string, volver: "authenticated" | "anon" | null = "authenticated") =>
  comoDueno(s, volver, () =>
    s.rows<{ id: string; first_name: string; last_name: string; email: string; phone: string; date_of_birth: string; privacy_consent_at: string | null }>(
      "select id, first_name, last_name, email, phone, date_of_birth::text from public.patients where doctor_id = $1 order by created_at, id",
      [doctor],
    ),
  );

const consentimientos = (s: Session, patient?: string) =>
  comoDueno(s, "authenticated", () =>
    s.rows<{ patient_id: string; channel: string }>(
      "select patient_id, channel from public.privacy_consents where $1::uuid is null or patient_id = $1",
      [patient ?? null],
    ),
  );

const bitacora = (s: Session, patient: string) =>
  comoDueno(s, "authenticated", () =>
    s.rows<{ action: string; entity: string; entity_id: string; patient_id: string; origin: string; actor_user_id: string; changed_fields: unknown }>(
      "select action, entity, entity_id, patient_id, origin, actor_user_id, changed_fields from public.access_log where patient_id = $1 order by id",
      [patient],
    ),
  );

const totalBitacora = (s: Session) =>
  comoDueno(s, "authenticated", async () => Number((await s.rows<{ n: string }>("select count(*)::text as n from public.access_log"))[0].n));

const hoyLocal = async (s: Session, clinic: string) =>
  (await s.rows<{ d: string }>("select (now() at time zone time_zone)::date::text as d from public.clinics where id = $1", [clinic]))[0].d;

/** Mismo día de calendario n años antes (29 de febrero cae al 28), más extraDays. */
function hace(isoDay: string, years: number, extraDays = 0) {
  const [y, m, d] = isoDay.split("-").map(Number);
  const t = new Date(Date.UTC(y - years, m - 1, d));
  if (t.getUTCMonth() !== m - 1) t.setTime(Date.UTC(y - years, m - 1, 0));
  t.setUTCDate(t.getUTCDate() + extraDays);
  return t.toISOString().slice(0, 10);
}
const sumarDias = (isoDay: string, n: number) => hace(isoDay, 0, n);

/** Un paciente más en un consultorio (como dueño, antes de cambiar de rol). */
async function sembrar(s: Session, doctor: string, v: { first?: string; last?: string; dob: string; phone: string; at?: string }) {
  const [{ id }] = await s.rows<{ id: string }>(
    `insert into public.patients (doctor_id, first_name, last_name, date_of_birth, email, phone, created_at)
     values ($1, $2, $3, $4, '', $5, coalesce($6::timestamptz, now())) returning id`,
    [doctor, v.first ?? "Previo", v.last ?? "Ficticio", v.dob, v.phone, v.at ?? null],
  );
  return id;
}

describe.skipIf(!dbAvailable())("Alta manual: datos guardados, bitácora y consentimiento", () => {
  it("P1 · un alta válida crea una sola ficha normalizada (nombres, celular E.164, correo en minúsculas) y sin ningún consentimiento", () =>
    asA(async (s) => {
      const antes = await pacientesDe(s, A.doctor);
      const res = await filas(s, { first: "  María   José ", last: " De la  Garza ", email: "  LUCIA@Ejemplo.TEST ", phone: "+528155550101" });
      expect(res).toHaveLength(1);
      expect(res[0]).toMatchObject({ outcome: "created", first_name: "María José", last_name: "De la Garza" });
      const despues = await pacientesDe(s, A.doctor);
      expect(despues).toHaveLength(antes.length + 1);
      const ficha = despues.find((p) => p.id === res[0].patient_id)!;
      expect(ficha).toMatchObject({
        first_name: "María José", last_name: "De la Garza", email: "lucia@ejemplo.test", phone: "+528155550101", date_of_birth: "1988-02-14",
      });
      expect(await consentimientos(s, ficha.id)).toEqual([]);
    }));

  it.each([[null], ["web"], ["rpc"]])("P2 · la bitácora registra una sola línea 'create' de origen app, aunque la sesión traiga antes el origen %j", (origen) =>
    asA(
      async (s) => {
        const [r] = await filas(s);
        const lineas = await bitacora(s, r.patient_id);
        expect(lineas).toHaveLength(1);
        expect(lineas[0]).toMatchObject({ action: "create", entity: "patient", entity_id: r.patient_id, patient_id: r.patient_id, origin: "app", actor_user_id: A.user });
        expect(lineas[0].changed_fields).toBeNull();
      },
      async (s) => {
        if (origen) await s.query("select set_config('medicos.access_origin', $1, true)", [origen]);
      },
    ));

  it("el alta devuelve el id de la ficha tal como queda guardada y la lista del médico la ve", () =>
    asA(async (s) => {
      const [r] = await filas(s);
      const ficha = (await pacientesDe(s, A.doctor)).find((p) => p.id === r.patient_id);
      expect(ficha?.first_name).toBe(r.first_name);
      expect(ficha?.last_name).toBe(r.last_name);
      expect(new Date(r.created_at).getTime()).toBeGreaterThan(Date.now() - 60_000);
    }));
});

describe.skipIf(!dbAvailable())("Alta manual: las mismas reglas que la reserva (juego compartido)", () => {
  const SLOT_B = SLOT;
  type Caso = { campo: "first" | "last" | "phone" | "email"; valor: string; extra: string; sql: string };
  const casos: Caso[] = [];
  for (const v of [...nombresValidos.map((n) => n[0]), ...nombresInvalidos]) casos.push({ campo: "first", valor: v, extra: "first", sql: "invalid_name" });
  for (const v of [...nombresValidos.map((n) => n[0]), ...nombresInvalidos]) casos.push({ campo: "last", valor: v, extra: "last", sql: "invalid_name" });
  for (const v of [...celularesValidos, ...celularesInvalidos]) casos.push({ campo: "phone", valor: v, extra: "phone", sql: "invalid_phone" });
  for (const v of [...correosValidos, ...correosInvalidos]) casos.push({ campo: "email", valor: v, extra: "email", sql: "invalid_email" });

  /** Código de book_appointment (o "ok") para cada caso, con el visitante anónimo. */
  const reserva = () =>
    as({ role: "anon" }, async (s) => {
      const mapa: string[] = [];
      for (const c of casos) {
        const { sql, params: p } = bookingArgs(B.slug, B_TYPE, SLOT_B, { [c.extra]: c.valor });
        await s.query("savepoint r");
        const r = await s.try(sql, p);
        await s.query("rollback to savepoint r");
        mapa.push(r.ok ? "ok" : r.message);
      }
      return mapa;
    }, widenBookingHorizon);

  it("P3 · cada nombre, celular y correo da el mismo código que book_appointment; los válidos se crean y los inválidos no escriben nada", async () => {
    const esperado = await reserva();
    await asA(async (s) => {
      const antes = await pacientesDe(s, A.doctor);
      const lineasAntes = await totalBitacora(s);
      for (const [i, c] of casos.entries()) {
        const campo = c.campo;
        const alta = await codigoAlta(s, { [campo]: c.valor });
        expect(alta, `${c.campo}=${JSON.stringify(c.valor)}`).toBe(esperado[i]);
        if (alta !== "ok") expect(alta).toBe(c.sql);
      }
      // Lo rechazado y lo revertido no dejó fichas ni líneas de bitácora.
      expect(await pacientesDe(s, A.doctor)).toEqual(antes);
      expect(await totalBitacora(s)).toBe(lineasAntes);
    });
  }, 120_000);

  it.each(nombresValidos)("el nombre %j se guarda como %j", (entrada, guardado) =>
    asA(async (s) => {
      const [r] = await filas(s, { first: entrada, last: entrada });
      expect(r).toMatchObject({ outcome: "created", first_name: guardado, last_name: guardado });
    }));

  it("el orden de los errores es nombre, celular, correo, nacimiento (igual que la reserva)", () =>
    asA(async (s) => {
      const malo = { first: "A", phone: "+520123456789", email: "x", dob: "2999-01-01" };
      expect(await codigoAlta(s, malo)).toBe("invalid_name");
      expect(await codigoAlta(s, { ...malo, first: "Ana" })).toBe("invalid_phone");
      expect(await codigoAlta(s, { ...malo, first: "Ana", phone: "+528112345678" })).toBe("invalid_email");
      expect(await codigoAlta(s, { ...malo, first: "Ana", phone: "+528112345678", email: "" })).toBe("invalid_birth_date");
    }));

  it("un celular nulo da invalid_phone", () =>
    asA(async (s) => {
      expect(await codigoAlta(s, { phone: null })).toBe("invalid_phone");
    }));

  it("P4 · fecha de nacimiento: acepta hoy y 120 años exactos; rechaza mañana, 120 años + 1 día y nula (según la zona del consultorio)", () =>
    asA(async (s) => {
      const hoy = await hoyLocal(s, A.clinic);
      const casosFecha: [string | null, string][] = [
        [hoy, "ok"],
        [hace(hoy, 120), "ok"],
        ["1990-05-17", "ok"],
        [sumarDias(hoy, 1), "invalid_birth_date"],
        [hace(hoy, 120, -1), "invalid_birth_date"],
        ["1800-01-01", "invalid_birth_date"],
        [null, "invalid_birth_date"],
      ];
      for (const [dob, esperado] of casosFecha) expect(await codigoAlta(s, { dob }), String(dob)).toBe(esperado);
    }));

  it.each(["America/Tijuana", "America/Cancun", "America/Monterrey"])("P4 · 'mañana' se decide con el día del consultorio en %s, no con el día UTC", (zona) =>
    asA(
      async (s) => {
        const local = await hoyLocal(s, A.clinic);
        const intl = new Intl.DateTimeFormat("en-CA", { timeZone: zona, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
        expect(local).toBe(intl);
        expect(await codigoAlta(s, { dob: local })).toBe("ok");
        expect(await codigoAlta(s, { dob: sumarDias(local, 1) })).toBe("invalid_birth_date");
      },
      async (s) => {
        await s.query("update public.clinics set time_zone = $1 where id = $2", [zona, A.clinic]);
      },
    ));
});

describe.skipIf(!dbAvailable())("Alta manual: duplicados probables (misma fecha de nacimiento y mismos 10 dígitos de celular)", () => {
  const igual = { dob: A_DOB, phone: A_PHONE, first: "Otra", last: "Persona Ficticia" };

  it("P5 · mismo celular y fecha que una ficha, con otro nombre: devuelve la coincidencia y no escribe ni ficha ni bitácora", () =>
    asA(async (s) => {
      const fichas = await pacientesDe(s, A.doctor);
      const lineas = await totalBitacora(s);
      const res = await filas(s, igual);
      expect(res).toHaveLength(1);
      expect(res[0]).toMatchObject({ outcome: "duplicate", patient_id: A_PATIENT, first_name: "Paciente", last_name: "Uno Alfa" });
      expect(new Date(res[0].created_at).getTime()).not.toBeNaN();
      expect(await pacientesDe(s, A.doctor)).toEqual(fichas);
      expect(await totalBitacora(s)).toBe(lineas);
    }));

  it("P6 · si la ficha existente guarda el celular con espacios (+52 81 ...), también es duplicado", () =>
    asA(
      async (s) => {
        const res = await filas(s, igual);
        expect(res.map((r) => [r.outcome, r.patient_id])).toEqual([["duplicate", A_PATIENT]]);
      },
      async (s) => {
        await s.query("update public.patients set phone = '+52 81 1111 1111' where id = $1", [A_PATIENT]);
      },
    ));

  it("P7 · el mismo celular con otra fecha, o la misma fecha con otro celular, se crean", () =>
    asA(async (s) => {
      expect((await filas(s, { ...igual, dob: "1980-05-11" }))[0].outcome).toBe("created");
      expect((await filas(s, { ...igual, phone: "+528111111112" }))[0].outcome).toBe("created");
    }));

  it("P8 · el segundo envío con el id avisado crea la ficha y quedan las dos", () =>
    asA(async (s) => {
      const [aviso] = await filas(s, igual);
      expect(aviso.outcome).toBe("duplicate");
      const [creada] = await filas(s, { ...igual, ack: [aviso.patient_id] });
      expect(creada.outcome).toBe("created");
      const coincidentes = (await pacientesDe(s, A.doctor)).filter((p) => p.phone === A_PHONE && p.date_of_birth === A_DOB);
      expect(coincidentes).toHaveLength(2);
    }));

  it("P9 · con dos coincidencias, confirmar solo una vuelve a avisar con las dos; confirmar las dos crea", () => {
    let otra = "";
    return asA(
      async (s) => {
        const sinConfirmar = await filas(s, igual);
        expect(sinConfirmar.map((r) => [r.outcome, r.patient_id])).toEqual([["duplicate", otra], ["duplicate", A_PATIENT]]); // de la más reciente a la más antigua
        const parcial = await filas(s, { ...igual, ack: [A_PATIENT] });
        expect(parcial.map((r) => [r.outcome, r.patient_id])).toEqual([["duplicate", otra], ["duplicate", A_PATIENT]]);
        const total = await filas(s, { ...igual, ack: [A_PATIENT, otra] });
        expect(total).toHaveLength(1);
        expect(total[0].outcome).toBe("created");
      },
      async (s) => {
        otra = await sembrar(s, A.doctor, { dob: A_DOB, phone: "+52 81 1111 1111", at: "2999-01-01T00:00:00Z" });
      },
    );
  });

  it("devuelve como máximo 20 coincidencias", () =>
    asA(
      async (s) => {
        const res = await filas(s, igual);
        expect(res).toHaveLength(20);
        expect(res.every((r) => r.outcome === "duplicate")).toBe(true);
      },
      async (s) => {
        for (let i = 0; i < 24; i++) await sembrar(s, A.doctor, { dob: A_DOB, phone: A_PHONE });
      },
    ));

  /** n coincidencias de A_PATIENT, una por minuto, posteriores a la semilla (la última sembrada es la más reciente). */
  const sembrarCoincidencias = async (s: Session, n: number) => {
    const ids: string[] = [];
    for (let i = 0; i < n; i++) {
      ids.push(await sembrar(s, A.doctor, { dob: A_DOB, phone: A_PHONE, at: new Date(Date.UTC(2999, 0, 1, 0, i)).toISOString() }));
    }
    return ids;
  };

  it("las 20 devueltas son las más recientes, de la más nueva a la más vieja", () => {
    let sembradas: string[] = [];
    return asA(
      async (s) => {
        const res = await filas(s, igual);
        expect(res.map((r) => r.patient_id)).toEqual(sembradas.slice(-20).reverse());
      },
      async (s) => {
        sembradas = await sembrarCoincidencias(s, 25);
      },
    );
  });

  it.each([21, 25])("con %i coincidencias (más la de la semilla), confirmar las 20 mostradas crea la ficha", (n) =>
    asA(
      async (s) => {
        const aviso = await filas(s, igual);
        expect(aviso).toHaveLength(20);
        const [r] = await filas(s, { ...igual, ack: aviso.map((a) => a.patient_id) });
        expect(r.outcome).toBe("created");
        expect((await bitacora(s, r.patient_id)).map((l) => l.action)).toEqual(["create"]);
      },
      async (s) => {
        await sembrarCoincidencias(s, n);
      },
    ));

  it("confirmar 20 coincidencias que no son las mostradas vuelve a avisar y no escribe nada", () => {
    let sembradas: string[] = [];
    return asA(
      async (s) => {
        const fichas = await pacientesDe(s, A.doctor);
        // Las 20 más antiguas (A_PATIENT de la semilla es más vieja que las sembradas): no son las mostradas.
        const viejas = [A_PATIENT, ...sembradas.slice(0, 19)];
        const res = await filas(s, { ...igual, ack: viejas });
        expect(res.every((r) => r.outcome === "duplicate")).toBe(true);
        expect(res.map((r) => r.patient_id)).toEqual(sembradas.slice(-20).reverse());
        expect(await pacientesDe(s, A.doctor)).toEqual(fichas);
      },
      async (s) => {
        sembradas = await sembrarCoincidencias(s, 25);
      },
    );
  });

  it("con más de 20 coincidencias, confirmar solo 19 de las 20 mostradas sigue avisando y no escribe nada", () =>
    asA(
      async (s) => {
        const fichas = await pacientesDe(s, A.doctor);
        const aviso = await filas(s, igual);
        expect(aviso).toHaveLength(20);
        const res = await filas(s, { ...igual, ack: aviso.slice(1).map((a) => a.patient_id) });
        expect(res.every((r) => r.outcome === "duplicate")).toBe(true);
        expect(await pacientesDe(s, A.doctor)).toEqual(fichas);
      },
      async (s) => {
        await sembrarCoincidencias(s, 25);
      },
    ));

  it("una coincidencia creada después del aviso entra en las mostradas y vuelve a avisar", () =>
    asA(async (s) => {
      // Tras sembrar 25 a mano, el aviso muestra 20.
      await comoDueno(s, "authenticated", () => sembrarCoincidencias(s, 25));
      const aviso = await filas(s, igual);
      expect(aviso).toHaveLength(20);
      // Otra alta con esos datos llega entre el aviso y la confirmación.
      const nueva = await comoDueno(s, "authenticated", () => sembrar(s, A.doctor, { dob: A_DOB, phone: A_PHONE, at: "3000-01-01T00:00:00Z" }));
      const res = await filas(s, { ...igual, ack: aviso.map((a) => a.patient_id) });
      expect(res.every((r) => r.outcome === "duplicate")).toBe(true);
      expect(res[0].patient_id).toBe(nueva);
      // Confirmando lo que ahora se muestra, se crea.
      const [r] = await filas(s, { ...igual, ack: res.map((a) => a.patient_id) });
      expect(r.outcome).toBe("created");
    }));

  it("tope de confirmaciones: 20 ids pasan; 21 dan too_many_acknowledged sin escribir ficha ni bitácora", () =>
    asA(async (s) => {
      const id = (i: number) => `c1000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
      const veinte = [A_PATIENT, ...Array.from({ length: 19 }, (_, i) => id(i))];
      expect(await codigoAlta(s, { ...igual, ack: veinte })).toBe("ok");
      const fichas = await pacientesDe(s, A.doctor);
      const lineas = await totalBitacora(s);
      expect(await codigoAlta(s, { ...igual, ack: [...veinte, id(19)] })).toBe("too_many_acknowledged");
      // Con datos inválidos gana el error de los datos (el tope va después de validar).
      expect(await codigoAlta(s, { ...igual, first: "A", ack: [...veinte, id(19)] })).toBe("invalid_name");
      expect(await pacientesDe(s, A.doctor)).toEqual(fichas);
      expect(await totalBitacora(s)).toBe(lineas);
    }));

  it("un null entre las confirmaciones no salta el aviso de duplicado", () =>
    asA(async (s) => {
      const res = await filas(s, { ...igual, ack: [null as unknown as string] });
      expect(res.map((r) => [r.outcome, r.patient_id])).toEqual([["duplicate", A_PATIENT]]);
    }));

  it("el nombre no cuenta: 'Ma. Guadalupe' frente a 'María Guadalupe' da aviso", () =>
    asA(
      async (s) => {
        const res = await filas(s, { dob: "1970-01-01", phone: "+528177770001", first: "María", last: "Guadalupe" });
        expect(res.map((r) => r.outcome)).toEqual(["duplicate"]);
      },
      async (s) => {
        await sembrar(s, A.doctor, { first: "Ma.", last: "Guadalupe", dob: "1970-01-01", phone: "+528177770001" });
      },
    ));

  it("P10 · una ficha de otro consultorio con el mismo celular y fecha no avisa; su id en p_acknowledged no cambia nada", () => {
    const ajena = { dob: "1985-01-01", phone: "+528199999999" };
    let idB = "";
    return asA(
      async (s) => {
        const lineasB = (await pacientesDe(s, B.doctor)).length;
        const sin = await filas(s, { ...ajena, first: "Propia", last: "Ficha Ficticia" });
        expect(sin.map((r) => r.outcome)).toEqual(["created"]);
        const conId = await filas(s, { ...ajena, first: "Otra", last: "Ficha Ficticia", ack: [idB, "00000000-0000-4000-8000-000000000999"] });
        // La primera ya es de A y sí coincide: avisa solo con la suya, nunca con la de B.
        expect(conId.map((r) => [r.outcome, r.patient_id])).toEqual([["duplicate", sin[0].patient_id]]);
        expect((await pacientesDe(s, B.doctor)).length).toBe(lineasB);
      },
      async (s) => {
        idB = await sembrar(s, B.doctor, ajena);
      },
    );
  });

  it("P10 · con una coincidencia propia sin confirmar, confirmar la ficha de otro consultorio no basta", () => {
    let idB = "";
    let propia = "";
    return asA(
      async (s) => {
        const res = await filas(s, { dob: "1985-01-01", phone: "+528199999999", ack: [idB] });
        expect(res.map((r) => [r.outcome, r.patient_id])).toEqual([["duplicate", propia]]);
        const ok = await filas(s, { dob: "1985-01-01", phone: "+528199999999", ack: [idB, propia] });
        expect(ok.map((r) => r.outcome)).toEqual(["created"]);
      },
      async (s) => {
        idB = await sembrar(s, B.doctor, { dob: "1985-01-01", phone: "+528199999999" });
        propia = await sembrar(s, A.doctor, { dob: "1985-01-01", phone: "+528199999999" });
      },
    );
  });

  it("P11 · ninguna respuesta de A contiene ids de otro consultorio", () =>
    asA(
      async (s) => {
        const respuestas: Fila[] = [];
        for (const extra of [igual, { dob: "1975-03-21", phone: "+526641111111" }, { dob: "1985-01-01", phone: "+528199999999" }, datos()]) {
          respuestas.push(...(await filas(s, extra)));
        }
        const propios = new Set((await pacientesDe(s, A.doctor)).map((p) => p.id));
        const deB = new Set((await pacientesDe(s, B.doctor)).map((p) => p.id));
        expect(respuestas.length).toBeGreaterThan(0);
        for (const r of respuestas) {
          expect(deB.has(r.patient_id), r.patient_id).toBe(false);
          expect(propios.has(r.patient_id), r.patient_id).toBe(true);
        }
        // Y la ficha 1975-03-21 / +526641111111 de B (B_PATIENT) no apareció como aviso.
        expect(respuestas.some((r) => r.patient_id === B_PATIENT)).toBe(false);
      },
      async (s) => {
        await sembrar(s, B.doctor, { dob: "1985-01-01", phone: "+528199999999" });
      },
    ));
});

describe.skipIf(!dbAvailable())("Alta manual: permisos y sesiones sin consultorio", () => {
  it("P12 · un usuario sin consultorio recibe not_allowed y no se escribe nada", () =>
    asC(async (s) => {
      const r = await crear(s);
      expect(r).toMatchObject({ ok: false, message: "not_allowed" });
      await comoDueno(s, null, async () => {
        expect((await s.rows("select 1 from public.patients where phone = '+528155550101'"))).toEqual([]);
      });
    }));

  it("P12 · anon no puede ejecutar create_patient (permiso denegado) y no se escribe nada", () =>
    asAnon(async (s) => {
      const r = await crear(s);
      expect(r).toMatchObject({ ok: false, code: "42501" });
      expect(r.ok ? "" : r.message).toMatch(/permission denied/);
    }));

  it("P12 · service_role no puede ejecutar create_patient", () =>
    asOwner(async (s) => {
      await s.query("set local role service_role");
      const r = await crear(s);
      expect(r.ok).toBe(false);
      expect(r.ok ? "" : r.message).toMatch(/permission denied/);
    }));

  it("P12 · ni anon ni service_role ejecutan las funciones auxiliares", async () => {
    const llamadas = ["select public.person_name_normalize('Ana')", "select public.person_input_error('Ana', 'López', '1990-01-01', '+528112345678', '', current_date)"];
    await asAnon(async (s) => {
      for (const q of llamadas) expect(await errorOf(s, q)).toMatch(/permission denied/);
    });
    await asOwner(async (s) => {
      await s.query("set local role service_role");
      for (const q of llamadas) expect(await errorOf(s, q)).toMatch(/permission denied/);
    });
  });

  it("P17 · el alta no abre la puerta de privacy_consents: authenticated sigue sin poder insertar", () =>
    asA(async (s) => {
      await filas(s);
      const msg = await errorOf(
        s,
        "insert into public.privacy_consents (doctor_id, patient_id, notice_version, channel) values ($1, $2, 'legacy', 'online_booking')",
        [A.doctor, A_PATIENT],
      );
      expect(msg).toMatch(/permission denied|row-level security/);
    }));

  it("el médico B tampoco ve ni usa las fichas de A: sus altas con los datos de A crean sin aviso", () =>
    asB(async (s) => {
      const res = await filas(s, { dob: A_DOB, phone: A_PHONE, ack: [A_PATIENT] });
      expect(res.map((r) => r.outcome)).toEqual(["created"]);
      const propias = await pacientesDe(s, B.doctor);
      expect(propias.some((p) => p.id === res[0].patient_id)).toBe(true);
      expect((await pacientesDe(s, A.doctor)).some((p) => p.id === res[0].patient_id)).toBe(false);
    }));
});

describe.skipIf(!dbAvailable())("Alta manual: funciones auxiliares y catálogo", () => {
  it("P13 · person_name_normalize da el nombre normalizado del juego compartido", () =>
    asA(async (s) => {
      for (const [entrada, guardado] of nombresValidos) {
        const [r] = await s.rows<{ n: string }>("select public.person_name_normalize($1) as n", [entrada]);
        expect(r.n, JSON.stringify(entrada)).toBe(guardado);
      }
      expect((await s.rows<{ n: string }>("select public.person_name_normalize(null) as n"))[0].n).toBe("");
    }));

  it("P13 · person_input_error da el mismo código que create_patient para cada caso del juego compartido", () =>
    asA(async (s) => {
      const base = { first: "Ana", last: "López", phone: "+528112345678", email: "", dob: "1990-05-17" };
      const casos: { cambio: Partial<typeof base>; codigo: string }[] = [];
      for (const v of [...nombresValidos.map((n) => n[0]), ...nombresInvalidos]) casos.push({ cambio: { first: v }, codigo: "invalid_name" }, { cambio: { last: v }, codigo: "invalid_name" });
      for (const v of [...celularesValidos, ...celularesInvalidos]) casos.push({ cambio: { phone: v }, codigo: "invalid_phone" });
      for (const v of [...correosValidos, ...correosInvalidos]) casos.push({ cambio: { email: v }, codigo: "invalid_email" });
      for (const c of casos) {
        const v = { ...base, ...c.cambio };
        const [r] = await s.rows<{ e: string | null }>(
          `select public.person_input_error(public.person_name_normalize($1), public.person_name_normalize($2), $3::date, $4, lower(btrim($5)), '2026-12-17'::date) as e`,
          [v.first, v.last, v.dob, v.phone, v.email],
        );
        const alta = await codigoAlta(s, { first: v.first, last: v.last, phone: v.phone, email: v.email, dob: v.dob });
        expect(r.e ?? "ok", JSON.stringify(c.cambio)).toBe(alta);
      }
    }));

  it("P13 · person_input_error valida la fecha contra el 'hoy' recibido (hoy y 120 años sí; mañana, 120 años + 1 día y nula no)", () =>
    asA(async (s) => {
      const hoy = "2026-12-17";
      const q = "select public.person_input_error('Ana', 'López', $1::date, '+528112345678', '', $2::date) as e";
      for (const [dob, esperado] of [[hoy, null], ["1906-12-17", null], ["2026-12-18", "invalid_birth_date"], ["1906-12-16", "invalid_birth_date"], [null, "invalid_birth_date"]] as const) {
        expect((await s.rows<{ e: string | null }>(q, [dob, hoy]))[0].e, String(dob)).toBe(esperado);
      }
      expect((await s.rows<{ e: string | null }>(q, ["1990-01-01", null]))[0].e).toBe("invalid_birth_date");
    }));

  it("P14 · catálogo: create_patient es definer (T-034), volátil, con search_path vacío y origen app; book_appointment sigue con 11 parámetros", () =>
    asOwner(async (s) => {
      const [f] = await s.rows<{ prosecdef: boolean; provolatile: string; proconfig: string[]; pronargs: number }>(
        "select prosecdef, provolatile, proconfig, pronargs from pg_proc where oid = 'public.create_patient(text, text, date, text, text, uuid[])'::regprocedure",
      );
      expect(f.prosecdef).toBe(true);
      expect(f.provolatile).toBe("v");
      expect(f.pronargs).toBe(6);
      expect(f.proconfig).toEqual(expect.arrayContaining(['search_path=""']));
      expect((await s.rows<{ src: string }>("select prosrc as src from pg_proc where oid = 'public.create_patient(text, text, date, text, text, uuid[])'::regprocedure"))[0].src).toContain("set_config('medicos.access_origin', 'app', true)");
      for (const nombre of ["person_name_normalize", "person_input_error"]) {
        const [p] = await s.rows<{ prosecdef: boolean; provolatile: string; proconfig: string[] }>("select prosecdef, provolatile, proconfig from pg_proc where proname = $1 and pronamespace = 'public'::regnamespace", [nombre]);
        expect(p.prosecdef, nombre).toBe(false);
        expect(p.provolatile, nombre).toBe("i");
        expect(p.proconfig, nombre).toEqual(expect.arrayContaining(['search_path=""']));
      }
      const libros = await s.rows<{ pronargs: number }>("select pronargs from pg_proc where proname = 'book_appointment' and pronamespace = 'public'::regnamespace");
      expect(libros.map((l) => l.pronargs)).toEqual([11]);
    }));

  it("P14 · solo authenticated tiene execute en create_patient", () =>
    asOwner(async (s) => {
      const rows = await s.rows<{ rol: string; ok: boolean }>(
        `select r as rol, has_function_privilege(r, 'public.create_patient(text, text, date, text, text, uuid[])', 'execute') as ok
         from unnest(array['anon', 'authenticated', 'service_role']) as r`,
      );
      expect(Object.fromEntries(rows.map((r) => [r.rol, r.ok]))).toEqual({ anon: false, authenticated: true, service_role: false });
    }));
});

describe.skipIf(!dbAvailable())("Alta manual: concurrencia y convivencia con la reserva en línea", () => {
  it("P15 · dos altas iguales a la vez, sin confirmar: una se crea y la otra avisa", async () => {
    const dob = "1999-09-09";
    const phone = "+528133330909";
    const limpiar = async () => {
      const c = await getPool().connect();
      try {
        await c.query("begin");
        const { rows } = await c.query("select id from public.patients where doctor_id = $1 and phone = $2", [A.doctor, phone]);
        const ids = rows.map((r) => r.id as string);
        await c.query("delete from public.patients where id = any($1)", [ids]);
        await c.query("alter table public.access_log disable trigger user");
        await c.query("delete from public.access_log where patient_id = any($1) or entity_id = any($1)", [ids]);
        await c.query("alter table public.access_log enable trigger user");
        await c.query("commit");
      } catch (e) {
        await c.query("rollback").catch(() => undefined);
        throw e;
      } finally {
        c.release();
      }
    };
    await limpiar();
    try {
      const res = await concurrently(2, { role: "authenticated", sub: A.user }, SQL, params(datos({ dob, phone })));
      const resultados = res.map((r) => (r as Fila[])[0].outcome).sort();
      expect(resultados).toEqual(["created", "duplicate"]);
      const pool = getPool();
      const { rows } = await pool.query("select count(*)::int as n from public.patients where doctor_id = $1 and phone = $2", [A.doctor, phone]);
      expect(rows[0].n).toBe(1);
    } finally {
      await limpiar();
    }
  });

  it("P16 · una reserva en línea con el mismo celular, fecha y nombre exactos reutiliza la ficha creada a mano y agrega su evento de consentimiento", () => {
    const v = { first: "Lucía", last: "Ramírez Ficticia", dob: "1988-02-14", phone: "+526645550101", email: "lucia@ejemplo.test" };
    return asB(
      async (s) => {
        const [creada] = await filas(s, v);
        expect(creada.outcome).toBe("created");
        expect(await consentimientos(s, creada.patient_id)).toEqual([]);
        const antes = await pacientesDe(s, B.doctor);

        await s.query("reset role");
        await s.query("set local role anon");
        const { sql, params: p } = bookingArgs(B.slug, B_TYPE, SLOT, { ...v, consent: true });
        const r = await s.try(sql, p);
        expect(r.ok, r.ok ? "" : r.message).toBe(true);

        const despues = await pacientesDe(s, B.doctor, "anon");
        expect(despues).toHaveLength(antes.length);
        await s.query("reset role");
        const citas = await s.rows<{ patient_id: string }>("select patient_id from public.appointments where starts_at = $1::timestamptz and doctor_id = $2", [SLOT, B.doctor]);
        expect(citas.map((c) => c.patient_id)).toEqual([creada.patient_id]);
        const eventos = await s.rows<{ channel: string; event: string }>("select channel, event from public.privacy_consents where patient_id = $1", [creada.patient_id]);
        expect(eventos).toEqual([{ channel: "online_booking", event: "granted" }]);
      },
      widenBookingHorizon,
    );
  });

  it("la ficha creada a mano no cambia las fichas de B_PATIENT ni de A_PATIENT", () =>
    asA(async (s) => {
      const antes = await comoDueno(s, "authenticated", () => s.rows("select * from public.patients where id = any($1) order by id", [[A_PATIENT, B_PATIENT]]));
      await filas(s);
      const despues = await comoDueno(s, "authenticated", () => s.rows("select * from public.patients where id = any($1) order by id", [[A_PATIENT, B_PATIENT]]));
      expect(despues).toEqual(antes);
    }));
});
