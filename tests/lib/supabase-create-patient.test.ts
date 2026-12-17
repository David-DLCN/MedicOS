import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const rpc = vi.fn();
vi.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient: async () => ({ rpc }) }));

import { supabaseSource } from "@/lib/data/supabase/source";

const ID = "a0000000-0000-4000-8000-000000000004";
const OTRO = "b0000000-0000-4000-8000-000000000004";
const datos = { firstName: "Lucía", lastName: "Ramírez Ficticia", birthDate: "1988-02-14", phone: "+528155550101", email: "lucia@ejemplo.test" };

beforeEach(() => rpc.mockReset());

describe("fuente Supabase: createPatient", () => {
  it("llama a create_patient con los datos y sin parámetro de consentimiento", async () => {
    rpc.mockResolvedValue({ data: [{ outcome: "created", patient_id: ID }], error: null });
    expect(await supabaseSource.createPatient(datos, [])).toEqual({ status: "created", patientId: ID });
    expect(rpc).toHaveBeenCalledWith("create_patient", {
      p_first_name: "Lucía", p_last_name: "Ramírez Ficticia", p_date_of_birth: "1988-02-14", p_phone: "+528155550101", p_email: "lucia@ejemplo.test", p_acknowledged: [],
    });
    expect(Object.keys(rpc.mock.calls[0][1]).join()).not.toMatch(/consent/i);
  });

  it("solo manda ids con forma de uuid y sin repetidos", async () => {
    rpc.mockResolvedValue({ data: [{ outcome: "created", patient_id: ID }], error: null });
    await supabaseSource.createPatient(datos, [ID, "no-es-uuid", ID, "", "'; drop table patients; --", OTRO]);
    expect(rpc.mock.calls[0][1].p_acknowledged).toEqual([ID, OTRO]);
  });

  it("convierte las filas 'duplicate' en candidatos", async () => {
    rpc.mockResolvedValue({
      data: [
        { outcome: "duplicate", patient_id: ID, first_name: "Paciente", last_name: "Uno Alfa", created_at: "2026-01-01T12:00:00+00:00" },
        { outcome: "duplicate", patient_id: OTRO, first_name: "Paciente", last_name: "Dos", created_at: "2026-02-01T12:00:00+00:00" },
      ],
      error: null,
    });
    expect(await supabaseSource.createPatient(datos, [])).toEqual({
      status: "duplicate",
      candidates: [
        { id: ID, firstName: "Paciente", lastName: "Uno Alfa", createdAt: "2026-01-01T12:00:00.000Z" },
        { id: OTRO, firstName: "Paciente", lastName: "Dos", createdAt: "2026-02-01T12:00:00.000Z" },
      ],
    });
  });

  it.each([
    ["invalid_name", ["firstName", "lastName"]],
    ["invalid_phone", ["phone"]],
    ["invalid_email", ["email"]],
    ["invalid_birth_date", ["birthDate"]],
  ])("X7 · el código %s de la base marca %j con texto", async (codigo, campos) => {
    rpc.mockResolvedValue({ data: null, error: { message: codigo, code: "P0001" } });
    const r = await supabaseSource.createPatient(datos, []);
    expect(r.status).toBe("invalid");
    if (r.status !== "invalid") return;
    expect(Object.keys(r.fields).sort()).toEqual([...campos].sort());
    for (const texto of Object.values(r.fields)) expect(texto).toMatch(/\S/);
  });

  it("not_allowed lanza un error con solo el código", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "not_allowed", code: "P0001" } });
    await expect(supabaseSource.createPatient(datos, [])).rejects.toThrow(/^not_allowed$/);
  });

  it("too_many_acknowledged lanza un error con solo el código", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "too_many_acknowledged", code: "P0001" } });
    await expect(supabaseSource.createPatient(datos, [])).rejects.toThrow(/^too_many_acknowledged$/);
  });

  it("nunca manda más de 20 ids confirmados (el tope de create_patient)", async () => {
    rpc.mockResolvedValue({ data: [{ outcome: "created", patient_id: ID }], error: null });
    const ids = Array.from({ length: 25 }, (_, i) => `a0000000-0000-4000-8000-${String(i).padStart(12, "0")}`);
    await supabaseSource.createPatient(datos, ids);
    expect(rpc.mock.calls[0][1].p_acknowledged).toEqual(ids.slice(0, 20));
  });

  it("un error desconocido lanza con el código de Postgres y nunca con el mensaje ni los datos", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'duplicate key value (+528155550101) Lucía', code: "23505" } });
    const error = await supabaseSource.createPatient(datos, []).catch((e: Error) => e);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe("create_patient failed: 23505");
    expect((error as Error).message).not.toContain("Lucía");
  });

  it("una respuesta sin filas lanza error en lugar de dar por creada la ficha", async () => {
    rpc.mockResolvedValue({ data: [], error: null });
    await expect(supabaseSource.createPatient(datos, [])).rejects.toThrow();
    rpc.mockResolvedValue({ data: null, error: null });
    await expect(supabaseSource.createPatient(datos, [])).rejects.toThrow();
  });
});
