import { SAMPLE_TYPE_NAMES, buildSampleData } from "../../src/features/onboarding/sample-rows";
import { expect, test } from "../fixtures";
import { rows } from "./db";

/**
 * Carga de ejemplos por HTTP (T-036): el juego completo viaja en UNA sola petición a la API de datos
 * (PostgREST local), como la hace la app, con el límite de tiempo del rol `authenticated`.
 * No abre el panel: la pila local no tiene inicio de sesión.
 */
const CLINIC = "e0000000-0000-4000-8000-000000000001";
const DOCTOR = "e0000000-0000-4000-8000-000000000002";

interface Api {
  url: string;
  anonKey: string;
  userId: string;
  userToken: string;
}

/** Solo la pila local (como scripts/live-stack.mjs): nunca se envía nada a otro host. */
const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

function api(): Api {
  const raw = process.env.MEDICOS_LIVE_API;
  if (!raw) throw new Error("Corre estas pruebas con `npm run test:e2e:live`.");
  const parsed = JSON.parse(raw) as Api;
  let host = "";
  try {
    host = new URL(parsed.url).hostname;
  } catch {
    host = "";
  }
  if (!LOCAL_HOSTS.has(host)) throw new Error("MEDICOS_LIVE_API debe apuntar a la pila local (127.0.0.1, localhost o [::1]).");
  return parsed;
}

/** Consultorio ficticio vacío y sin publicar, con los tipos de consulta del juego. */
async function createEmptyPractice(userId: string) {
  await rows("insert into auth.users (id, email) values ($1, 'ejemplos@example.com')", [userId]);
  await rows(
    "insert into public.clinics (id, name, city, address, time_zone) values ($1, 'Consultorio Ficticio', 'Tijuana', 'Calle Ficticia 1', 'America/Tijuana')",
    [CLINIC],
  );
  await rows(
    `insert into public.doctors (id, user_id, clinic_id, full_name, title, specialty, email, phone, slug, published, billing_rfc)
     select $1, $2, $3, 'Carga Ficticia', title, specialty, 'ejemplos@example.com', phone, 'carga-ficticia', false, billing_rfc
     from public.doctors limit 1`,
    [DOCTOR, userId, CLINIC],
  );
  for (const name of SAMPLE_TYPE_NAMES) {
    await rows("insert into public.consultation_types (doctor_id, name, duration_minutes, price_amount) values ($1, $2, 30, 90000)", [DOCTOR, name]);
  }
}

async function counts() {
  const [row] = await rows<Record<"patients" | "appointments" | "transactions" | "invoices", number>>(
    `select (select count(*)::int from public.patients where doctor_id = $1) as patients,
            (select count(*)::int from public.appointments where doctor_id = $1) as appointments,
            (select count(*)::int from public.transactions where doctor_id = $1) as transactions,
            (select count(*)::int from public.invoices where doctor_id = $1) as invoices`,
    [DOCTOR],
  );
  return row!;
}

test("el juego de ejemplos completo entra en una sola llamada HTTP y no se repite", async ({ request }) => {
  const { url, anonKey, userId, userToken } = api();
  await createEmptyPractice(userId);
  const sample = buildSampleData({ now: new Date(), timeZone: "America/Tijuana" });
  const body = JSON.stringify({ p_data: sample });
  const size = Buffer.byteLength(body);
  // Si el juego deja de ser grande, esta prueba ya no comprobaría el tamaño.
  expect(size).toBeGreaterThan(500_000);
  const expected = {
    patients: sample.patients.length,
    appointments: sample.appointments.length,
    transactions: sample.transactions.length,
    invoices: sample.invoices.length,
  };

  const load = () =>
    request.post(`${url}/rest/v1/rpc/load_sample_data`, {
      headers: { apikey: anonKey, authorization: `Bearer ${userToken}`, "content-type": "application/json" },
      data: body,
    });

  const started = Date.now();
  const first = await load();
  console.log(`[live] load_sample_data: ${size} bytes, HTTP ${first.status()} en ${Date.now() - started} ms`);
  expect(first.status(), await first.text()).toBe(200);
  expect(await first.json()).toEqual([expected]);
  expect(await counts()).toEqual(expected);

  const second = await load();
  expect(second.status()).toBe(400);
  expect(((await second.json()) as { message: string }).message).toBe("sample_not_empty");
  expect(await counts()).toEqual(expected);
});
