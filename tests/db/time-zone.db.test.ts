import { afterAll, describe, expect, it } from "vitest";
import { A, B, as, asA, asAnon, asC, asOwner, bookingArgs, closePool, dbAvailable, errorOf, futureWednesday, widenBookingHorizon, type Session } from "./helpers";

afterAll(closePool);

const ZONES = [
  "America/Tijuana", "America/Hermosillo", "America/Mazatlan", "America/Ciudad_Juarez",
  "America/Ojinaga", "America/Chihuahua", "America/Matamoros", "America/Monterrey",
  "America/Bahia_Banderas", "America/Mexico_City", "America/Merida", "America/Cancun",
];

const B_TYPE = "b0000000-0000-4000-8000-000000000003"; // 30 min
const A_TYPE = "a0000000-0000-4000-8000-000000000003"; // 30 min

// Miércoles de verano (UTC-7 en Tijuana) y de invierno (UTC-8). Horario de los dos médicos: 09:00-14:00 y 16:00-19:00.
const SUMMER = futureWednesday(6);
const WINTER = futureWednesday(0);

/** Publica a A (viene sin publicar) y quita el tope de 180 días, para reservar en verano e invierno. */
async function escenario(s: Session) {
  await widenBookingHorizon(s);
  await s.query("update public.doctors set published = true");
}

async function reservar(s: Session, slug: string, type: string, isoUtc: string) {
  const { sql, params } = bookingArgs(slug, type, isoUtc);
  return s.try(sql, params);
}

describe.skipIf(!dbAvailable())("Zona horaria del consultorio (migración clinic_time_zone)", () => {
  describe("zonas permitidas", () => {
    it.each(["Europe/Madrid", "UTC", "America/New_York", "america/tijuana", "", "Mexico/General"])(
      "el consultorio rechaza la zona '%s'",
      (zone) =>
        asOwner(async (s) => {
          const msg = await errorOf(s, "update public.clinics set time_zone = $1 where id = $2", [zone, A.clinic]);
          expect(msg).toMatch(/clinics_time_zone_allowed/);
        }),
    );

    it("el consultorio rechaza una zona vacía (null)", () =>
      asOwner(async (s) => {
        expect(await errorOf(s, "update public.clinics set time_zone = null where id = $1", [A.clinic])).toMatch(
          /null value in column "time_zone"|clinics_time_zone_allowed/,
        );
      }));

    it.each(ZONES)("el consultorio acepta la zona '%s'", (zone) =>
      asOwner(async (s) => {
        const r = await s.query("update public.clinics set time_zone = $1 where id = $2", [zone, A.clinic]);
        expect(r.rowCount).toBe(1);
      }),
    );

    it("el médico no puede guardar una zona fuera de la lista en su consultorio", () =>
      asA(async (s) => {
        expect(await errorOf(s, "update public.clinics set time_zone = 'Europe/Madrid' where id = $1", [A.clinic])).toMatch(
          /clinics_time_zone_allowed/,
        );
      }));

    it("el médico puede cambiar la zona de su consultorio a otra permitida", () =>
      asA(async (s) => {
        const r = await s.query("update public.clinics set time_zone = 'America/Tijuana' where id = $1", [A.clinic]);
        expect(r.rowCount).toBe(1);
      }));
  });

  describe("reserva en el consultorio de Tijuana", () => {
    it("acepta las 09:00 locales en verano (16:00 UTC)", () =>
      as_escenario((s) => reservar(s, B.slug, B_TYPE, `${SUMMER}T16:00:00Z`), true));

    it("acepta las 09:00 locales en invierno (17:00 UTC)", () => as_escenario((s) => reservar(s, B.slug, B_TYPE, `${WINTER}T17:00:00Z`), true));

    it("rechaza las 08:00 locales en verano (15:00 UTC) por fuera de horario", () =>
      as_escenario((s) => reservar(s, B.slug, B_TYPE, `${SUMMER}T15:00:00Z`), false, "outside_hours"));

    it("rechaza las 08:00 locales en invierno (16:00 UTC) por fuera de horario", () =>
      as_escenario((s) => reservar(s, B.slug, B_TYPE, `${WINTER}T16:00:00Z`), false, "outside_hours"));

    it("la hora de verano no se aplica en invierno: 16:00 UTC en invierno son las 08:00 locales", () =>
      as_escenario((s) => reservar(s, B.slug, B_TYPE, `${WINTER}T16:00:00Z`), false, "outside_hours"));

    it("rechaza una consulta que termina después del cierre del bloque (13:45 locales, 30 min)", () =>
      as_escenario((s) => reservar(s, B.slug, B_TYPE, `${WINTER}T21:45:00Z`), false, "outside_hours"));

    it("acepta la última consulta que cabe antes del cierre (13:30 locales, 30 min)", () =>
      as_escenario((s) => reservar(s, B.slug, B_TYPE, `${WINTER}T21:30:00Z`), true));

    it("rechaza el hueco entre los dos bloques del horario (14:00 locales)", () =>
      as_escenario((s) => reservar(s, B.slug, B_TYPE, `${WINTER}T22:00:00Z`), false, "outside_hours"));

    it("rechaza un domingo, que no tiene horario", () => {
      const d = new Date(`${WINTER}T00:00:00Z`);
      d.setUTCDate(d.getUTCDate() + 4); // miércoles + 4 = domingo
      const day = d.toISOString().slice(0, 10);
      return as_escenario((s) => reservar(s, B.slug, B_TYPE, `${day}T17:00:00Z`), false, "outside_hours");
    });
  });

  describe("la misma hora UTC cae distinto según la zona del consultorio", () => {
    it("16:00 UTC en invierno son las 10:00 en Monterrey (se acepta) y las 08:00 en Tijuana (se rechaza)", async () => {
      await as_escenario((s) => reservar(s, A.slug, A_TYPE, `${WINTER}T16:00:00Z`), true);
      await as_escenario((s) => reservar(s, B.slug, B_TYPE, `${WINTER}T16:00:00Z`), false, "outside_hours");
    });

    it("Monterrey no cambia de hora: las 09:00 locales son 15:00 UTC en verano", () =>
      as_escenario((s) => reservar(s, A.slug, A_TYPE, `${SUMMER}T15:00:00Z`), true));

    it("al mover el consultorio de A a Tijuana, las mismas 16:00 UTC de invierno dejan de caber", async () => {
      await asOwner(async (s) => {
        await escenario(s);
        await s.query("update public.clinics set time_zone = 'America/Tijuana' where id = $1", [A.clinic]);
        const r = await reservar(s, A.slug, A_TYPE, `${WINTER}T16:00:00Z`);
        expect(!r.ok && r.message).toBe("outside_hours");
      });
    });
  });

  describe("funciones públicas con la zona del consultorio", () => {
    it("public_doctor devuelve clinic.timeZone de Tijuana", () =>
      asAnon(async (s) => {
        const [{ d }] = await s.rows<{ d: { clinic: { timeZone: string } } }>("select public.public_doctor($1) as d", [B.slug]);
        expect(d.clinic.timeZone).toBe("America/Tijuana");
      }));

    it("public_doctor devuelve clinic.timeZone de Monterrey al propio médico", () =>
      asA(async (s) => {
        const [{ d }] = await s.rows<{ d: { clinic: { timeZone: string } } }>("select public.public_doctor($1) as d", [A.slug]);
        expect(d.clinic.timeZone).toBe("America/Monterrey");
      }));

    it("booking_view devuelve clinic.timeZone con el enlace privado de la cita", () =>
      asAnon(async (s) => {
        const [{ v }] = await s.rows<{ v: { clinic: { timeZone: string } } }>("select public.booking_view($1) as v", [
          "b0000000-0000-4000-8000-0000000000f5",
        ]);
        expect(v.clinic.timeZone).toBe("America/Tijuana");
      }));

    it("la autofactura devuelve la zona del consultorio", () =>
      asAnon(async (s) => {
        const rows = await s.rows<{ clinic_time_zone: string }>(
          "select clinic_time_zone from public.self_invoice_context($1)",
          ["b0000000-0000-4000-8000-0000000000e6"],
        );
        expect(rows).toEqual([{ clinic_time_zone: "America/Tijuana" }]);
      }));
  });

  describe("alta del consultorio (create_my_practice)", () => {
    const alta = (zone: string | null) =>
      asC(async (s) => {
        await s.query(
          "select public.create_my_practice('Dr. Nuevo', 'Dr.', 'Pediatría', '+528100000000', 'Consultorio Nuevo', 'Tijuana', $1)",
          [zone],
        );
        const [row] = await s.rows<{ time_zone: string }>("select time_zone from public.clinics");
        return row.time_zone;
      });

    it("guarda la zona indicada", async () => {
      expect(await alta("America/Tijuana")).toBe("America/Tijuana");
    });

    it("sin zona (null) guarda Monterrey", async () => {
      expect(await alta(null)).toBe("America/Monterrey");
    });

    it("sin pasar el argumento de zona (llamada de seis argumentos) guarda Monterrey", () =>
      asC(async (s) => {
        await s.query(
          "select public.create_my_practice(p_full_name => 'Dr. Nuevo', p_title => 'Dr.', p_specialty => '', p_phone => '', p_clinic_name => 'Consultorio', p_city => 'Monterrey')",
        );
        const [row] = await s.rows<{ time_zone: string }>("select time_zone from public.clinics");
        expect(row.time_zone).toBe("America/Monterrey");
      }));

    it.each(["Europe/Madrid", "UTC", "America/New_York", ""])("rechaza la zona '%s' con invalid_time_zone", (zone) =>
      asC(async (s) => {
        const msg = await errorOf(
          s,
          "select public.create_my_practice('Dr. Nuevo', 'Dr.', '', '', 'Consultorio', 'Tijuana', $1)",
          [zone],
        );
        expect(msg).toBe("invalid_time_zone");
      }),
    );

    it("una zona inválida no deja consultorio ni perfil a medias", () =>
      asC(async (s) => {
        expect(
          await errorOf(s, "select public.create_my_practice('Dr. Nuevo', 'Dr.', '', '', 'Consultorio', 'Tijuana', 'UTC')"),
        ).toBe("invalid_time_zone");
        await s.query("reset role");
        const [{ n }] = await s.rows<{ n: string }>("select count(*) as n from public.clinics");
        expect(Number(n)).toBe(2);
      }));

    it("un médico que ya tiene consultorio no puede crear otro", () =>
      asA(async (s) => {
        expect(await errorOf(s, "select public.create_my_practice('Otro', 'Dr.', '', '', 'Otro', 'Tijuana', 'America/Tijuana')")).toBe(
          "practice already exists",
        );
      }));

    it("crea los cuatro tipos de consulta iniciales", () =>
      asC(async (s) => {
        await s.query("select public.create_my_practice('Dr. Nuevo', 'Dr.', '', '', 'Consultorio', 'Tijuana', 'America/Tijuana')");
        expect(await s.rows("select 1 from public.consultation_types")).toHaveLength(4);
      }));
  });
});

/** Corre `fn` como visitante sin sesión, con el escenario de reserva preparado. Verifica el resultado esperado. */
async function as_escenario(
  fn: (s: Session) => Promise<Awaited<ReturnType<Session["try"]>>>,
  debeAceptar: boolean,
  error?: string,
) {
  await as({ role: "anon" }, async (s) => {
    const r = await fn(s);
    if (debeAceptar) {
      expect(r.ok, r.ok ? "" : r.message).toBe(true);
    } else {
      expect(r.ok).toBe(false);
      if (!r.ok && error) expect(r.message).toBe(error);
    }
  }, escenario);
}
