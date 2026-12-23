import { defineConfig, devices } from "@playwright/test";

/**
 * Punta a punta de la reserva pública (T-010). Corre contra el servidor de producción
 * (`next build` + `next start`): la CSP real, sin 'unsafe-eval' ni websockets. Modo demo:
 * no guarda nada, así que las pruebas no dejan estado.
 */
const PORT = 3100;

export default defineConfig({
  testDir: "./e2e",
  // La reserva en vivo tiene su propia configuración (playwright.live.config.ts).
  testIgnore: "live/**",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: `http://localhost:${PORT}`,
    locale: "es-MX",
    timezoneId: "America/Monterrey",
    trace: "retain-on-failure",
  },
  projects: [
    { name: "escritorio", use: { ...devices["Desktop Chrome"] } },
    // Misma Chromium con pantalla de 390 px (no el perfil de iPhone, que pide WebKit).
    { name: "movil-390", use: { ...devices["Desktop Chrome"], viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } },
  ],
  webServer: {
    command: `npm run start -- -p ${PORT}`,
    url: `http://localhost:${PORT}/api/health`,
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
