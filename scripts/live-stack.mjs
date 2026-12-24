// Punta a punta de la reserva EN VIVO contra una pila local y desechable (T-033).
// Postgres temporal + PostgREST + proxy + next build/start + Playwright. Nunca toca producción:
// aborta si el equipo tiene archivos .env o variables de Supabase que apunten a otro host, y los
// secretos se generan en cada corrida y solo viven en la memoria y el entorno de los procesos hijos.
// Ojo: reescribe .next (la clave pública de la corrida queda incrustada en ese build).
//
// Uso: npm run test:e2e:live [-- <argumentos de playwright test>]
// Requiere Node >= 22.18 (quita los tipos de tests/db/pg-temp.ts), Postgres 16, curl, xz y
// el Chromium de Playwright.
import { spawn, spawnSync } from "node:child_process";
import { createHash, createHmac, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import http from "node:http";
import net from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { startTempPostgres } from "../tests/db/pg-temp.ts";

const ROOT = resolve(fileURLToPath(new URL(".", import.meta.url)), "..");
const HOST = "127.0.0.1";
const PROXY_PORT = 54321; // incrustado en el build: no se busca otro
const APP_PORT = 3200; // igual que playwright.live.config.ts
const SUPABASE_URL = `http://${HOST}:${PROXY_PORT}`;
const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

const POSTGREST = {
  version: "v12.2.3",
  file: "postgrest-v12.2.3-linux-static-x64.tar.xz",
  sha256: "9f71269e61ac3a940281e93ff415760f5957e430e475ba4c3889f3ede7d5527c",
};
const CACHE_DIR = join(ROOT, "node_modules/.cache/medicos-postgrest");

const cleanups = [];
let cleaned = false;
function cleanup() {
  if (cleaned) return;
  cleaned = true;
  for (const fn of cleanups.reverse()) {
    try {
      fn();
    } catch (e) {
      console.error("[live] al limpiar:", e.message);
    }
  }
}
for (const [signal, code] of [["SIGINT", 130], ["SIGTERM", 143], ["SIGHUP", 129]]) {
  process.on(signal, () => {
    cleanup();
    process.exit(code);
  });
}
process.on("exit", cleanup);

/** Candados contra producción. Devuelve el entorno base (sin nada de Supabase ni de Postgres). */
function safeEnvironment() {
  const envFiles = readdirSync(ROOT).filter((f) => /^\.env($|\.)/.test(f) && f !== ".env.example");
  if (envFiles.length > 0) {
    throw new Error(`Hay archivos de entorno que Next leería (${envFiles.join(", ")}). Muévelos antes de correr la prueba en vivo.`);
  }
  const env = {};
  for (const [name, value] of Object.entries(process.env)) {
    if (/SUPABASE/i.test(name)) {
      const url = URL.canParse(value ?? "") ? new URL(value) : null;
      if (url?.host && !LOCAL_HOSTS.has(url.hostname)) {
        throw new Error(`La variable ${name} apunta a otro host. Quítala del entorno antes de correr la prueba en vivo.`);
      }
      continue;
    }
    if (/^(PG(?!_BIN$)|PGRST_|DATABASE_URL$|NEXT_PUBLIC_|MEDICOS_LIVE_)/.test(name)) continue;
    env[name] = value;
  }
  return env;
}

function assertPortFree(port) {
  return new Promise((done, fail) => {
    const server = net.createServer();
    server.once("error", () => fail(new Error(`El puerto ${port} está ocupado. Ciérralo y vuelve a intentar.`)));
    server.listen(port, HOST, () => server.close(() => done()));
  });
}

function freePort() {
  return new Promise((done) => {
    const server = net.createServer();
    server.listen(0, HOST, () => {
      const { port } = server.address();
      server.close(() => done(port));
    });
  });
}

/** Descarga (una vez) el archivo, comprueba su sha256 en cada corrida y lo extrae en una carpeta nueva. */
function preparePostgrest() {
  if (process.platform !== "linux" || process.arch !== "x64") {
    throw new Error("La pila en vivo solo está preparada para Linux x64.");
  }
  mkdirSync(CACHE_DIR, { recursive: true });
  const archive = join(CACHE_DIR, POSTGREST.file);
  const digest = (path) => createHash("sha256").update(readFileSync(path)).digest("hex");
  if (!existsSync(archive) || digest(archive) !== POSTGREST.sha256) {
    const part = `${archive}.part`;
    const url = `https://github.com/PostgREST/postgrest/releases/download/${POSTGREST.version}/${POSTGREST.file}`;
    const download = spawnSync("curl", ["--fail", "--silent", "--show-error", "--location", "--proto", "=https", "--output", part, url], { stdio: "inherit" });
    if (download.status !== 0) throw new Error("No se pudo descargar PostgREST.");
    const found = digest(part);
    if (found !== POSTGREST.sha256) {
      rmSync(part, { force: true });
      throw new Error(`El sha256 de PostgREST no coincide (${found}). No se ejecuta.`);
    }
    renameSync(part, archive);
  }
  const dir = mkdtempSync(join(tmpdir(), "medicos-postgrest-"));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  const tar = spawnSync("tar", ["-xJf", archive, "-C", dir, "postgrest"], { stdio: "inherit" });
  if (tar.status !== 0) throw new Error("No se pudo extraer PostgREST (¿falta xz?).");
  return join(dir, "postgrest");
}

/** Proceso en su propio grupo, para poder apagar también a sus hijos. */
function start(command, args, options) {
  const child = spawn(command, args, { cwd: ROOT, detached: true, ...options });
  const kill = () => {
    if (child.exitCode === null && child.signalCode === null && child.pid) {
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch {
        // ya terminó
      }
    }
  };
  cleanups.push(kill);
  return child;
}

function run(command, args, options) {
  return new Promise((done, fail) => {
    const child = start(command, args, { stdio: "inherit", ...options });
    child.once("error", fail);
    child.once("exit", (code) => done(code ?? 1));
  });
}

async function waitFor(label, url, child) {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`${label} se cerró al arrancar.`);
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(2000) });
      if (response.ok) return response;
    } catch {
      // todavía no escucha
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`${label} no respondió a tiempo.`);
}

/** Token HS256 firmado con el secreto de esta corrida. */
function localToken(secret, claims) {
  const part = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const body = `${part({ alg: "HS256", typ: "JWT" })}.${part({ ...claims, iss: "medicos-live-test", iat: now, exp: now + 2 * 3600 })}`;
  return `${body}.${createHmac("sha256", secret).update(body).digest("base64url")}`;
}

/** Usuario ficticio con sesión para llamar la API de datos como `authenticated` (e2e/live/sample-data.spec.ts). */
const SAMPLE_USER = "e0000000-0000-4000-8000-0000000000e1";

/** Imita lo que la app pide a Supabase: la API de datos, y de Auth solo lo mínimo. */
function startProxy(restPort) {
  const counters = { auth: 0 };
  const json = (res, status, body) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  };
  const server = http.createServer((req, res) => {
    const path = req.url ?? "/";
    if (path.startsWith("/auth/v1/settings")) return json(res, 200, {});
    if (path.startsWith("/auth/v1/")) {
      counters.auth += 1;
      return json(res, 401, { message: "sin sesión en la pila local" });
    }
    if (!path.startsWith("/rest/v1/")) return json(res, 404, { message: "no encontrado" });
    const headers = { ...req.headers, host: `${HOST}:${restPort}` };
    delete headers.connection;
    const upstream = http.request(
      { host: HOST, port: restPort, method: req.method, path: path.slice("/rest/v1".length), headers },
      (answer) => {
        res.writeHead(answer.statusCode ?? 502, answer.headers);
        answer.pipe(res);
      },
    );
    upstream.on("error", () => json(res, 502, { message: "la API local no responde" }));
    req.pipe(upstream);
  });
  return new Promise((done, fail) => {
    server.once("error", fail);
    server.listen(PROXY_PORT, HOST, () => {
      cleanups.push(() => {
        server.closeAllConnections();
        server.close();
      });
      done(counters);
    });
  });
}

async function main() {
  const env = safeEnvironment();
  await assertPortFree(PROXY_PORT);
  await assertPortFree(APP_PORT);
  const postgrestBin = preparePostgrest();

  console.log("[live] Postgres temporal, migraciones y datos ficticios");
  const { conn } = await startTempPostgres({
    seeds: [join(ROOT, "tests/db/seed.sql"), join(ROOT, "e2e/live/seed.sql")],
    onStarted: (stop) => cleanups.push(stop),
  });

  const secret = randomBytes(48).toString("base64url");
  const key = localToken(secret, { role: "anon" });

  const restPort = await freePort();
  const rest = start(postgrestBin, [], {
    stdio: ["ignore", "ignore", "inherit"],
    env: {
      PATH: env.PATH,
      PGRST_DB_URI: `postgresql://authenticator@/${conn.database}?host=${encodeURIComponent(conn.host)}&port=${conn.port}`,
      PGRST_DB_SCHEMAS: "public",
      PGRST_DB_ANON_ROLE: "anon",
      // Valores de fábrica de la API de datos de Supabase.
      PGRST_DB_EXTRA_SEARCH_PATH: "public, extensions",
      PGRST_DB_MAX_ROWS: "1000",
      PGRST_JWT_SECRET: secret,
      PGRST_SERVER_HOST: HOST,
      PGRST_SERVER_PORT: String(restPort),
      PGRST_LOG_LEVEL: "error",
    },
  });
  await waitFor("PostgREST", `http://${HOST}:${restPort}/`, rest);
  const counters = await startProxy(restPort);

  const appEnv = {
    ...env,
    NEXT_TELEMETRY_DISABLED: "1",
    NEXT_PUBLIC_SUPABASE_URL: SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: key,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: key,
  };
  const next = join(ROOT, "node_modules/next/dist/bin/next");
  console.log("[live] next build (reescribe .next)");
  if ((await run(process.execPath, [next, "build"], { env: appEnv })) !== 0) throw new Error("next build falló.");

  const app = start(process.execPath, [next, "start", "-H", HOST, "-p", String(APP_PORT)], {
    env: appEnv,
    stdio: ["ignore", "ignore", "inherit"],
  });
  const health = await (await waitFor("next start", `http://${HOST}:${APP_PORT}/api/health`, app)).json();
  if (health.mode !== "live" || health.supabaseHost !== `${HOST}:${PROXY_PORT}`) {
    throw new Error(`La app no está en vivo contra la pila local (mode=${health.mode}, host=${health.supabaseHost}).`);
  }

  console.log("[live] Playwright");
  const playwright = join(ROOT, "node_modules/@playwright/test/cli.js");
  const code = await run(process.execPath, [playwright, "test", "-c", "playwright.live.config.ts", ...process.argv.slice(2)], {
    env: {
      ...env,
      MEDICOS_LIVE_DB: JSON.stringify(conn),
      MEDICOS_LIVE_API: JSON.stringify({
        url: SUPABASE_URL,
        anonKey: key,
        userId: SAMPLE_USER,
        userToken: localToken(secret, { role: "authenticated", sub: SAMPLE_USER }),
      }),
    },
  });
  console.log(`[live] peticiones a /auth/v1 rechazadas: ${counters.auth}`);
  return code;
}

main().then(
  (code) => {
    cleanup();
    process.exit(code);
  },
  (error) => {
    console.error(`[live] ${error.message}`);
    cleanup();
    process.exit(1);
  },
);
