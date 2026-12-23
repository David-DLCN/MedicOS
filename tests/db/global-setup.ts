// Levanta un Postgres 16 temporal (pg-temp.ts) con las migraciones y los datos ficticios,
// y lo apaga y borra al terminar. Si no hay Postgres instalado, avisa y las pruebas de base
// se omiten (con MEDICOS_REQUIRE_DB=1 falla en vez de omitir; lo usa la integración continua).
import { join, resolve } from "node:path";
import type { TestProject } from "vitest/node";
import { PostgresUnavailableError, startTempPostgres, type DbConnection } from "./pg-temp";

export type { DbConnection };

declare module "vitest" {
  export interface ProvidedContext {
    db: DbConnection | null;
  }
}

export default async function setup(project: TestProject) {
  try {
    const { conn, stop } = await startTempPostgres({ seeds: [join(resolve(__dirname), "seed.sql")] });
    project.provide("db", conn);
    return stop;
  } catch (e) {
    if (!(e instanceof PostgresUnavailableError) || process.env.MEDICOS_REQUIRE_DB === "1") throw e;
    console.warn(`\n[test:db] OMITIDAS las pruebas de base de datos. ${e.message}\n`);
    project.provide("db", null);
  }
}
