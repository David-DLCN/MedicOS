// Postgres 16 temporal: stub de Supabase, todas las migraciones en orden y datos ficticios.
// Lo usan las pruebas de base (global-setup.ts) y la punta a punta en vivo
// (scripts/live-stack.mjs, con Node quitando los tipos: solo sintaxis "borrable" y sin imports locales).
import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { chownSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "pg";

export type DbConnection = { host: string; port: number; user: string; database: string };

/** No hay un Postgres utilizable en este equipo (quien llama decide si omite o falla). */
export class PostgresUnavailableError extends Error {}

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "../..");
// MEDICOS_MIGRATIONS_DIR permite probar las pruebas contra una copia alterada (mutación).
const MIGRATIONS_DIR = process.env.MEDICOS_MIGRATIONS_DIR ?? join(ROOT, "supabase/migrations");

function findPostgresBin(): string | null {
  const candidates = [process.env.PG_BIN ?? ""].filter(Boolean);
  const base = "/usr/lib/postgresql";
  if (existsSync(base)) {
    for (const v of readdirSync(base).sort((a, b) => Number(b) - Number(a))) candidates.push(join(base, v, "bin"));
  }
  candidates.push("/usr/local/bin", "/opt/homebrew/bin", "/usr/bin");
  return candidates.find((dir) => existsSync(join(dir, "initdb")) && existsSync(join(dir, "pg_ctl"))) ?? null;
}

export interface TempPostgres {
  conn: DbConnection;
  stop: () => void;
}

/**
 * `seeds`: archivos SQL que se cargan, en orden, después de las migraciones.
 * `onStarted`: recibe `stop` apenas arranca el servidor, por si una señal llega durante la carga.
 */
export async function startTempPostgres(options: { seeds: string[]; onStarted?: (stop: () => void) => void }): Promise<TempPostgres> {
  const bin = findPostgresBin();
  if (!bin) {
    throw new PostgresUnavailableError("No se encontró Postgres (initdb/pg_ctl). Instálalo o define PG_BIN con su carpeta bin.");
  }

  // Postgres no corre como root: si lo somos, usa el usuario "postgres" del sistema.
  const isRoot = process.getuid?.() === 0;
  let ids: { uid: number; gid: number } | undefined;
  if (isRoot) {
    const r = spawnSync("id", ["-u", "postgres"]);
    const g = spawnSync("id", ["-g", "postgres"]);
    if (r.status !== 0 || g.status !== 0) {
      throw new PostgresUnavailableError("Se corre como root y no existe el usuario del sistema 'postgres'.");
    }
    ids = { uid: Number(r.stdout.toString()), gid: Number(g.stdout.toString()) };
  }

  const dir = mkdtempSync(join(tmpdir(), "medicos-pg-"));
  if (ids) chownSync(dir, ids.uid, ids.gid);
  const data = join(dir, "data");
  const sock = join(dir, "s");
  const port = 20000 + Math.floor(Math.random() * 20000);

  const run = (cmd: string, args: string[]): SpawnSyncReturns<Buffer> =>
    spawnSync(join(bin, cmd), args, { ...(ids ?? {}), cwd: dir, env: { ...process.env, LC_ALL: "C" } });
  const must = (label: string, r: SpawnSyncReturns<Buffer>) => {
    if (r.status !== 0) throw new Error(`${label} falló: ${r.stderr?.toString() || r.stdout?.toString()}`);
  };

  let started = false;
  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    if (started) run("pg_ctl", ["-D", data, "-m", "immediate", "-w", "stop"]);
    rmSync(dir, { recursive: true, force: true });
  };

  try {
    must("initdb", run("initdb", ["-D", data, "-U", "postgres", "--auth=trust", "-E", "UTF8", "--locale=C"]));
    spawnSync("mkdir", ["-p", sock], ids);
    must(
      "pg_ctl start",
      run("pg_ctl", [
        "-D", data, "-w", "-l", join(dir, "pg.log"),
        "-o", `-p ${port} -k ${sock} -c listen_addresses= -c fsync=off -c synchronous_commit=off -c full_page_writes=off`,
        "start",
      ]),
    );
    started = true;
    options.onStarted?.(stop);

    const conn: DbConnection = { host: sock, port, user: "postgres", database: "postgres" };
    const client = new Client(conn);
    await client.connect();
    try {
      await client.query(readFileSync(join(HERE, "supabase-stub.sql"), "utf8"));
      const files = readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql")).sort();
      for (const f of files) {
        try {
          await client.query(readFileSync(join(MIGRATIONS_DIR, f), "utf8"));
        } catch (e) {
          throw new Error(`La migración ${f} falló: ${(e as Error).message}`);
        }
      }
      for (const seed of options.seeds) await client.query(readFileSync(seed, "utf8"));
    } finally {
      await client.end();
    }

    return { conn, stop };
  } catch (e) {
    stop();
    throw e;
  }
}
