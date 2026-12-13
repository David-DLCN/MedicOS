/**
 * Strict uuid shape (8-4-4-4-12 hex). Use it before sending any id or link token to Postgres:
 * a malformed value would fail the `uuid` cast in the database and end up in the error logs.
 * (`lib/data/ids.ts` has the same function; it can re-export this one.)
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: string): boolean {
  return UUID.test(value);
}
