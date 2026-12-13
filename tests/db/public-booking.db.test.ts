import { afterAll, describe, expect, it } from "vitest";
import { A, B, as, asA, asAnon, asB, bookingArgs, closePool, dbAvailable, futureWednesday, widenBookingHorizon, type Session } from "./helpers";

afterAll(closePool);

const B_TYPE = "b0000000-0000-4000-8000-000000000003";
const WINTER = futureWednesday(0);
const SLOT = `${WINTER}T17:00:00Z`; // 09:00 en Tijuana, invierno

const prepare = async (s: Session) => widenBookingHorizon(s);

const reservar = (s: Session, extra: Partial<Record<string, unknown>> = {}, startsAt = SLOT, slug = B.slug) => {
  const { sql, params } = bookingArgs(slug, B_TYPE, startsAt, extra);
  return s.try(sql, params);
};

const visitante = <T>(fn: (s: Session) => Promise<T>) => as({ role: "anon" }, fn, prepare);

describe.skipIf(!dbAvailable())("Funciones públicas: el visitante solo ve lo mínimo", () => {
  it("el directorio lista solo médicos publicados", () =>
    asAnon(async (s) => {
      const rows = await s.rows<{ slug: string }>("select slug from public.public_doctors()");
      expect(rows.map((r) => r.slug)).toEqual([B.slug]);
    }));

  it("el directorio no expone contacto ni datos fiscales", () =>
    asAnon(async (s) => {
      const [row] = await s.rows<Record<string, unknown>>("select * from public.public_doctors()");
      for (const prohibida of ["email", "phone", "billing_rfc", "user_id", "id", "license_number"]) {
        expect(Object.keys(row)).not.toContain(prohibida);
      }
    }));

  it("la página pública de un médico sin publicar no existe para un visitante", () =>
    asAnon(async (s) => {
      const [{ d }] = await s.rows<{ d: unknown }>("select public.public_doctor($1) as d", [A.slug]);
      expect(d).toBeNull();
    }));

  it("un médico ve su propia página antes de publicarla, pero no la de otro sin publicar", async () => {
    await asA(async (s) => {
      const [{ d }] = await s.rows<{ d: { slug: string } | null }>("select public.public_doctor($1) as d", [A.slug]);
      expect(d?.slug).toBe(A.slug);
    });
    await asB(async (s) => {
      const [{ d }] = await s.rows<{ d: unknown }>("select public.public_doctor($1) as d", [A.slug]);
      expect(d).toBeNull();
    });
  });

  it("la página pública no incluye correo, teléfono ni datos fiscales", () =>
    asAnon(async (s) => {
      const [{ d }] = await s.rows<{ d: Record<string, unknown> }>("select public.public_doctor($1) as d", [B.slug]);
      expect(d.slug).toBe(B.slug);
      const texto = JSON.stringify(d);
      expect(texto).not.toContain("medico.b@ejemplo.test");
      expect(texto).not.toContain("+526640000002");
      expect(texto).not.toContain("XAXX010101001");
    }));

  it("el tiempo ocupado solo trae inicio y fin, sin pacientes ni títulos", () =>
    asAnon(async (s) => {
      const res = await s.query("select * from public.public_busy($1, '2026-01-01', '2026-03-01')", [B.slug]);
      expect(res.fields.map((f) => f.name)).toEqual(["starts_at", "ends_at"]);
      expect(res.rowCount).toBe(4); // 2 citas + 2 eventos importados
    }));

  it("no se puede pedir el tiempo ocupado de un médico sin publicar ni de un rango enorme", () =>
    asAnon(async (s) => {
      expect((await s.query("select * from public.public_busy($1, '2026-01-01', '2026-03-01')", [A.slug])).rowCount).toBe(0);
      expect((await s.query("select * from public.public_busy($1, '2020-01-01', '2030-01-01')", [B.slug])).rowCount).toBe(0);
    }));

  it("booking_view con un enlace desconocido no devuelve nada", () =>
    asAnon(async (s) => {
      const [{ v }] = await s.rows<{ v: unknown }>("select public.booking_view(gen_random_uuid()) as v");
      expect(v).toBeNull();
    }));

  it("booking_view muestra solo el nombre de pila del paciente", () =>
    asAnon(async (s) => {
      const [{ v }] = await s.rows<{ v: Record<string, unknown> }>("select public.booking_view($1) as v", [
        "b0000000-0000-4000-8000-0000000000f5",
      ]);
      expect(v.patientFirstName).toBe("Paciente");
      const texto = JSON.stringify(v);
      expect(texto).not.toContain("Uno Beta");
      expect(texto).not.toContain("+526641111111");
      expect(texto).not.toContain("p1b@ejemplo.test");
    }));

  describe("autofactura por token", () => {
    it("devuelve el cobro pagado con su token aleatorio", () =>
      asAnon(async (s) => {
        const rows = await s.rows("select * from public.self_invoice_context($1)", ["b0000000-0000-4000-8000-0000000000e6"]);
        expect(rows).toHaveLength(1);
      }));

    it("no devuelve cobros pendientes ni tokens desconocidos", () =>
      asAnon(async (s) => {
        expect(await s.rows("select * from public.self_invoice_context($1)", ["b0000000-0000-4000-8000-0000000000e7"])).toEqual([]);
        expect(await s.rows("select * from public.self_invoice_context(gen_random_uuid())")).toEqual([]);
      }));

    it("el identificador del cobro no sirve como token", () =>
      asAnon(async (s) => {
        expect(await s.rows("select * from public.self_invoice_context($1)", ["b0000000-0000-4000-8000-000000000006"])).toEqual([]);
      }));
  });
});

describe.skipIf(!dbAvailable())("Reserva en línea del paciente", () => {
  it("un visitante reserva y recibe un enlace privado", () =>
    visitante(async (s) => {
      const r = await reservar(s);
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      const token = (r.res.rows[0] as { token: string }).token;
      const [{ v }] = await s.rows<{ v: { status: string; startsAt: string; patientFirstName: string } }>(
        "select public.booking_view($1) as v",
        [token],
      );
      expect(v.status).toBe("scheduled");
      expect(new Date(v.startsAt).toISOString()).toBe(new Date(SLOT).toISOString());
      expect(v.patientFirstName).toBe("Paciente");
    }));

  it("la reserva crea al paciente, su cita y el consentimiento ligado a la cita, en el consultorio correcto", () =>
    visitante(async (s) => {
      expect((await reservar(s)).ok).toBe(true);
      await s.query("reset role");
      const rows = await s.rows<{ doctor_id: string; channel: string; consent: boolean; ends: string }>(
        `select a.doctor_id, a.channel, exists (select 1 from public.privacy_consents c where c.patient_id = p.id and c.appointment_id = a.id and c.event = 'granted') as consent, a.ends_at::text as ends
         from public.appointments a join public.patients p on p.id = a.patient_id
         where p.last_name = 'Reserva'`,
      );
      expect(rows).toHaveLength(1);
      expect(rows[0].doctor_id).toBe(B.doctor);
      expect(rows[0].channel).toBe("marketplace");
      expect(rows[0].consent).toBe(true);
    }));

  it("la reserva en un consultorio no aparece en el otro", () =>
    as({ role: "authenticated", sub: A.user }, async (s) => {
      await s.query("reset role");
      await s.query("set local role anon");
      expect((await reservar(s)).ok).toBe(true);
      await s.query("reset role");
      await s.query("set local role authenticated");
      await s.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: A.user })]);
      expect(await s.rows("select 1 from public.patients where last_name = 'Reserva'")).toEqual([]);
      expect(await s.rows("select 1 from public.appointments where channel = 'marketplace'")).toEqual([]);
    }, prepare));

  it("dos pacientes no pueden tomar el mismo horario", () =>
    visitante(async (s) => {
      expect((await reservar(s)).ok).toBe(true);
      const segunda = await reservar(s, { phone: "+526649999999", first: "Otra", last: "Persona" });
      expect(!segunda.ok && segunda.message).toBe("slot_taken");
    }));

  it("un evento importado del calendario bloquea el horario", () =>
    visitante(async (s) => {
      await s.query("reset role");
      await s.query(
        "insert into public.calendar_events (doctor_id, external_uid, starts_at, ends_at) values ($1, 'bloqueo', $2::timestamptz, $2::timestamptz + interval '1 hour')",
        [B.doctor, SLOT],
      );
      await s.query("set local role anon");
      const r = await reservar(s);
      expect(!r.ok && r.message).toBe("slot_taken");
    }));

  it("una cita cancelada libera el horario", () =>
    visitante(async (s) => {
      const r = await reservar(s);
      if (!r.ok) throw new Error(r.message);
      const token = (r.res.rows[0] as { token: string }).token;
      const [{ c }] = await s.rows<{ c: string }>("select public.cancel_booking($1) as c", [token]);
      expect(c).toBe("cancelled");
      const otra = await reservar(s, { phone: "+526649999999", first: "Otra", last: "Persona" });
      expect(otra.ok).toBe(true);
    }));

  it("cancelar dos veces o con un enlace desconocido no cambia nada", () =>
    visitante(async (s) => {
      const r = await reservar(s);
      if (!r.ok) throw new Error(r.message);
      const token = (r.res.rows[0] as { token: string }).token;
      await s.query("select public.cancel_booking($1)", [token]);
      expect((await s.rows<{ c: string }>("select public.cancel_booking($1) as c", [token]))[0].c).toBe("already_cancelled");
      expect((await s.rows<{ c: string }>("select public.cancel_booking(gen_random_uuid()) as c"))[0].c).toBe("not_found");
    }));

  it.each([
    ["sin consentimiento de privacidad", { consent: false }, SLOT, B.slug, "consent_required"],
    ["con nombre demasiado corto", { first: "A" }, SLOT, B.slug, "invalid_name"],
    ["con un teléfono que no es mexicano de 10 dígitos", { phone: "6641234567" }, SLOT, B.slug, "invalid_phone"],
    ["con un correo mal escrito", { email: "no-es-correo" }, SLOT, B.slug, "invalid_email"],
    ["con una fecha de nacimiento futura", { dob: "2999-01-01" }, SLOT, B.slug, "invalid_birth_date"],
    ["con una hora dentro del tiempo mínimo de anticipación", {}, new Date(Date.now() + 30 * 60_000).toISOString(), B.slug, "too_soon"],
    ["con un médico que no existe", {}, SLOT, "nadie-existe", "doctor_not_found"],
    ["con un médico sin publicar", {}, SLOT, A.slug, "doctor_not_found"],
  ] as const)("rechaza la reserva %s", (_caso, extra, startsAt, slug, error) =>
    visitante(async (s) => {
      const r = await reservar(s, extra, startsAt, slug);
      expect(r.ok).toBe(false);
      if (!r.ok && error) expect(r.message).toBe(error);
    }),
  );

  it("rechaza una hora más allá del horizonte de reserva del médico", () =>
    asAnon(async (s) => {
      const r = await reservar(s, {}, new Date(Date.now() + 60 * 86_400_000).toISOString());
      expect(!r.ok && r.message).toBe("too_far");
    }));

  it("no se puede reservar un tipo de consulta de otro médico", () =>
    visitante(async (s) => {
      const { sql, params } = bookingArgs(B.slug, "a0000000-0000-4000-8000-000000000003", SLOT);
      const r = await s.try(sql, params);
      expect(!r.ok && r.message).toBe("type_not_found");
    }));

  it("un mismo teléfono no puede acumular más de tres reservas en línea pendientes", () =>
    visitante(async (s) => {
      for (let i = 0; i < 3; i++) {
        const hora = `${WINTER}T${String(17 + i).padStart(2, "0")}:00:00Z`;
        expect((await reservar(s, {}, hora)).ok).toBe(true);
      }
      const cuarta = await reservar(s, {}, `${WINTER}T21:00:00Z`);
      expect(!cuarta.ok && cuarta.message).toBe("too_many_bookings");
    }));
});
