import { describe, expect, it } from "vitest";
import { mockSource } from "@/lib/data/mock/source";
import { toE164Mx } from "@/lib/domain/phone";

// Alta manual en modo demo (T-032): avisa duplicados contra los pacientes ficticios y nunca guarda.

async function pacienteFicticio() {
  const [primero] = await mockSource.listPatients();
  const phone = toE164Mx(primero.phone);
  if (!phone) throw new Error("el paciente ficticio no tiene un celular válido");
  return { paciente: primero, datos: { firstName: "Otra", lastName: "Persona Ficticia", birthDate: primero.dateOfBirth, phone, email: "" } };
}

describe("createPatient en la demo", () => {
  it("M1 · con el celular y la fecha de un paciente ficticio avisa de duplicado, con su nombre y sin copiar datos de contacto", async () => {
    const { paciente, datos } = await pacienteFicticio();
    const r = await mockSource.createPatient(datos, []);
    expect(r.status).toBe("duplicate");
    if (r.status !== "duplicate") return;
    const candidato = r.candidates.find((c) => c.id === paciente.id);
    expect(candidato).toEqual({ id: paciente.id, firstName: paciente.firstName, lastName: paciente.lastName, createdAt: paciente.createdAt });
    expect(JSON.stringify(r.candidates)).not.toContain(paciente.email || "@");
  });

  it("M1 · con todos los ids avisados confirmados responde not_saved; con solo parte, vuelve a avisar", async () => {
    const { paciente, datos } = await pacienteFicticio();
    const aviso = await mockSource.createPatient(datos, []);
    if (aviso.status !== "duplicate") throw new Error("se esperaba un aviso");
    const ids = aviso.candidates.map((c) => c.id);
    expect(await mockSource.createPatient(datos, ids)).toEqual({ status: "not_saved" });
    expect((await mockSource.createPatient(datos, ["id-que-no-existe"])).status).toBe("duplicate");
    if (ids.length > 1) expect((await mockSource.createPatient(datos, [paciente.id])).status).toBe("duplicate");
  });

  it("M1 · con datos nuevos responde not_saved", async () => {
    const { datos } = await pacienteFicticio();
    expect(await mockSource.createPatient({ ...datos, birthDate: "1900-01-01" }, [])).toEqual({ status: "not_saved" });
  });

  it("M1 · no guarda nada: la lista de pacientes no cambia, ni siquiera tras confirmar", async () => {
    const antes = await mockSource.listPatients();
    const { datos } = await pacienteFicticio();
    await mockSource.createPatient(datos, []);
    await mockSource.createPatient({ ...datos, birthDate: "1900-01-01" }, []);
    await mockSource.createPatient({ ...datos, birthDate: "1900-01-01", phone: "+528100000099" }, ["x"]);
    const despues = await mockSource.listPatients();
    expect(despues).toEqual(antes);
    expect(despues).toHaveLength(antes.length);
  });
});
