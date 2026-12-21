// T-027: la guía de despliegue, las rutas públicas y los tiempos máximos de función no se desalinean.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";
import { middleware } from "../../src/middleware";

// Modo en vivo y visitante sin sesión, para preguntarle al middleware qué es público.
vi.mock("@/lib/supabase/env", () => ({
  isSupabaseConfigured: true,
  SUPABASE_URL: "http://localhost:54321",
  SUPABASE_KEY: "llave-ficticia",
}));
vi.mock("@supabase/ssr", () => ({
  createServerClient: () => ({ auth: { getUser: async () => ({ data: { user: null } }) } }),
}));

const ROOT = resolve(__dirname, "../..");
const APP = join(ROOT, "src/app");
const MAX_SECONDS = 15;

const appFiles = (readdirSync(APP, { recursive: true }) as string[]).map((f) => join(APP, f));
const read = (file: string) => readFileSync(file, "utf8");
const short = (file: string) => relative(ROOT, file);

/** "/medicos/*\/agendar": sin grupos "(x)" y con cada segmento "[x]" como "*". */
function routeOf(file: string): string {
  const segments = relative(APP, file)
    .split(sep)
    .slice(0, -1)
    .filter((s) => !/^\(.*\)$/.test(s))
    .map((s) => (/^\[.*\]$/.test(s) ? "*" : s));
  return `/${segments.join("/")}`;
}

const existingRoutes = new Set(appFiles.filter((f) => /[/\\](page\.tsx|route\.ts)$/.test(f)).map(routeOf));

function guideRoutes(): string[] {
  const guide = read(join(ROOT, "docs/despliegue/vercel.md"));
  const block = /<!-- rutas-publicas:inicio -->\s*```text\n([\s\S]*?)```\s*<!-- rutas-publicas:fin -->/.exec(guide);
  return (block?.[1] ?? "").split("\n").map((l) => l.trim()).filter(Boolean);
}

async function sendsToLogin(path: string): Promise<boolean> {
  const response = await middleware(new NextRequest(`http://localhost:3000${path}`));
  const location = response.headers.get("location");
  return location !== null && new URL(location).pathname === "/login";
}

describe("Rutas públicas de la guía de Vercel", () => {
  const routes = guideRoutes();

  it("el bloque de rutas se puede leer y no está vacío", () => {
    expect(routes.length).toBeGreaterThan(0);
  });

  it.each(routes)("%s corresponde a una ruta que existe en src/app", (route) => {
    expect([...existingRoutes]).toContain(route);
  });

  it.each(routes)("%s se puede abrir sin sesión (no manda a /login)", async (route) => {
    expect(await sendsToLogin(route.replaceAll("*", "ficticio"))).toBe(false);
  });

  it("control: una ruta del panel sí manda a /login sin sesión", async () => {
    expect(await sendsToLogin("/patients")).toBe(true);
  });
});

describe("Tiempo máximo de las funciones", () => {
  /** Next solo lee un literal; cualquier otra forma cuenta como ausente. */
  const maxDurationOf = (file: string) => {
    const match = /^export const maxDuration = (\d+);/m.exec(read(file));
    return match ? Number(match[1]) : null;
  };
  const required = [join(APP, "layout.tsx"), ...appFiles.filter((f) => /[/\\]route\.ts$/.test(f))];

  it.each(required.map((f) => [short(f), f]))(`%s declara maxDuration de 1 a ${MAX_SECONDS} s`, (_name, file) => {
    const seconds = maxDurationOf(file);
    expect(seconds).not.toBeNull();
    expect(seconds).toBeGreaterThanOrEqual(1);
    expect(seconds).toBeLessThanOrEqual(MAX_SECONDS);
  });

  it(`ningún otro archivo de src/app pide más de ${MAX_SECONDS} s`, () => {
    const excess = appFiles
      .filter((f) => /\.tsx?$/.test(f) && /export const maxDuration\b/.test(read(f)))
      .filter((f) => {
        const seconds = maxDurationOf(f);
        return seconds === null || seconds > MAX_SECONDS;
      });
    expect(excess.map(short)).toEqual([]);
  });
});

describe("vercel.json", () => {
  const file = join(ROOT, "vercel.json");

  // Mientras no exista (T-027.5) se omite: no hay nada que pueda pisar la CSP del middleware.
  it.skipIf(!existsSync(file))("solo fija la región: sin headers, rewrites ni redirects", () => {
    const config = JSON.parse(read(file)) as { regions?: string[] };
    expect(Object.keys(config).filter((key) => key !== "$schema" && key !== "regions")).toEqual([]);
    expect(config.regions).toHaveLength(1);
  });
});
