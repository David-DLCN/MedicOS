# T-026 · Límites de frecuencia en los enlaces públicos · arquitecto

**Estado:** hecha (plan). T-026 queda `en curso`.
**Archivos cambiados:** `docs/equipo/decisiones/003-limites-de-frecuencia.md`, `docs/equipo/TABLERO.md`,
esta nota.
**Qué hice:** revisé `src/middleware.ts`, las tres rutas públicas con token, `repository.ts`,
`types.ts`, ambas fuentes de datos, `features/booking/actions.ts`, la migración de la bitácora
(`booking_view`, `self_invoice_context`, `cancel_booking`, `access_log_public_view`) y las pruebas de
`tests/db/access-log.db.test.ts`. Escribí el ADR 003 y dividí la tarea en T-026.1 a T-026.6.
**Cómo lo verifiqué:** lectura de código y búsquedas (`getBooking|getSelfInvoiceView`, `rpc(`,
`booking_token|invoice_token`, `use server`). No cambié código.

## Lo que encontré

- Las tres funciones públicas se pueden llamar sin Next (API de Supabase con la llave pública): el
  límite tiene que estar **dentro** de ellas. Por eso no sirve un límite en el middleware.
- El anti-duplicado de T-009 ya acota la bitácora a 144 líneas por token al día; el límite por token
  protege la base, no la bitácora. Lo que reduce la bitácora es la ventana: pasa a 60 minutos.
- `/cita/[token]` llama a `getBooking` una vez por petición (el `metadata` es fijo); el `.ics`, una;
  cancelar, dos (acción y página a la que redirige). El enlace al `.ics` es `<a>`, sin prefetch.
- `/facturar/[token]` no tiene server action todavía (el formulario es demo); T-016 la agregará.
- Una página de App Router no puede responder 429; un _route handler_ sí (el `.ics`).

## Contrato (para todos)

SQL (nombres, errores y permisos):

- Tabla `public.link_rate_limit (scope text, entity_id uuid, window_started_at timestamptz, hits integer)`,
  PK `(scope, entity_id)`, `check (scope in ('booking_link','invoice_link'))`, `check (hits > 0)`.
- `public.link_rate_limit_take(p_scope text, p_entity uuid) returns integer` → `0` o segundos de espera.
  Umbrales dentro: `booking_link` 30 / 10 min, `invoice_link` 30 / 10 min.
- `public.purge_link_rate_limit(p_limit integer default 500) returns integer` → filas borradas
  (> 1 día, `skip locked`).
- Error de las funciones públicas: mensaje `rate_limited`, `detail` = segundos (texto entero).
- `access_log_public_view`: ventana de duplicados **60 minutos**.

TypeScript (`src/lib/data/types.ts`, reexportado por `repository.ts`):

```ts
export type PublicLinkResult<T> =
  | { status: "ok"; value: T }
  | { status: "not_found" }
  | { status: "rate_limited"; retryAfterSeconds: number };

// DataSource
getBooking(token: string): Promise<PublicLinkResult<BookingView>>;
getSelfInvoiceView(token: string): Promise<PublicLinkResult<SelfInvoiceView>>;
```

## Flujo de datos

```
/cita/[token] ─┐                          ┌─ token no existe → null ───────────────→ not_found → 404
.ics ──────────┼─> getBooking ─> rpc booking_view ─┤
               │                          └─ existe → link_rate_limit_take('booking_link', cita)
cancelar ──────┴─> rpc cancel_booking ─────────────┘     ├─ 0 → bitácora (60 min) / cancela → ok
                                                          └─ >0 → raise rate_limited (todo se revierte)
/facturar/[token] ─> getSelfInvoiceView ─> self_invoice_context ─> igual con 'invoice_link' (cobro)

rate_limited → página: aviso "pausado" (200) · .ics: 429 + Retry-After · cancelar: mensaje en el formulario
```

## Subtareas, orden y paralelo

```
T-026.1 (backend, migración) ──> T-026.2 (backend, datos y acción) ──> T-026.3 (frontend) ──┐
        └──────────────────────> T-026.4 (qa) ──────────────────────────────────────────────┴─> T-026.5 (seguridad) → revisor → 1 commit → T-026.6 (arquitecto, docs)
```

- **Un solo commit** para T-026.1 a T-026.5: la migración cambia funciones que usa la app y la firma
  de `getBooking`/`getSelfInvoiceView` cambia con ella.
- No se toca `src/middleware.ts`, `next.config.ts` ni `book_appointment` (T-002).
- Si T-023 llega antes y recrea las mismas funciones, esta migración va después y parte de su versión.

### T-026.1 · backend-supabase · migración

Archivo: `supabase/migrations/20261208000000_link_rate_limit.sql` (fecha posterior a la última
migración que exista al empezar).

1. Tabla `public.link_rate_limit` con el contrato de arriba. RLS activada sin políticas.
   `revoke all ... from public, anon, authenticated`; `revoke insert, update, delete, truncate,
   references, trigger ... from service_role`.
2. `link_rate_limit_take`: `security definer`, `volatile`, `search_path = ''`. Un solo
   `insert ... on conflict (scope, entity_id) do update` que reinicia la ventana si venció
   (`window_started_at <= now() - ventana`) o suma 1; `returning`. Si `hits > límite`, devuelve
   `ceil(segundos hasta window_started_at + ventana)` (mínimo 1); si no, 0. Antes de salir, con
   `random() < 0.01`, `perform public.purge_link_rate_limit()`. Alcance desconocido → `invalid_scope`.
3. `purge_link_rate_limit`: `delete ... where ctid in (select ctid ... where window_started_at <
   now() - interval '1 day' limit p_limit for update skip locked)`; devuelve `row_count`.
4. `access_log_public_view`: `create or replace` con ventana de **60 minutos** (resto igual, incluido
   el candado). Comentario que remita al ADR 003 §5.
5. `booking_view`: tras `if not found then return null`, `v_wait := public.link_rate_limit_take(
   'booking_link', v_appointment)`; si `v_wait > 0`, `raise exception 'rate_limited' using detail =
   v_wait::text`. Luego registra y devuelve como hoy.
6. `self_invoice_context`: leer primero los ids (`v_transaction`, `v_doctor`, `v_patient`) con el
   mismo filtro (`invoice_token = p_token and status = 'paid'`); si no hay, `return`; tomar el
   límite con `'invoice_link'`; después `return query` y registrar. Mismo tipo de retorno.
7. `cancel_booking`: tras el `select ... for update` y `if not found then return 'not_found'`, tomar
   el límite con `'booking_link'` sobre `a.id` (orden de candados: cita y luego contador). Si
   excede, `rate_limited`. Lo demás igual.
8. Las tres con `create or replace`, misma firma, `search_path = ''`; conservan `execute` para `anon`
   y `authenticated`. Las dos nuevas: `revoke all ... from public, anon, authenticated, service_role`.
9. Comentario de cabecera: qué limita, que no guarda IP ni datos personales, que solo cuenta tokens que
   existen, y que T-002/T-016 agregan alcances ampliando el `check`.

**Terminado:** las migraciones aplican limpias en el arnés; `npm run test:db` en verde salvo el caso
de 10 minutos de `access-log.db.test.ts` (lo cambia qa); comprobación manual de 31 llamadas seguidas
a `booking_view`; nota `entregas/T-026-backend-supabase.md`.

### T-026.2 · backend-supabase · capa de datos y acción

Archivos:
- `src/lib/data/types.ts`: `PublicLinkResult<T>` y nuevas firmas de `getBooking`/`getSelfInvoiceView`.
- `src/lib/data/repository.ts`: reexportar `PublicLinkResult`.
- `src/lib/data/supabase/rate-limit.ts` (nuevo): `rateLimitSeconds(error: { message: string;
  details?: string | null } | null): number | null` → segundos acotados a 1–600 si
  `message.trim() === "rate_limited"`, si no `null`. Puro, sin `server-only`, para poder probarlo.
- `src/lib/data/supabase/source.ts`: token con formato inválido → `not_found`; error `rate_limited`
  → `{ status: "rate_limited", retryAfterSeconds }`; otro error → se lanza como hoy; sin fila →
  `not_found`; con fila → `ok`.
- `src/lib/data/mock/source.ts`: mismas firmas; nunca `rate_limited`.
- `src/features/booking/actions.ts` (`cancelBooking`): si `rateLimitSeconds(error)` no es null,
  `{ error: "Demasiados intentos con este enlace. Espera unos minutos e intenta de nuevo." }` sin
  escribir en el log del servidor; los demás errores, igual que hoy.

**Terminado:** `tsc`, `lint` y `build` en verde junto con T-026.3 (las rutas dejan de compilar hasta
que frontend las adapte: coordinar en la misma rama); nota en `entregas/T-026-backend-supabase.md`.

### T-026.3 · frontend · rutas y aviso

Archivos:
- `src/features/public-links/link-paused.tsx` (nuevo): aviso breve. Título "Este enlace está pausado",
  texto "Recibió demasiadas visitas en poco tiempo. Por seguridad lo pausamos unos minutos; intenta de
  nuevo más tarde.", icono lucide neutro (`Clock` o `PauseCircle`), **sin rojo** (no es un error del
  paciente) y **sin** datos del médico, del paciente ni de la cita. Prop opcional para la paleta.
- `src/app/(public)/cita/[token]/page.tsx`: `switch` sobre `result.status` (`not_found` →
  `notFound()`, `rate_limited` → `<LinkPaused />`, `ok` → lo de hoy).
- `src/app/facturar/[token]/page.tsx`: igual, dentro del mismo contenedor `data-palette="patient"`
  con el logo.
- `src/app/(public)/cita/[token]/calendario/route.ts`: `rate_limited` → `new NextResponse("Demasiadas
  solicitudes. Intenta de nuevo en unos minutos.", { status: 429, headers: { "Retry-After":
  String(retryAfterSeconds), "Cache-Control": "no-store", "Content-Type": "text/plain; charset=utf-8" } })`.

**Terminado:** guía de diseño (tokens, una fuente, sin pastillas ni sombras); escritorio y 390 px sin
scroll horizontal (para verlo, forzar `rate_limited` con un cambio local que **no** se sube, o con
Supabase local); `tsc`, `lint`, `build` en verde; nota `entregas/T-026-frontend.md`.

### T-026.4 · qa · pruebas

Archivos: `tests/db/link-rate-limit.db.test.ts` (nuevo), `tests/db/access-log.db.test.ts` (ventana de
60 minutos), `tests/db/rls.db.test.ts` (tabla y funciones nuevas en las listas de "sin acceso"),
`tests/data/rate-limit.test.ts` o junto a las de dominio (el helper puro).

Notas del arnés: `now()` es fijo dentro de una transacción; la llamada que falla aborta la
transacción, así que cada llamada va en su `savepoint`. Para simular el paso del tiempo, el dueño
cambia `window_started_at` en `link_rate_limit` (no tiene trigger de solo-agregar) o inserta lecturas
viejas en `access_log` como ya se hace.

| # | Caso | Esperado |
|---|---|---|
| 1 | `booking_view` (anon) 30 veces con token válido | 30 respuestas con datos; fila `hits = 30` |
| 2 | Llamada 31 | error `rate_limited`, `detail` entero entre 1 y 600; `hits` sigue en 30; sin línea nueva en `access_log` |
| 3 | Ventana vencida (dueño pone `window_started_at = now() - 11 min`) y nueva llamada | datos; `hits = 1` |
| 4 | 100 llamadas con tokens inventados | `null`, sin error, **0 filas** en `link_rate_limit` |
| 5 | Token A agotado, token B del mismo médico | B responde normal |
| 6 | `booking_link` agotado con `booking_view`; luego `cancel_booking` | `rate_limited`; la cita sigue `scheduled`; sin línea `update` en la bitácora |
| 7 | `cancel_booking` con token inventado | `not_found`, sin fila de contador |
| 8 | `self_invoice_context`: cobro pagado 30 + 1 veces / cobro pendiente | igual que 1–2 con `invoice_link` / ninguna fila de contador |
| 9 | Contadores separados por alcance | agotar `invoice_link` no afecta `booking_link` de otra entidad |
| 10 | Concurrencia: 40 sesiones en paralelo con el mismo token | exactamente 30 con datos y 10 `rate_limited`; `hits = 30` |
| 11 | `purge_link_rate_limit()` como dueño, con filas de hace 2 días y de hace 1 hora | borra solo las viejas; devuelve la cuenta |
| 12 | `anon` y `authenticated`: `select/insert/update/delete` en `link_rate_limit`; `execute` de `link_rate_limit_take` y `purge_link_rate_limit` | `permission denied` |
| 13 | Catálogo: las 3 funciones públicas conservan `execute` para `anon`, son `security definer` con `search_path = ''`; las 2 nuevas sin `execute` para `anon`/`authenticated`/`service_role` | como se indica |
| 14 | Bitácora: lectura de enlace hace 30 min (insert del dueño) + `booking_view` → sin línea nueva; hace 61 min → una línea | ventana de 60 min |
| 15 | `link_rate_limit_take('x', …)` como dueño | `invalid_scope` |
| 16 | Pruebas existentes (`public-booking`, `access-log`, `rls`, `time-zone`, `cross-references`) | en verde |

Unitarias: `rateLimitSeconds` (mensaje exacto, con espacios, `details` nulo / no numérico / 0 /
negativo / 99999 → acotado), y que la fuente demo nunca devuelve `rate_limited`.

Punta a punta: no aplica todavía (la demo no limita y T-010 corre en demo). Anotar en T-010 que el
aviso "pausado" se prueba solo contra Supabase local.

**Terminado:** `npm test` y `MEDICOS_REQUIRE_DB=1 npm run test:db` en verde; mutación de al menos: sin
`take` en `cancel_booking`, contador que cuenta tokens inexistentes, límite sin revertir (`return`
en vez de `raise`); nota `entregas/T-026-qa.md`.

### T-026.5 · seguridad · revisión

- Migración: permisos, `search_path`, que el contador no se pueda leer ni tocar desde la app, orden de
  candados, que no haya fuga de existencia nueva, que el aviso no muestre datos.
- Confirmar que la tabla no necesita cambio en el aviso de privacidad (sin IP ni datos personales).
- Confirmar la ventana de 60 minutos (modifica ADR 002 §3).
- Hallazgos sensibles solo en el resumen al líder técnico.

### T-026.6 · arquitecto · documentación (después del commit)

Enlazar el ADR 003 desde `docs/` y, cuando T-011 haya cerrado, una línea en la sección de seguridad del
`README.md`. Pasar el ADR 003 a "aceptada".

## Pendiente / riesgos

- **Inundación:** el límite en la base no evita que muchas peticiones ocupen conexiones de PostgREST.
  Solo lo evita el borde de la plataforma (pregunta 1).
- **Página con 200:** al estar pausada, la página responde 200 con aviso (limitación de App Router); el
  `.ics` sí da 429.
- **Fila caliente:** peticiones simultáneas al mismo enlace se ordenan por el candado de la fila; con
  30 por ventana el costo es despreciable, pero bajo ataque es donde esperan.
- **Umbrales:** 30 en 10 minutos es estimación; si T-013 (WhatsApp) genera vistas previas repetidas, se
  ajusta en la función (un solo lugar).
- **Coordinación:** T-002 (reserva) y T-016 (envío de autofactura) reutilizan la tabla con alcances
  nuevos; T-023 puede recrear las mismas funciones: la que llegue después parte de la versión anterior.

## Solicitudes a otros agentes

- `backend-supabase`: T-026.1 y T-026.2. En T-002, decidir si la reserva usa `link_rate_limit` con un
  alcance propio.
- `frontend`: T-026.3.
- `qa`: T-026.4; en T-010, anotar que el aviso "pausado" no existe en demo.
- `seguridad`: T-026.5.
- `revisor`: un solo cambio para T-026.1 a T-026.5; vigilar que toda función pública nueva con token
  llame a `link_rate_limit_take` antes de registrar o escribir.

## Preguntas para el dueño del producto

1. **Protección en el borde:** ¿confirmas que producción será Vercel y en qué plan? Algunos planes
   permiten reglas de límite por IP en su firewall sin código; otros no. No elegimos ninguno de pago.
   Si se quisiera un almacén compartido (Upstash, Vercel KV), requiere cuenta nueva: hoy **no** lo
   recomendamos.
2. **Bitácora más gruesa en los enlaces:** el registro de "el paciente vio su cita" pasa a una línea
   por hora como máximo (antes, cada 10 minutos). ¿De acuerdo?
3. **Límite por IP:** recomendamos **no** usarlo (dato personal; CGNAT y Wi-Fi de consultorio). ¿De
   acuerdo?
