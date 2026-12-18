import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const live = vi.hoisted(() => ({ value: false }));
const rpc = vi.hoisted(() => vi.fn());
const createPatient = vi.fn();
const revalidatePath = vi.fn();
class Redireccion extends Error {
  constructor(readonly destino: string) {
    super(`REDIRECT ${destino}`);
  }
}
const redirect = vi.fn((destino: string) => {
  throw new Redireccion(destino);
});

vi.mock("next/cache", () => ({ revalidatePath: (p: string) => revalidatePath(p) }));
vi.mock("next/navigation", () => ({ redirect: (d: string) => redirect(d) }));
vi.mock("@/lib/config", () => ({
  get IS_LIVE() {
    return live.value;
  },
}));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient: async () => ({ rpc }) }));
vi.mock("@/lib/data/repository", () => ({
  createPatient: (...args: unknown[]) => createPatient(...args),
  getNow: () => new Date("2026-12-13T18:00:00Z"),
}));

import { createPatientAction, revokePrivacyConsent } from "@/features/patients/actions";
import { PRIVACY_NOTICE_VERSION } from "@/lib/domain/privacy";

const ID = "a0000000-0000-4000-8000-000000000004";
const valido = { firstName: "Lucía", lastName: "Ramírez Ficticia", birthDate: "1988-02-14", phone: "81 5555 0101", email: "lucia@ejemplo.test" };

function formulario(campos: Record<string, string> = valido, acknowledged: string[] = []) {
  const form = new FormData();
  for (const [k, v] of Object.entries(campos)) form.set(k, v);
  for (const id of acknowledged) form.append("acknowledged", id);
  return form;
}

beforeEach(() => {
  createPatient.mockReset();
  revalidatePath.mockClear();
  redirect.mockClear();
  rpc.mockReset();
  live.value = false;
  vi.restoreAllMocks();
});

describe("createPatientAction", () => {
  it("X1 · con datos inválidos devuelve los errores por campo y lo escrito, y no llama a la fuente", async () => {
    const r = await createPatientAction({}, formulario({ ...valido, firstName: "", phone: "123", email: "x" }));
    expect(r.error).toBe("Revisa los datos marcados.");
    expect(Object.keys(r.fields ?? {}).sort()).toEqual(["email", "firstName", "phone"]);
    expect(r.values).toEqual({ ...valido, firstName: "", phone: "123", email: "x" });
    expect(createPatient).not.toHaveBeenCalled();
    expect(redirect).not.toHaveBeenCalled();
  });

  it("X1 · un formulario vacío marca los campos obligatorios sin fallar", async () => {
    const r = await createPatientAction({}, new FormData());
    expect(Object.keys(r.fields ?? {}).sort()).toEqual(["birthDate", "firstName", "lastName", "phone"]);
    expect(r.values).toEqual({ firstName: "", lastName: "", birthDate: "", phone: "", email: "" });
    expect(createPatient).not.toHaveBeenCalled();
  });

  it("X1 · un archivo en lugar de texto se trata como campo vacío", async () => {
    const form = formulario();
    form.set("firstName", new File(["x"], "x.txt"));
    const r = await createPatientAction({}, form);
    expect(r.fields?.firstName).toBeTruthy();
    expect(r.values?.firstName).toBe("");
  });

  it("pasa a la fuente los datos normalizados (celular E.164, correo en minúsculas) y no pasa campos de más", async () => {
    createPatient.mockResolvedValue({ status: "not_saved" });
    await createPatientAction({}, formulario({ ...valido, phone: "(81) 5555-0101", email: " LUCIA@Ejemplo.test ", consent: "on", doctorId: "otro" }));
    expect(createPatient).toHaveBeenCalledTimes(1);
    expect(createPatient).toHaveBeenCalledWith(
      { firstName: "Lucía", lastName: "Ramírez Ficticia", birthDate: "1988-02-14", phone: "+528155550101", email: "lucia@ejemplo.test" },
      [],
    );
  });

  it("X2 · con un duplicado devuelve los candidatos y lo escrito, sin redirigir", async () => {
    const candidatos = [{ id: ID, firstName: "Paciente", lastName: "Uno Alfa", createdAt: "2026-01-01T00:00:00.000Z" }];
    createPatient.mockResolvedValue({ status: "duplicate", candidates: candidatos });
    const r = await createPatientAction({}, formulario());
    expect(r).toEqual({ duplicates: candidatos, values: valido });
    expect(redirect).not.toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("segundo envío: manda a la fuente los ids confirmados", async () => {
    createPatient.mockResolvedValue({ status: "created", patientId: ID });
    await expect(createPatientAction({}, formulario(valido, [ID]))).rejects.toBeInstanceOf(Redireccion);
    expect(createPatient.mock.calls[0][1]).toEqual([ID]);
  });

  it("X3 · con una ficha creada revalida /patients y redirige a la ficha con ?nueva=1", async () => {
    createPatient.mockResolvedValue({ status: "created", patientId: ID });
    await expect(createPatientAction({}, formulario())).rejects.toMatchObject({ destino: `/patients/${ID}?nueva=1` });
    expect(revalidatePath).toHaveBeenCalledWith("/patients");
    expect(redirect).toHaveBeenCalledWith(`/patients/${ID}?nueva=1`);
  });

  it("X4 · en la demo (not_saved) devuelve demo: true con lo escrito y no redirige", async () => {
    createPatient.mockResolvedValue({ status: "not_saved" });
    const r = await createPatientAction({}, formulario());
    expect(r).toEqual({ demo: true, values: valido });
    expect(redirect).not.toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("la base que rechaza un campo (invalid) lo marca y conserva lo escrito", async () => {
    createPatient.mockResolvedValue({ status: "invalid", fields: { birthDate: "Revisa la fecha de nacimiento." } });
    const r = await createPatientAction({}, formulario());
    expect(r).toEqual({ error: "Revisa los datos marcados.", fields: { birthDate: "Revisa la fecha de nacimiento." }, values: valido });
  });

  it("X5 · de los ids confirmados toma 20 como máximo y descarta los de más de 64 caracteres", async () => {
    createPatient.mockResolvedValue({ status: "not_saved" });
    const ids = Array.from({ length: 30 }, (_, i) => `id-${i}`);
    await createPatientAction({}, formulario(valido, ids));
    expect(createPatient.mock.calls[0][1]).toEqual(ids.slice(0, 20));

    createPatient.mockClear();
    const largo = "x".repeat(65);
    const justo = "y".repeat(64);
    await createPatientAction({}, formulario(valido, [largo, ID, justo]));
    expect(createPatient.mock.calls[0][1]).toEqual([ID, justo]);
  });

  it("X5 · un archivo en 'acknowledged' no se manda a la fuente", async () => {
    createPatient.mockResolvedValue({ status: "not_saved" });
    const form = formulario(valido, [ID]);
    form.append("acknowledged", new File(["x"], "x.txt"));
    await createPatientAction({}, form);
    expect(createPatient.mock.calls[0][1]).toEqual([ID]);
  });

  it("X6 · si la fuente lanza un error responde con un mensaje genérico y conserva lo escrito", async () => {
    createPatient.mockRejectedValue(new Error("not_allowed"));
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const r = await createPatientAction({}, formulario());
    expect(r).toEqual({ error: "No pudimos crear la ficha. Inténtalo de nuevo.", values: valido });
    expect(redirect).not.toHaveBeenCalled();
  });

  it("X6 · el log del error no lleva nombre, celular ni correo (aunque el error los traiga)", async () => {
    createPatient.mockRejectedValue(new Error("create_patient failed: 23505"));
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await createPatientAction({}, formulario());
    expect(log).toHaveBeenCalled();
    const escrito = JSON.stringify(log.mock.calls);
    for (const dato of ["Lucía", "Ramírez", "1988", "5555", "0101", "ejemplo.test"]) expect(escrito).not.toContain(dato);
    expect(escrito).toContain("23505");
  });

  it("X6 · un valor lanzado que no es Error tampoco filtra datos", async () => {
    createPatient.mockRejectedValue({ detail: "Key (phone)=(+528155550101) already exists" });
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const r = await createPatientAction({}, formulario());
    expect(r.error).toBe("No pudimos crear la ficha. Inténtalo de nuevo.");
    expect(JSON.stringify(log.mock.calls)).not.toContain("8155550101");
  });

  it("limita lo que devuelve de lo escrito a 254 caracteres por campo", async () => {
    const r = await createPatientAction({}, formulario({ ...valido, email: "a".repeat(300) }));
    expect(r.values?.email).toHaveLength(254);
  });

  it("un correo de más de 254 caracteres se rechaza en lugar de recortarse a otro correo válido", async () => {
    const largo = `ana@ejemplo.${"c".repeat(250)}`; // 262 caracteres; recortado a 254 seguiría siendo válido
    const r = await createPatientAction({}, formulario({ ...valido, email: largo }));
    expect(Object.keys(r.fields ?? {})).toEqual(["email"]);
    expect(r.values?.email).toHaveLength(254);
    expect(createPatient).not.toHaveBeenCalled();
  });
});

describe("revokePrivacyConsent (A23)", () => {
  const ID_UUID = "A0000000-0000-4000-8000-000000000004";
  const EVENTO = "a0000000-0000-4000-8000-0000000000e1";
  const revocacion = (campos: Record<string, string> = { patientId: ID, confirmed: "on" }) => {
    const form = new FormData();
    for (const [k, v] of Object.entries(campos)) form.set(k, v);
    return form;
  };

  it("en la demo avisa que no se guarda y no llama a la base", async () => {
    const r = await revokePrivacyConsent({}, revocacion());
    expect(r).toEqual({ error: "Estás en la demo: no se guarda. Entra con tu cuenta para registrarlo." });
    expect(rpc).not.toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("en la demo, con el id de un paciente ficticio (no es uuid, como pat_001), avisa que no se guarda en lugar de 'No encontramos a este paciente.'", async () => {
    const r = await revokePrivacyConsent({}, revocacion({ patientId: "pat_001", confirmed: "on" }));
    expect(r).toEqual({ error: "Estás en la demo: no se guarda. Entra con tu cuenta para registrarlo." });
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each([["falta", undefined], ["texto libre", "no-es-id"], ["con inyección", `${ID}'; drop table x; --`], ["vacío", ""]])(
    "con un id de paciente inválido (%s) responde 'No encontramos a este paciente.' sin llamar a la base",
    async (_n, valor) => {
      live.value = true;
      const campos: Record<string, string> = { confirmed: "on" };
      if (valor !== undefined) campos.patientId = valor;
      const r = await revokePrivacyConsent({}, revocacion(campos));
      expect(r).toEqual({ error: "No encontramos a este paciente." });
      expect(rpc).not.toHaveBeenCalled();
    },
  );

  it.each([["sin la casilla", {}], ["casilla con otro valor", { confirmed: "true" }]])("%s pide confirmar y no llama a la base", async (_n, extra) => {
    live.value = true;
    const r = await revokePrivacyConsent({}, revocacion({ patientId: ID, ...extra }));
    expect(r).toEqual({ error: "Marca la casilla para confirmar." });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("con todo correcto manda solo el paciente y la versión vigente (nunca la del formulario), revalida la ficha y responde ok", async () => {
    live.value = true;
    rpc.mockResolvedValue({ data: EVENTO, error: null });
    const r = await revokePrivacyConsent({}, revocacion({ patientId: ID_UUID, confirmed: "on", noticeVersion: "legacy", doctorId: "otro" }));
    expect(r).toEqual({ ok: true });
    expect(rpc).toHaveBeenCalledWith("privacy_consent_revoke", { p_patient: ID_UUID.toLowerCase(), p_notice_version: PRIVACY_NOTICE_VERSION });
    expect(revalidatePath).toHaveBeenCalledWith(`/patients/${ID}`);
  });

  it.each([
    ["patient_not_found", "No encontramos a este paciente."],
    ["notice_version_invalid", "El aviso de privacidad se actualizó. Recarga la página."],
    ["not_allowed", "No pudimos registrarlo. Inténtalo de nuevo."],
    ["invalid_consent_policy", "No pudimos registrarlo. Inténtalo de nuevo."],
    ["algo inesperado con datos", "No pudimos registrarlo. Inténtalo de nuevo."],
    ["toString", "No pudimos registrarlo. Inténtalo de nuevo."],
  ])("el error de la base '%s' da el mensaje del contrato y no revalida", async (mensaje, esperado) => {
    live.value = true;
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    rpc.mockResolvedValue({ data: null, error: { message: mensaje, code: "P0001" } });
    expect(await revokePrivacyConsent({}, revocacion())).toEqual({ error: esperado });
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("si la base no devuelve un id válido responde el mensaje genérico", async () => {
    live.value = true;
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    rpc.mockResolvedValue({ data: "no-es-uuid", error: null });
    expect(await revokePrivacyConsent({}, revocacion())).toEqual({ error: "No pudimos registrarlo. Inténtalo de nuevo." });
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("el log del error lleva solo el código y nunca el id del paciente ni un mensaje con datos", async () => {
    live.value = true;
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    rpc.mockResolvedValue({ data: null, error: { message: `Key (patient_id)=(${ID}) is not present`, code: "23503" } });
    await revokePrivacyConsent({}, revocacion());
    expect(log).toHaveBeenCalled();
    const escrito = JSON.stringify(log.mock.calls);
    expect(escrito).not.toContain(ID);
    expect(escrito).not.toContain("patient_id");
    expect(escrito).toContain("23503");

    log.mockClear();
    rpc.mockResolvedValue({ data: null, error: { message: "not_allowed", code: "P0001" } });
    await revokePrivacyConsent({}, revocacion());
    expect(JSON.stringify(log.mock.calls)).toContain("not_allowed");
  });
});
