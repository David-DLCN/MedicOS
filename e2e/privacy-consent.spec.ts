import type { Page } from "@playwright/test";
import { generateSampleConsents } from "../src/lib/data/mock/consents";
import { generateDataset } from "../src/lib/data/mock/generate";
import { PRIVACY_CONSENT_RESTORE_POLICY, consentState } from "../src/lib/domain/privacy";
import { expect, test } from "./fixtures";

/**
 * Tarjeta Privacidad y revocación (T-031), modo demo: no guarda nada, así que las pruebas no dejan estado.
 * Los pacientes se toman del conjunto demo según su estado de consentimiento, no se copian a mano.
 */
const dataset = generateDataset();
const consentimientos = generateSampleConsents(dataset);
const estadoDe = (id: string) =>
  consentState(
    consentimientos.filter((c) => c.patientId === id),
    PRIVACY_CONSENT_RESTORE_POLICY,
  );
const revocado = dataset.patients.find((p) => estadoDe(p.id).status === "revoked");
const consiente = dataset.patients.find((p) => estadoDe(p.id).status === "granted");
if (!revocado || !consiente) throw new Error("el conjunto demo necesita un paciente revocado y uno con consentimiento");
const sinEventos = dataset.patients.find((p) => !consentimientos.some((c) => c.patientId === p.id));
// Consentimiento vigente de confianza baja: en línea sin verificar, sin revocación
// (el heredado lo cubre la unitaria de tests/domain/privacy.test.ts).
const confianzaBaja = dataset.patients.find((p) => {
  const eventos = consentimientos.filter((c) => c.patientId === p.id);
  const actual = consentState(eventos, PRIVACY_CONSENT_RESTORE_POLICY).deciding;
  return actual !== null && estadoDe(p.id).status === "granted" && actual.verification === "unverified" && actual.channel === "online_booking";
});
if (!sinEventos || !confianzaBaja) throw new Error("el conjunto demo necesita un paciente sin eventos y uno con consentimiento de confianza baja");
const ignorados = estadoDe(revocado.id).ignoredAfterRevocation.length;

async function sinScrollHorizontal(page: Page, donde: string) {
  const sinDesborde = await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
  expect(sinDesborde, `scroll horizontal en ${donde}`).toBe(true);
}

/** Frase de estado de la tarjeta (el historial repite el verbo en sus líneas, que son <li>). */
const resumen = (page: Page, verbo: string) => page.locator("p").filter({ hasText: new RegExp(`^${verbo} el aviso`) });

test.describe("Privacidad y revocación (demo)", () => {
  test("la ficha de un paciente revocado muestra Revocó y las reservas posteriores sin efecto, sin botón de revocar", async ({ page }) => {
    await page.goto(`/patients/${revocado!.id}`);
    await expect(page.getByRole("heading", { name: "Privacidad" })).toBeVisible();
    await expect(resumen(page, "Revocó")).toBeVisible();
    expect(ignorados).toBeGreaterThan(0);
    await expect(page.getByText("Sin efecto: posterior a la revocación")).toHaveCount(ignorados);
    await expect(page.getByRole("button", { name: "Registrar revocación" })).toHaveCount(0);
    await sinScrollHorizontal(page, "ficha revocada");
  });

  test("en la ficha con consentimiento, confirmar y enviar muestra el mensaje de demo y no cambia el estado", async ({ page }) => {
    await page.goto(`/patients/${consiente!.id}`);
    await expect(resumen(page, "Consintió")).toBeVisible();
    await page.getByRole("button", { name: "Registrar revocación" }).click();
    await sinScrollHorizontal(page, "confirmación de revocación");
    await page.getByLabel("Confirmo que el paciente lo pidió.").check();
    await page.getByRole("button", { name: "Registrar revocación" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Estás en la demo: no se guarda." })).toBeVisible();
    await expect(page.getByText("Revocación registrada.")).toHaveCount(0);
    await expect(resumen(page, "Consintió")).toBeVisible();
    await sinScrollHorizontal(page, "mensaje de demo");

    await page.reload();
    await expect(resumen(page, "Consintió")).toBeVisible();
    await expect(resumen(page, "Revocó")).toHaveCount(0);
  });

  test("sin marcar la casilla el navegador no envía la revocación", async ({ page }) => {
    await page.goto(`/patients/${consiente!.id}`);
    await page.getByRole("button", { name: "Registrar revocación" }).click();
    await page.getByRole("button", { name: "Registrar revocación" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Estás en la demo" })).toHaveCount(0);
    await expect(page.getByLabel("Confirmo que el paciente lo pidió.")).toBeVisible();
  });

  test("el aviso ?nueva=1 dice 'Sin consentimiento' con revocación vigente y no lo dice con consentimiento vigente", async ({ page }) => {
    await page.goto(`/patients/${revocado!.id}?nueva=1`);
    await expect(page.getByRole("status").filter({ hasText: "Ficha creada." })).toContainText("Sin consentimiento de privacidad registrado.");
    await sinScrollHorizontal(page, "aviso con revocación");

    await page.goto(`/patients/${consiente!.id}?nueva=1`);
    await expect(page.getByRole("status").filter({ hasText: "Ficha creada." })).toBeVisible();
    await expect(page.getByText("Sin consentimiento de privacidad registrado.")).toHaveCount(0);
  });

  const AVISO = "Sin consentimiento de privacidad registrado.";

  test("aviso ?nueva=1 sin eventos de consentimiento: dice 'Sin consentimiento' y la tarjeta Privacidad coincide", async ({ page }) => {
    await page.goto(`/patients/${sinEventos!.id}?nueva=1`);
    await expect(page.getByRole("status").filter({ hasText: "Ficha creada." })).toContainText(AVISO);
    await expect(page.getByText("Sin consentimiento.", { exact: true })).toBeVisible();
    await sinScrollHorizontal(page, "aviso sin eventos");
  });

  test("aviso ?nueva=1 con consentimiento de confianza baja: no dice 'Sin consentimiento' y la tarjeta dice Consintió", async ({ page }) => {
    await page.goto(`/patients/${confianzaBaja!.id}?nueva=1`);
    await expect(page.getByRole("status").filter({ hasText: "Ficha creada." })).toBeVisible();
    await expect(page.getByText(AVISO)).toHaveCount(0);
    await expect(resumen(page, "Consintió")).toBeVisible();
  });

  test("aviso ?nueva=1 con revocación vigente: la tarjeta dice Revocó, coherente con el aviso", async ({ page }) => {
    await page.goto(`/patients/${revocado!.id}?nueva=1`);
    await expect(page.getByRole("status").filter({ hasText: "Ficha creada." })).toContainText(AVISO);
    await expect(resumen(page, "Revocó")).toBeVisible();
  });

  test("sin ?nueva=1 no aparece el aviso 'Ficha creada.' en ningún estado", async ({ page }) => {
    for (const id of [sinEventos!.id, confianzaBaja!.id, revocado!.id, consiente!.id]) {
      await page.goto(`/patients/${id}`);
      await expect(page.getByRole("heading", { name: "Privacidad" })).toBeVisible();
      await expect(page.getByRole("status").filter({ hasText: "Ficha creada." })).toHaveCount(0);
      await expect(page.getByText(AVISO)).toHaveCount(0);
    }
  });

  test("con ?nueva=otro valor no aparece el aviso", async ({ page }) => {
    await page.goto(`/patients/${sinEventos!.id}?nueva=0`);
    await expect(page.getByRole("heading", { name: "Privacidad" })).toBeVisible();
    await expect(page.getByText("Ficha creada.")).toHaveCount(0);
  });
});
