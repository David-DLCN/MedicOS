import type { Page } from "@playwright/test";
import { BOOKING_GENERIC_ERROR } from "../src/features/booking/booking-errors";
import { BOOKING_HONEYPOT_FIELD } from "../src/features/booking/form-fields";
import { parseBookingInput } from "../src/lib/domain/booking-input";
import { expect, test } from "./fixtures";

/** Datos ficticios. */
const VALID = {
  firstName: "Ana",
  lastName: "Prueba Ficticia",
  birthDate: "1990-05-15",
  phone: "8112345678",
  email: "ana.prueba@example.com",
};

/** Mensaje de error del dominio para un campo, en vez de copiar el texto. */
function domainError(field: "firstName" | "phone" | "email" | "consent", overrides: Record<string, string>): string {
  const raw = { slug: "medico-ficticio", typeId: "00000000-0000-4000-8000-000000000000", startsAt: "2030-01-01T10:00:00Z", ...overrides };
  const result = parseBookingInput(raw, "2030-01-01");
  if (result.ok || !("fields" in result)) throw new Error("se esperaba un error de campo");
  return result.fields[field] ?? "";
}

/** Directorio, perfil del primer médico, primer horario libre y página de datos. */
async function chooseFirstSlot(page: Page) {
  await page.goto("/medicos");
  await page.getByRole("article").first().getByRole("link").first().click();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await page.getByRole("button", { name: /^\d{1,2}:\d{2}/ }).first().click();
  await page.getByRole("link", { name: /^Continuar · / }).click();
  await expect(page.getByRole("heading", { name: "Confirma tu cita" })).toBeVisible();
  await expect(page).toHaveURL(/\/agendar\?/);
}

/** La página trae CSP con nonce y strict-dynamic, sin unsafe-eval (ver también csp.spec.ts). */
function expectStrictCsp(headers: Record<string, string>, where: string) {
  const csp = headers["content-security-policy"] ?? "";
  expect(csp, where).toMatch(/script-src [^;]*'nonce-[^']+'/);
  expect(csp, where).toContain("'strict-dynamic'");
  expect(csp, where).not.toContain("'unsafe-eval'");
}

async function fillForm(page: Page, data: Partial<typeof VALID> = {}, consent = true) {
  const d = { ...VALID, ...data };
  await page.getByLabel("Nombre(s)").fill(d.firstName);
  await page.getByLabel("Apellidos").fill(d.lastName);
  await page.getByLabel("Fecha de nacimiento").fill(d.birthDate);
  await page.getByLabel("Celular").fill(d.phone);
  await page.getByLabel("Correo").fill(d.email);
  if (consent) await page.getByRole("checkbox").check();
}

test.describe("Reserva pública (demo)", () => {
  test("el paciente reserva una cita y ve su enlace privado", async ({ page }) => {
    await chooseFirstSlot(page);
    expectStrictCsp((await page.request.get(page.url())).headers(), "agendar");
    await fillForm(page);
    await page.getByRole("button", { name: "Confirmar cita" }).click();

    await expect(page).toHaveURL(/\/cita\/demo-[^/?]+\?nueva=1$/);
    await expect(page.getByRole("heading", { level: 1 })).toContainText("¡Listo, Ana!");
    // Protección: si esto no es la demo, la prueba no debe reservar en vivo.
    await expect(page.getByText("Es una demostración")).toBeVisible();

    const privateUrl = page.url().replace(/\?nueva=1$/, "");
    const citaResponse = await page.goto(privateUrl);
    expectStrictCsp(citaResponse!.headers(), "cita");
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Tu cita, Ana");

    const calendar = await page.request.get(`${privateUrl}/calendario`);
    expect(calendar.status()).toBe(200);
    expect(calendar.headers()["content-type"]).toContain("text/calendar");
  });

  test("el flujo no produce scroll horizontal", async ({ page }) => {
    const noOverflow = () =>
      page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
    await page.goto("/medicos");
    expect(await noOverflow(), "directorio").toBe(true);
    await chooseFirstSlot(page);
    expect(await noOverflow(), "datos del paciente").toBe(true);
    await fillForm(page);
    await page.getByRole("button", { name: "Confirmar cita" }).click();
    await expect(page).toHaveURL(/nueva=1/);
    expect(await noOverflow(), "cita confirmada").toBe(true);
  });

  test("con el campo trampa lleno responde con el error genérico y no avanza", async ({ page }) => {
    await chooseFirstSlot(page);
    await fillForm(page);
    const url = page.url();
    await page.locator(`input[name=${BOOKING_HONEYPOT_FIELD}]`).fill("https://spam.invalid", { force: true });
    await page.getByRole("button", { name: "Confirmar cita" }).click();
    await expect(page.locator("form").getByRole("alert")).toHaveText(BOOKING_GENERIC_ERROR);
    expect(page.url()).toBe(url);
  });

  const invalidCases: { caso: string; label: string; data: Partial<typeof VALID>; field: "firstName" | "phone" | "email" }[] = [
    { caso: "nombre con dígitos", label: "Nombre(s)", data: { firstName: "Ana2" }, field: "firstName" },
    { caso: "celular que empieza con 0", label: "Celular", data: { phone: "0123456789" }, field: "phone" },
    { caso: "celular con diez dígitos iguales", label: "Celular", data: { phone: "5555555555" }, field: "phone" },
    { caso: "correo sin punto en el dominio", label: "Correo", data: { email: "ana@ejemplo" }, field: "email" },
  ];

  for (const { caso, label, data, field } of invalidCases) {
    test(`rechaza ${caso}: marca el campo, enfoca el primero y conserva lo escrito`, async ({ page }) => {
      await chooseFirstSlot(page);
      await fillForm(page, data);
      const url = page.url();
      await page.getByRole("button", { name: "Confirmar cita" }).click();

      await expect(page.locator("form").getByRole("alert")).toHaveText("Revisa los datos marcados.");
      const input = page.getByLabel(label);
      await expect(input).toHaveAttribute("aria-invalid", "true");
      await expect(input).toBeFocused();
      await expect(page.getByText(domainError(field, data))).toBeVisible();
      // Lo escrito se conserva.
      await expect(page.getByLabel("Nombre(s)")).toHaveValue(data.firstName ?? VALID.firstName);
      await expect(page.getByLabel("Apellidos")).toHaveValue(VALID.lastName);
      await expect(page.getByLabel("Fecha de nacimiento")).toHaveValue(VALID.birthDate);
      await expect(page.getByLabel("Correo")).toHaveValue(data.email ?? VALID.email);
      expect(page.url()).toBe(url);
    });
  }

  test("sin marcar el aviso de privacidad pide la autorización", async ({ page }) => {
    await chooseFirstSlot(page);
    await fillForm(page, {}, false);
    await page.getByRole("button", { name: "Confirmar cita" }).click();
    await expect(page.getByText(domainError("consent", {}))).toBeVisible();
    await expect(page.getByRole("checkbox")).toHaveAttribute("aria-invalid", "true");
    await expect(page).toHaveURL(/\/agendar\?/);
  });
});
