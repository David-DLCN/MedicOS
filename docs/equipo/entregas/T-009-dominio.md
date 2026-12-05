# T-009.2 · Bitácora de acceso, tipos y consulta pura · dominio

**Estado:** en revisión. Sin commit.
**Archivo nuevo:** `src/lib/domain/activity.ts` (no toqué `types.ts` ni nada fuera de dominio).
**Cambios de firma existentes:** ninguno.

## Firmas finales

Tipos exactamente como el contrato de `T-009-arquitecto.md`: `ActivityAction`, `ActivityEntity`,
`ActivityOrigin`, `ViewableEntity`, `ActivityKind`, `ActivityEntry`, `ActivityQuery`, `ActivityPage`.
Constantes: `ACCESS_LOG_RETENTION_YEARS = 5`, `ACTIVITY_PAGE_SIZE = 50`.

```ts
export function queryActivity(entries: readonly ActivityEntry[], query: ActivityQuery): ActivityPage;
export function compareActivityIds(a: string, b: string): number; // BigInt, no lexicográfico
// Extra (no estaba en el contrato), para frontend:
export interface ActivityDayGroup { day: ISODate; entries: ActivityEntry[] }
export function groupActivityByDay(entries: readonly ActivityEntry[], timeZone: TimeZone): ActivityDayGroup[];
```

## Comportamiento

- `queryActivity`: orden `id` descendente; `views` = `action "view"`; `changes` = las otras tres;
  `patientId` por igualdad; `before` = `id < before`; devuelve `limit` líneas; `nextCursor` = id de la
  última línea si quedan más, si no `null`. No modifica la entrada.
- Casos defensivos (el SQL no los distingue; la UI y `source.ts` ya validan antes): `before` no numérico
  o `limit < 1` → página vacía con `nextCursor: null`; entradas con id no numérico se omiten.
- `groupActivityByDay`: agrupa tramos consecutivos por fecha del consultorio (`toISODate` de `dates.ts`),
  respeta el orden recibido. El encabezado se formatea en la UI con `formatCalendarDate(day)`.
- Las etiquetas en español **no** están en dominio: el plan las asigna a `src/features/activity/labels.ts`
  (frontend).

## Para cada agente

- **backend-supabase (T-009.3):** `mock/source.ts` → `queryActivity(generadas, query)` con `patientName`
  ya puesto en las entradas. En Supabase pide `limit + 1` filas y arma `nextCursor` con el mismo criterio
  (id de la última de las `limit` si hubo una más). Ids como texto (`bigint` llega como string/number:
  conviértelo con `String`).
- **frontend (T-009.4):** `groupActivityByDay(page.entries, clinic.timeZone)` para los encabezados por
  día; usar `ACCESS_LOG_RETENTION_YEARS` en la nota fija si se quiere evitar el literal "5".
- **qa (T-009.5):** pruebas en `tests/domain/activity.test.ts`. Casos que ya comprobé con un script
  temporal (fuera del repo): ids `"10"` > `"9"`, 120 líneas con páginas de 50 (cursor `"71"`, última
  página con 20 y `null`), `before` igual al id mínimo → página vacía, lista vacía, filtros
  `views`/`changes`/paciente inexistente, `limit` igual al total → `nextCursor: null`; y Tijuana en el
  cambio a horario de verano (2026-03-08): `07:59Z del 8` cae el día 7, `08:30Z` el día 8, `06:59Z del 9`
  sigue en el día 8 y `07:00Z del 9` abre el día 9.

## Verificación

`npx tsc --noEmit` sin errores; `npx eslint src/lib/domain` sin avisos; `npm test` 280 en verde.
