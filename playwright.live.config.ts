import { defineConfig, devices } from "@playwright/test";

// Candado: sin la base temporal que entrega el script, no se corre nada (ni siquiera la UI contra
// lo que escuche en el puerto 3200).
if (!process.env.MEDICOS_LIVE_DB) {
  throw new Error("Corre la prueba en vivo con `npm run test:e2e:live`, no con playwright directo.");
}

/**
 * Punta a punta de la reserva EN VIVO (T-033). No se corre a mano: la lanza
 * `npm run test:e2e:live` (scripts/live-stack.mjs), que levanta la base temporal, la API
 * local y la app, y la apaga al terminar.
 */
export default defineConfig({
  testDir: "./e2e/live",
  outputDir: "./test-results/live",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: "http://127.0.0.1:3200",
    locale: "es-MX",
    timezoneId: "America/Monterrey",
    trace: "retain-on-failure",
  },
  projects: [
    { name: "escritorio", use: { ...devices["Desktop Chrome"] } },
    // En 390 px solo el camino feliz; los errores del servidor no cambian con el ancho.
    { name: "movil-390", grep: /@movil/, use: { ...devices["Desktop Chrome"], viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } },
  ],
});
