import type { Page } from "@playwright/test";
import { generateDataset } from "../src/lib/data/mock/generate";
import { parseNewPatientInput, probableDuplicates } from "../src/lib/domain/patient-input";
import { phoneDigits } from "../src/lib/domain/phone";
import { expect, test } from "./fixtures";

/**
 * Alta manual de pacientes (T-032), modo demo: avisa de duplicados contra los pacientes ficticios y
 * no guarda nada, así que la prueba no deja estado. El paciente se toma del conjunto demo, no se copia a mano.
 */
const dataset = generateDataset();
const existente = dataset.patients.find(
  (p) => phoneDigits(p.phone).length === 10 && probableDuplicates(dataset.patients, { phone: p.phone, birthDate: p.dateOfBirth }).length === 1,
);
if (!existente) throw new Error("el conjunto demo no tiene un paciente con celular y fecha únicos");

const NUEVO = { firstName: "Otra", lastName: "Persona Ficticia", email: "otra.persona@example.com" };

async function irAlFormulario(page: Page) {
  await page.goto("/patients");
  await page.getByRole("link", { name: "Nuevo paciente" }).click();
  await expect(page).toHaveURL(/\/patients\/new$/);
  await expect(page.getByRole("heading", { level: 1, name: "Nuevo paciente" })).toBeVisible();
}

async function llenar(page: Page) {
  await page.getByLabel("Nombre", { exact: true }).fill(NUEVO.firstName);
  await page.getByLabel("Apellidos").fill(NUEVO.lastName);
  await page.getByLabel("Fecha de nacimiento", { exact: true }).fill(existente!.dateOfBirth);
  await page.getByLabel("Celular").fill(phoneDigits(existente!.phone));
  await page.getByLabel("Correo electrónico").fill(NUEVO.email);
}

async function sinScrollHorizontal(page: Page, donde: string) {
  const sinDesborde = await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
  expect(sinDesborde, `scroll horizontal en ${donde}`).toBe(true);
}

test.describe("Alta manual de pacientes (demo)", () => {
  test("E1 · errores por campo, aviso de duplicado con el paciente ficticio y mensaje de demo", async ({ page }) => {
    await irAlFormulario(page);
    await sinScrollHorizontal(page, "formulario");

    // Enviar vacío: errores por campo, sin cambiar de página.
    await page.getByRole("button", { name: "Crear ficha" }).click();
    const esperados = parseNewPatientInput({}, "2026-12-13");
    if (esperados.ok) throw new Error("un formulario vacío no debe ser válido");
    await expect(page.getByRole("alert").filter({ hasText: "Revisa los datos marcados." })).toBeVisible();
    for (const texto of Object.values(esperados.fields)) await expect(page.getByText(texto, { exact: true })).toBeVisible();
    await expect(page).toHaveURL(/\/patients\/new$/);

    // Datos de un paciente ficticio: aviso con su nombre, sin perder lo escrito.
    await llenar(page);
    await page.getByRole("button", { name: "Crear ficha" }).click();
    const aviso = page.getByRole("region", { name: "Posible ficha repetida" });
    await expect(aviso).toBeVisible();
    await expect(aviso.getByRole("link", { name: `${existente!.firstName} ${existente!.lastName}` })).toHaveAttribute("href", `/patients/${existente!.id}`);
    await expect(page.getByLabel("Nombre", { exact: true })).toHaveValue(NUEVO.firstName);
    await expect(page.getByLabel("Apellidos")).toHaveValue(NUEVO.lastName);
    await expect(page.getByLabel("Fecha de nacimiento", { exact: true })).toHaveValue(existente!.dateOfBirth);
    expect((await page.getByLabel("Celular", { exact: true }).inputValue()).replace(/\D/g, "")).toBe(phoneDigits(existente!.phone));
    await expect(page.getByLabel("Correo electrónico")).toHaveValue(NUEVO.email);
    await expect(page.getByRole("button", { name: "Revisar datos" })).toBeVisible();
    await sinScrollHorizontal(page, "aviso de duplicado");

    // Confirmar: la demo no guarda y lo dice.
    await page.getByRole("button", { name: "Crear de todos modos" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Es una demostración: la ficha no se guardó." })).toBeVisible();
    await expect(page).toHaveURL(/\/patients\/new$/);
    await expect(page.getByLabel("Nombre", { exact: true })).toHaveValue(NUEVO.firstName);
    await expect(page.getByLabel("Correo electrónico")).toHaveValue(NUEVO.email);
    await sinScrollHorizontal(page, "mensaje de demo");
  });

  test("E1 · 'Revisar datos' cierra el aviso y deja corregir; con datos nuevos no hay aviso", async ({ page }) => {
    await irAlFormulario(page);
    await llenar(page);
    await page.getByRole("button", { name: "Crear ficha" }).click();
    await expect(page.getByRole("region", { name: "Posible ficha repetida" })).toBeVisible();

    await page.getByRole("button", { name: "Revisar datos" }).click();
    await expect(page.getByRole("region", { name: "Posible ficha repetida" })).toHaveCount(0);
    await expect(page.getByLabel("Nombre", { exact: true })).toBeFocused();

    // Otra fecha de nacimiento: ya no hay coincidencia, la demo solo avisa que no guarda.
    await page.getByLabel("Fecha de nacimiento", { exact: true }).fill("1951-01-01");
    await page.getByRole("button", { name: "Crear ficha" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Es una demostración: la ficha no se guardó." })).toBeVisible();
    await expect(page.getByRole("region", { name: "Posible ficha repetida" })).toHaveCount(0);
  });

  test("el formulario avisa que la ficha se crea sin consentimiento de privacidad registrado", async ({ page }) => {
    await irAlFormulario(page);
    await expect(page.getByText("sin consentimiento de privacidad registrado")).toBeVisible();
  });

  test("E2 · sin scroll horizontal en el formulario, con errores, con aviso y con mensaje de demo", async ({ page }) => {
    await irAlFormulario(page);
    await sinScrollHorizontal(page, "formulario vacío");
    await page.getByRole("button", { name: "Crear ficha" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Revisa los datos marcados." })).toBeVisible();
    await sinScrollHorizontal(page, "errores");
    await llenar(page);
    await page.getByRole("button", { name: "Crear ficha" }).click();
    await expect(page.getByRole("region", { name: "Posible ficha repetida" })).toBeVisible();
    await sinScrollHorizontal(page, "aviso");
    await page.getByRole("button", { name: "Crear de todos modos" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Es una demostración" })).toBeVisible();
    await sinScrollHorizontal(page, "demo");
  });
});
