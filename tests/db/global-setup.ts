// Levanta un Postgres 16 temporal, carga el stub de Supabase, aplica todas las
// migraciones en orden y siembra datos ficticios. Lo apaga y borra al terminar.
// Si no hay Postgres instalado, avisa y las pruebas de base se omiten
// (con MEDICOS_REQUIRE_DB=1 falla en vez de omitir; lo usa la integración continua).
import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, chownSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Client } from "pg";
import type { TestProject } from "vitest/node";

export type DbConnection = { host: string; port: number; user: string; database: string };

declare module "vitest" {
  export interface ProvidedContext {
    db: DbConnection | null;
  }
}

const ROOT = resolve(__dirname, "../..");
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

export default async function setup(project: TestProject) {
  const bin = findPostgresBin();
  if (!bin) {
    const msg = "No se encontró Postgres (initdb/pg_ctl). Instálalo o define PG_BIN con su carpeta bin.";
    if (process.env.MEDICOS_REQUIRE_DB === "1") throw new Error(msg);
    console.warn(`\n[test:db] OMITIDAS las pruebas de base de datos. ${msg}\n`);
    project.provide("db", null);
    return;
  }

  // Postgres no corre como root: si lo somos, usa el usuario "postgres" del sistema.
  const isRoot = process.getuid?.() === 0;
  let ids: { uid: number; gid: number } | undefined;
  if (isRoot) {
    const r = spawnSync("id", ["-u", "postgres"]);
    const g = spawnSync("id", ["-g", "postgres"]);
    if (r.status !== 0 || g.status !== 0) {
      const msg = "Se corre como root y no existe el usuario del sistema 'postgres'.";
      if (process.env.MEDICOS_REQUIRE_DB === "1") throw new Error(msg);
      console.warn(`\n[test:db] OMITIDAS las pruebas de base de datos. ${msg}\n`);
      project.provide("db", null);
      return;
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
  const stop = () => {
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

    const conn: DbConnection = { host: sock, port, user: "postgres", database: "postgres" };
    const client = new Client(conn);
    await client.connect();
    try {
      await client.query(readFileSync(join(__dirname, "supabase-stub.sql"), "utf8"));
      const files = readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql")).sort();
      for (const f of files) {
        try {
          await client.query(readFileSync(join(MIGRATIONS_DIR, f), "utf8"));
        } catch (e) {
          throw new Error(`La migración ${f} falló: ${(e as Error).message}`);
        }
      }
      await client.query(readFileSync(join(__dirname, "seed.sql"), "utf8"));
    } finally {
      await client.end();
    }

    project.provide("db", conn);
  } catch (e) {
    stop();
    throw e;
  }
  return stop;
}
