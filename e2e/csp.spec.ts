import { expect, test } from "./fixtures";

const DOCTOR_PATH = "/medicos";

/** Rutas públicas para revisar el encabezado: el directorio y un perfil (agendar y cita se revisan en booking.spec.ts). */
async function publicPaths(request: import("@playwright/test").APIRequestContext) {
  const directory = await (await request.get(DOCTOR_PATH)).text();
  const profile = /href="(\/medicos\/[a-z0-9-]+)"/.exec(directory)?.[1];
  expect(profile, "el directorio debe enlazar a un médico ficticio").toBeTruthy();
  return [DOCTOR_PATH, profile!];
}

function cspOf(headers: Record<string, string>): string {
  const csp = headers["content-security-policy"];
  expect(csp, "falta el encabezado Content-Security-Policy").toBeTruthy();
  return csp!;
}

const nonceOf = (csp: string) => /'nonce-([^']+)'/.exec(csp)?.[1];

test.describe("Content-Security-Policy", () => {
  test("las páginas públicas llevan nonce y strict-dynamic, sin unsafe-eval", async ({ request }) => {
    for (const path of await publicPaths(request)) {
      const csp = cspOf((await request.get(path)).headers());
      expect(csp, path).toMatch(/script-src [^;]*'nonce-[^']+'/);
      expect(csp, path).toContain("'strict-dynamic'");
      expect(csp, path).not.toContain("'unsafe-eval'");
      expect(csp, path).not.toMatch(/script-src [^;]*'unsafe-inline'/);
      expect(csp, path).toContain("frame-ancestors 'none'");
    }
  });

  test("el nonce cambia en cada petición", async ({ request }) => {
    const [, profile] = await publicPaths(request);
    const first = nonceOf(cspOf((await request.get(profile!)).headers()));
    const second = nonceOf(cspOf((await request.get(profile!)).headers()));
    expect(first).toBeTruthy();
    expect(second).toBeTruthy();
    expect(first).not.toBe(second);
  });

  test("los scripts ejecutables de la página llevan el nonce del encabezado", async ({ page }) => {
    const response = await page.goto(DOCTOR_PATH);
    const nonce = nonceOf(cspOf(response!.headers()));
    expect(nonce).toBeTruthy();
    const nonces = await page.evaluate(() =>
      Array.from(document.scripts)
        .filter((s) => !s.type || s.type === "text/javascript" || s.type === "module")
        .map((s) => s.nonce),
    );
    expect(nonces.length).toBeGreaterThan(0);
    for (const value of nonces) expect(value).toBe(nonce);
  });

  test("canario: el detector registra una imagen bloqueada por la CSP", async ({ page, detector }) => {
    await page.goto(DOCTOR_PATH);
    await page.evaluate(
      () =>
        new Promise<void>((resolve) => {
          const img = document.createElement("img");
          img.onload = img.onerror = () => resolve();
          img.src = "https://example.invalid/canario.png";
          document.body.appendChild(img);
        }),
    );
    await expect.poll(() => detector.violations.length).toBeGreaterThan(0);
    const found = detector.drain();
    expect(found.some((v) => v.source === "securitypolicyviolation" && v.detail.includes("img-src"))).toBe(true);
  });
});
