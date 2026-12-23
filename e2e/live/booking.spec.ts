import type { Page } from "@playwright/test";
import { BOOKING_ERRORS } from "../../src/features/booking/booking-errors";
import { BOOKING_STAMP_FIELD } from "../../src/features/booking/form-fields";
import { BOOKING_LIMITS } from "../../src/lib/domain/booking-input";
import { PRIVACY_NOTICE_VERSION } from "../../src/lib/domain/privacy";
import { B } from "../../tests/db/ids";
import { expect, test } from "../fixtures";
import { rows } from "./db";

/** La base exige que pasen 3 s entre abrir el formulario y enviarlo. */
const FILL_TIME_MS = BOOKING_LIMITS.minFillSeconds * 1000 + 500;

/** Cada prueba usa su propio celular ficticio (los topes son por contacto). */
function patient(n: number) {
  return {
    firstName: "Vera",
    lastName: "Prueba Ficticia",
    birthDate: "1990-05-15",
    phone: `664700000${n}`,
    email: `en.vivo.${n}@example.com`,
  };
}

const stampInput = (page: Page) => page.locator(`input[name=${BOOKING_STAMP_FIELD}]`);
const submit = (page: Page) => page.getByRole("button", { name: "Confirmar cita" });
const formAlert = (page: Page) => page.locator("form").getByRole("alert");
const retryButton = (page: Page) => page.getByRole("button", { name: "Actualizar y reintentar" });

/** Desde el perfil del médico: un horario de la semana siguiente (lejos del aviso mínimo) y los datos. */
async function openForm(page: Page) {
  await page.getByRole("button", { name: "Semana siguiente" }).click();
  await page.getByRole("button", { name: /: \d+ horarios$/ }).first().click();
  await page.getByRole("button", { name: /^\d{1,2}:\d{2}/ }).first().click();
  await page.getByRole("link", { name: /^Continuar · / }).click();
  await expect(page.getByRole("heading", { name: "Confirma tu cita" })).toBeVisible();
}

async function fillForm(page: Page, data: ReturnType<typeof patient>) {
  await page.getByLabel("Nombre(s)").fill(data.firstName);
  await page.getByLabel("Apellidos").fill(data.lastName);
  await page.getByLabel("Fecha de nacimiento").fill(data.birthDate);
  await page.getByLabel("Celular").fill(data.phone);
  await page.getByLabel("Correo").fill(data.email);
  await page.getByRole("checkbox").check();
}

async function startBooking(page: Page, data: ReturnType<typeof patient>) {
  await page.goto(`/medicos/${B.slug}`);
  await openForm(page);
  await fillForm(page, data);
}

/** Llega a la cita real y devuelve su token. */
async function expectBooked(page: Page): Promise<string> {
  await expect(page).toHaveURL(/\/cita\/[0-9a-f-]{36}\?nueva=1$/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("¡Listo, Vera!");
  await expect(page.getByText("Es una demostración")).toHaveCount(0);
  return new URL(page.url()).pathname.split("/").pop()!;
}

/** Vuelve a pedir la página (marca nueva) con el botón del propio aviso. */
async function refreshAndRetry(page: Page) {
  const oldStamp = await stampInput(page).inputValue();
  await retryButton(page).click();
  await expect(stampInput(page)).not.toHaveValue(oldStamp);
  await page.waitForTimeout(FILL_TIME_MS);
  await submit(page).click();
}

async function appointmentCount(phone: string): Promise<number> {
  const [row] = await rows<{ n: number }>(
    `select count(*)::int as n from public.appointments a join public.patients p on p.id = a.patient_id
     where p.phone = $1`,
    [`+52${phone}`],
  );
  return row!.n;
}

/** Marca firmada por el dueño de la base para el médico de prueba, emitida hace `secondsAgo`. */
async function signStamp(secondsAgo: number): Promise<string> {
  const [row] = await rows<{ stamp: string }>(
    "select public.booking_form_stamp_for($1::uuid, now() - make_interval(secs => $2)) as stamp",
    [B.doctor, secondsAgo],
  );
  return row!.stamp;
}

async function setStamp(page: Page, stamp: string) {
  await stampInput(page).evaluate((input, value) => {
    (input as HTMLInputElement).value = value;
  }, stamp);
}

async function setCounter(scope: string, entity: string, hits: number) {
  await rows(
    `insert into public.link_rate_limit (scope, entity_id, window_started_at, hits) values ($1, $2, now(), $3)
     on conflict (scope, entity_id) do update set window_started_at = now(), hits = excluded.hits`,
    [scope, entity, hits],
  );
}

const clearCounter = (scope: string, entity: string) =>
  rows("delete from public.link_rate_limit where scope = $1 and entity_id = $2", [scope, entity]);

test.describe("Reserva pública en vivo", () => {
  test("el paciente reserva, ve su enlace privado y descarga el calendario @movil", async ({ page }) => {
    const data = patient(1);
    await page.goto("/medicos");
    await page.getByRole("article").first().getByRole("link").first().click();
    await expect(page).toHaveURL(new RegExp(`/medicos/${B.slug}`));
    await openForm(page);
    await fillForm(page, data);
    await page.waitForTimeout(FILL_TIME_MS);
    await submit(page).click();
    const token = await expectBooked(page);

    await page.goto(`/cita/${token}`);
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Tu cita, Vera");
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth),
      "sin scroll horizontal",
    ).toBe(true);
    const calendar = await page.request.get(`/cita/${token}/calendario`);
    expect(calendar.status()).toBe(200);
    expect(calendar.headers()["content-type"]).toContain("text/calendar");
    expect(await calendar.text()).toContain("BEGIN:VEVENT");

    const [saved] = await rows<{ channel: string; status: string; notice_version: string; consent_channel: string }>(
      `select a.channel::text, a.status::text, c.notice_version, c.channel as consent_channel
       from public.appointments a join public.privacy_consents c on c.appointment_id = a.id
       where a.booking_token = $1`,
      [token],
    );
    expect(saved).toEqual({
      channel: "marketplace",
      status: "scheduled",
      notice_version: PRIVACY_NOTICE_VERSION,
      consent_channel: "online_booking",
    });
  });

  test("con el aviso de privacidad desactualizado avisa y permite actualizar y reintentar", async ({ page }) => {
    const data = patient(2);
    await startBooking(page, data);
    await page.waitForTimeout(FILL_TIME_MS);
    // Guarda el valor previo para restaurarlo tal cual, sea null o una fecha.
    const [before] = await rows<{ retired_at: string | null }>(
      "select retired_at::text as retired_at from public.privacy_notice_versions where version = $1",
      [PRIVACY_NOTICE_VERSION],
    );
    const retire = (value: string | null) =>
      rows("update public.privacy_notice_versions set retired_at = $2::timestamptz where version = $1", [PRIVACY_NOTICE_VERSION, value]);
    try {
      await retire(new Date().toISOString());
      await submit(page).click();
      await expect(formAlert(page)).toContainText(BOOKING_ERRORS.notice_version_invalid!);
      await expect(retryButton(page)).toBeVisible();
      expect(await appointmentCount(data.phone)).toBe(0);
    } finally {
      await retire(before?.retired_at ?? null);
    }
    await refreshAndRetry(page);
    await expectBooked(page);
    expect(await appointmentCount(data.phone)).toBe(1);
  });

  test("si la marca deja de valer con la página abierta, pide actualizar y luego reserva", async ({ page }) => {
    const data = patient(3);
    await startBooking(page, data);
    await page.waitForTimeout(FILL_TIME_MS);
    // Rota el secreto (ADR 004 §1), generado en la misma sentencia: las marcas abiertas dejan de valer.
    await rows(
      `update public.booking_guard_secret
       set secret = decode(replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''), 'hex')
       where id = 1`,
    );
    await submit(page).click();
    await expect(formAlert(page)).toContainText(BOOKING_ERRORS.form_expired!);
    expect(await appointmentCount(data.phone)).toBe(0);
    await refreshAndRetry(page);
    await expectBooked(page);
    expect(await appointmentCount(data.phone)).toBe(1);
  });

  test("con una marca más vieja que su vida máxima responde que la página expiró", async ({ page }) => {
    const data = patient(4);
    await startBooking(page, data);
    await setStamp(page, await signStamp((BOOKING_LIMITS.stampMaxHours + 1) * 3600));
    await submit(page).click();
    await expect(formAlert(page)).toContainText(BOOKING_ERRORS.form_expired!);
    await expect(retryButton(page)).toBeVisible();
    expect(await appointmentCount(data.phone)).toBe(0);
  });

  test("un envío demasiado rápido pide volver a confirmar y después reserva", async ({ page }) => {
    const data = patient(5);
    await startBooking(page, data);
    await setStamp(page, await signStamp(0));
    await submit(page).click();
    await expect(formAlert(page)).toHaveText(BOOKING_ERRORS.too_fast!);
    expect(await appointmentCount(data.phone)).toBe(0);
    await page.waitForTimeout(FILL_TIME_MS);
    await submit(page).click();
    await expectBooked(page);
    expect(await appointmentCount(data.phone)).toBe(1);
  });

  test("tras un error del servidor el aviso de privacidad sigue marcado", async ({ page }) => {
    const data = patient(9);
    await startBooking(page, data);
    await setStamp(page, await signStamp(0));
    await submit(page).click();
    await expect(formAlert(page)).toHaveText(BOOKING_ERRORS.too_fast!);
    await expect(page.getByRole("checkbox")).toBeChecked();
    await expect(page.getByLabel("Nombre(s)")).toHaveValue(data.firstName);
    await expect(page.getByLabel("Apellidos")).toHaveValue(data.lastName);
    await expect(page.getByLabel("Fecha de nacimiento")).toHaveValue(data.birthDate);
    await expect(page.getByLabel("Celular")).toHaveValue(/\d/);
    await expect(page.getByLabel("Correo")).toHaveValue(data.email);
  });

  test("con el cupo por hora del médico agotado no reserva ni dice cuánto esperar", async ({ page }) => {
    const data = patient(6);
    await startBooking(page, data);
    await page.waitForTimeout(FILL_TIME_MS);
    await setCounter("booking_doctor", B.doctor, BOOKING_LIMITS.doctorPerHour);
    try {
      await submit(page).click();
      await expect(formAlert(page)).toHaveText(BOOKING_ERRORS.rate_limited!);
      await expect(formAlert(page)).not.toContainText(/\d/);
      expect(await appointmentCount(data.phone)).toBe(0);
      const [counter] = await rows<{ hits: number }>(
        "select hits from public.link_rate_limit where scope = 'booking_doctor' and entity_id = $1",
        [B.doctor],
      );
      // El intento rechazado no suma.
      expect(counter!.hits).toBe(BOOKING_LIMITS.doctorPerHour);
    } finally {
      await clearCounter("booking_doctor", B.doctor);
    }
  });

  test("con demasiadas visitas el enlace de la cita se pausa sin mostrar datos", async ({ page }) => {
    const data = patient(7);
    await startBooking(page, data);
    await page.waitForTimeout(FILL_TIME_MS);
    await submit(page).click();
    const token = await expectBooked(page);
    const [appointment] = await rows<{ id: string }>("select id from public.appointments where booking_token = $1", [token]);
    // Muy por encima de cualquier umbral: el umbral vive solo en la base.
    await setCounter("booking_link", appointment!.id, 1_000_000);
    try {
      await page.goto(`/cita/${token}`);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText("Este enlace está pausado");
      await expect(page.getByText(data.firstName)).toHaveCount(0);
      const calendar = await page.request.get(`/cita/${token}/calendario`);
      expect(calendar.status()).toBe(429);
      expect(Number(calendar.headers()["retry-after"])).toBeGreaterThan(0);
      expect(await calendar.text()).not.toContain("BEGIN:VEVENT");
    } finally {
      await clearCounter("booking_link", appointment!.id);
    }
  });

  test("con el tope de citas pendientes por celular responde con el texto genérico", async ({ page }) => {
    const data = patient(8);
    await rows(
      `with p as (
         insert into public.patients (doctor_id, first_name, last_name, date_of_birth, email, phone)
         values ($1, 'Tope', 'Prueba Ficticia', '1980-01-01', '', $2) returning id
       )
       insert into public.appointments (doctor_id, patient_id, consultation_type_id, starts_at, ends_at, status, channel)
       select $1, p.id, t.id, now() + make_interval(days => 20 + n), now() + make_interval(days => 20 + n, mins => 30),
              'scheduled', 'marketplace'
       from p, generate_series(1, $3::int) as n,
            lateral (select id from public.consultation_types where doctor_id = $1 limit 1) as t`,
      [B.doctor, `+52${data.phone}`, BOOKING_LIMITS.activePerContact],
    );
    await startBooking(page, data);
    await page.waitForTimeout(FILL_TIME_MS);
    await submit(page).click();
    await expect(formAlert(page)).toHaveText(BOOKING_ERRORS.too_many_bookings!);
    expect(await appointmentCount(data.phone)).toBe(BOOKING_LIMITS.activePerContact);
  });
});
