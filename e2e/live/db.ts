import { Client } from "pg";

/**
 * Conexión de dueño a la base TEMPORAL, para preparar y revisar escenarios. La entrega
 * scripts/live-stack.mjs; solo se acepta un socket local.
 */
export async function withDb<T>(fn: (db: Client) => Promise<T>): Promise<T> {
  const raw = process.env.MEDICOS_LIVE_DB;
  if (!raw) throw new Error("Corre estas pruebas con `npm run test:e2e:live`.");
  const conn = JSON.parse(raw) as { host: string; port: number; user: string; database: string };
  if (!conn.host.startsWith("/")) throw new Error("La prueba en vivo solo usa la base temporal local.");
  const client = new Client(conn);
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

export async function rows<R extends Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<R[]> {
  return withDb(async (db) => (await db.query<R>(sql, params)).rows);
}
