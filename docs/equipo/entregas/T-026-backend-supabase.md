# T-026.1 y T-026.2 · Límites de frecuencia en los enlaces públicos · backend-supabase

**Estado:** hecha (T-026.1 y T-026.2 en revisión). Sigue el ADR 003 y `T-026-arquitecto.md`.
**Archivos cambiados:**
- `supabase/migrations/20261208000000_link_rate_limit.sql` (nueva)
- `src/lib/data/types.ts`, `src/lib/data/repository.ts`
- `src/lib/data/supabase/rate-limit.ts` (nuevo), `src/lib/data/supabase/source.ts`
- `src/lib/data/mock/source.ts`
- `src/features/booking/actions.ts`
- `docs/equipo/TABLERO.md` (T-026.1 y T-026.2 en revisión)

**Qué hice:**
- Migración con el contrato del plan: tabla `link_rate_limit` (RLS sin políticas, sin permisos para la
  app), `link_rate_limit_take` (umbrales en un solo lugar: 30 en 10 min para `booking_link` e
  `invoice_link`), `purge_link_rate_limit` (perezosa, 1 %, `skip locked`), ventana de duplicados de los
  enlaces a 60 minutos y el límite dentro de `booking_view`, `self_invoice_context` y `cancel_booking`
  (`create or replace`, misma firma, retorno, `search_path = ''` y permisos; candados conservados).
- `self_invoice_context` busca primero el cobro pagado, toma el límite y luego devuelve la fila y
  registra la lectura (como pide el plan).
- `cancel_booking` toma el límite después de bloquear la cita y antes de mirar su estado.
- Capa de datos: `PublicLinkResult<T>` en `DataSource`; ambas fuentes devuelven `ok` / `not_found`; solo
  la de Supabase devuelve `rate_limited` (segundos acotados a 1–600 con `rateLimitSeconds`). Token con
  formato distinto de uuid → `not_found` sin consultar la base.
- `cancelBooking`: mensaje "Demasiados intentos con este enlace…" sin escribir en el log del servidor.

**Apartes mínimos del plan:**
- `link_rate_limit_take` también rechaza `p_entity` nulo (`invalid_entity`); solo lo llaman funciones
  internas.
- Índice en `window_started_at` para que la purga no recorra la tabla.

**Cómo lo verifiqué:**
- `MEDICOS_REQUIRE_DB=1 npm run test:db`: 296 de 297 en verde. Falla solo
  `access-log.db.test.ts` › "booking_view vuelve a registrar cuando la lectura anterior tiene más de
  10 minutos": es el cambio de ventana a 60 minutos; lo actualiza `qa` en T-026.4.
- Postgres 16 temporal (fuera del repo, borrado al terminar) con stub, migraciones y semilla:
  30 llamadas a `booking_view` pasan y la 31 da `rate_limited` con los segundos en `detail`, el
  contador queda en 30 y no hay lectura nueva; 100 tokens inventados y `cancel_booking` /
  `self_invoice_context` con tokens inventados o cobro pendiente no crean filas; ventana vencida
  reinicia a 1; 20 sesiones en paralelo con 15 tomadas → 15 pasan, 5 limitadas, contador 30; 40 en
  paralelo desde cero → 30 y 10, contador 30; `cancel_booking` con el límite agotado no cancela (la
  cita sigue agendada) y con margen sí; `self_invoice_context` 30 + 1 igual que la cita; alcances
  separados; `invalid_scope`; purga borra solo filas de más de 1 día; `anon`, `authenticated` y
  `service_role` sin acceso a la tabla (escritura) ni a las dos funciones nuevas; las tres públicas
  siguen `security definer`, `search_path = ''` y ejecutables por `anon`.
- `npm test`: 310 en verde. `npx eslint src/lib src/features/booking/actions.ts`: sin errores.
- `npx tsc --noEmit`: falla **solo** en las rutas que adapta `frontend` (esperado, ver abajo).
  `npm run build` queda pendiente hasta T-026.3.

**Pendiente / riesgos:**
- Hasta T-026.3, `tsc` y `build` fallan en las tres rutas. Van en el mismo commit.
- Riesgos del plan sin cambio (inundación, fila caliente, páginas con 200).

**Solicitudes a otros agentes:**
- `frontend` (T-026.3): adaptar a `PublicLinkResult` estos archivos:
  - `src/app/(public)/cita/[token]/page.tsx`
  - `src/app/(public)/cita/[token]/calendario/route.ts`
  - `src/app/facturar/[token]/page.tsx`

  `PublicLinkResult` se importa de `@/lib/data/repository`. `cancelBooking` ya devuelve el mensaje de
  límite en `error` (no hace falta cambiar el formulario).
- `qa` (T-026.4): cambiar el caso de 10 minutos de `access-log.db.test.ts` a 60; casos del plan; el
  helper puro está en `src/lib/data/supabase/rate-limit.ts`. `link_rate_limit_take` también lanza
  `invalid_entity` con id nulo.
- `seguridad` (T-026.5): revisar la migración (expone un comportamiento nuevo en funciones públicas).

- Hallazgo B1 de `seguridad`: uuid estricto compartido en `src/lib/data/ids.ts` (`isUuid`), usado por `source.ts` y `cancelBooking`; un token mal formado responde "No encontramos esta cita." sin llamar a la base ni escribir en el log.

**Preguntas para el dueño del producto:**
- Aplicar en Supabase, después de `20261207000000_access_log.sql`, y **en el mismo despliegue** que el
  código de T-026: `20261208000000_link_rate_limit.sql`.
- Las del plan del arquitecto (protección en el borde, bitácora de enlaces a una línea por hora, sin
  límite por IP) siguen abiertas.
