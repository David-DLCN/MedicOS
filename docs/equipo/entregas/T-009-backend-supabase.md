# T-009 · Bitácora de acceso a pacientes y expedientes · backend-supabase

## T-009.1 · Migración `access_log`

**Estado:** hecha (en revisión)
**Archivos cambiados:** `supabase/migrations/20261207000000_access_log.sql` (nueva). No se modificó
ninguna migración existente.

**Qué hice:** seguí el plan de `T-009-arquitecto.md` (puntos 1 a 15) y el ADR 002:

- Tabla `public.access_log` de solo agregar, con los `check` de `action`, `entity`, `origin` y
  `changed_fields` (solo en `update`). Tiene los 4 índices del plan (incluido BRIN en `occurred_at`).
  Sin llaves foráneas.
- RLS de lectura `doctor_id = current_doctor_id()`. `revoke all` a `public`, `anon` y
  `authenticated` en la tabla y en la secuencia de identidad, `grant select` a `authenticated` y
  `revoke truncate` a `service_role`.
- Protección con triggers: `update` y `truncate` fallan con `access_log_append_only`; `delete` de
  filas con menos de 5 años falla con `access_log_retention`. El plazo vive en
  `access_log_retention()`.
- `access_log_write()` (`security definer`, `search_path = ''`) en `after insert/update/delete` por
  fila sobre `patients`, `appointments`, `transactions` e `invoices`. En `update`, solo los nombres de
  columnas cambiadas, ordenados, y nada si no cambió ninguna.
- `record_view(entity, id)` con ventana de 1 minuto y el ayudante interno `access_log_public_view`,
  con ventana de 10 minutos y sin `execute` para la app.
- `booking_view` y `self_invoice_context` pasan a `plpgsql volatile` con la misma firma y el mismo
  retorno, y registran la lectura solo si encontraron la fila.
- `purge_access_log(limit)` solo para `service_role`. Se programa con `pg_cron` solo si la
  extensión ya existe.

**Una desviación mínima (origen):** en `book_appointment` y `cancel_booking` el origen va en la
cláusula `SET` de la función (`set medicos.access_origin = 'public_booking'` / `'booking_link'`) en
vez de un `perform set_config(..., true)` al empezar. El efecto dentro de la función es el mismo.
La diferencia: Postgres restaura el valor al salir. Con `set_config(..., true)` el valor se quedaba
el resto de la transacción, y cualquier cambio posterior en esa misma transacción (por ejemplo, en
pruebas que llaman varias funciones seguidas) habría quedado con un origen equivocado. El cuerpo de
ambas funciones es idéntico al vigente. `booking_view` y `self_invoice_context` no necesitan el
valor: pasan el origen directo al ayudante.

**Cómo lo verifiqué:**

- `MEDICOS_REQUIRE_DB=1 npm run test:db`: 5 archivos, **208/208** en verde, sin cambiar pruebas.
- Revisión manual en un Postgres 16 temporal fuera del repo (stub + 6 migraciones + seed; ya
  borrado):
  - Médico A: alta de paciente y cita, edición, `update` sin cambios y borrado en cascada. Salen
    `create`/`update {status}`/`delete` con origen `app` y `actor_user_id` de A. El `update` sin
    cambios no deja línea. La cascada deja una línea por fila.
  - Reserva pública como `anon`: `create` de paciente y cita con origen `public_booking`, sin actor y
    con el `doctor_id` de B. Con un paciente existente queda `update {privacy_consent_at}`.
    `cancel_booking` deja `update {cancelled_at,status}` con origen `booking_link`. Al terminar, el
    valor de origen ya no queda en la transacción.
  - `booking_view` y `self_invoice_context` como `anon`: dos lecturas seguidas dejan 1 línea `view`
    (`booking_link` / `invoice_link`). Con un token inexistente o un cobro pendiente no queda ninguna.
    La salida es idéntica a la de una base con las 5 migraciones anteriores (mismos tokens). Solo
    cambia `invoice_issued_at`, que viene del `now()` del seed. El tipo de retorno de
    `self_invoice_context` es el mismo.
  - `record_view` como A: dos veces la misma ficha → 1 línea. Una fila de B o un id inexistente → 0
    líneas y sin error. `invoice` → `invalid_entity`. C (sin consultorio) → 0. `anon` → sin permiso.
  - A solo ve filas de su consultorio. `anon` no puede leer la tabla.
  - Escrituras en la bitácora: `insert`/`update`/`delete`/`truncate` como `authenticated` o `anon` →
    sin permiso. Como dueño o `service_role`: `update` y `truncate` → `access_log_append_only`.
    `delete` reciente → `access_log_retention`.
  - Purga: una fila de hace 5 años y 1 día y otra de hace 4 años y 364 días → `purge_access_log()`
    borra 1 y la segunda llamada, 0. `authenticated` y `anon` no pueden ejecutarla.
  - Catálogo: las 4 funciones públicas siguen con `execute` para `anon` y `authenticated` y son
    `volatile`. Las internas no tienen `execute` para `anon` ni `authenticated`. Los permisos por
    columna de `doctors` y `clinics` (T-021) no cambian.
- `npm run lint`: limpio. `npm test`: 280/280.
- `npx tsc --noEmit`: 5 errores, todos en archivos de T-009.4 (frontend) que se escriben en paralelo
  y esperan `recordView`/`listActivity` de T-009.3. Esta migración es solo SQL y no toca TypeScript.

**Cambios por la revisión de seguridad (T-009.6), en el mismo archivo (aún sin aplicar):**

- Anti-duplicado seguro ante concurrencia en `record_view` y en el ayudante de lecturas públicas:
  un candado transaccional por entidad (con semilla distinta del candado por médico de
  `book_appointment`) ordena las llamadas simultáneas antes de revisar la ventana.
- `book_appointment`, `cancel_booking`, `booking_view` y `self_invoice_context` pasan a
  `search_path = ''`. Todo ya iba calificado con `public.`; lo de `pg_catalog` se sigue resolviendo.
- Verificación: `MEDICOS_REQUIRE_DB=1 npm run test:db` **297/297** (incluye las pruebas nuevas de
  `qa`), `npm test` 310/310, `npx tsc --noEmit` limpio. A mano, en un Postgres 16 temporal: 20
  sesiones en paralelo con lecturas que se solapan dejan **1** fila por origen; con la versión
  anterior del archivo, 20.

**Programar la purga si `pg_cron` se activa después** (SQL Editor de Supabase, con la sesión del
dueño):

```sql
select cron.schedule('purge-access-log', '15 3 * * *', 'select public.purge_access_log()');
```

**Pendiente / riesgos:**

- Hasta que se active `pg_cron` la purga no corre. No hay prisa: lo primero vence en diciembre de
  2031.
- ~~`service_role` conserva `insert`/`update`/`delete`~~ Resuelto en T-009.3 (ver abajo): la misma
  migración ya se los quita.
- ~~La ventana de duplicados no usa candado~~ Resuelto en T-009.6 (ver abajo).
- `booking_view` y `self_invoice_context` ya no son `stable`: solo funcionan por `rpc` (POST), que es
  lo que usa la app.

**Solicitudes a otros agentes:**

- `qa`: agregar `access_log` y las funciones nuevas (`record_view`, `purge_access_log`,
  `access_log_write`, `access_log_public_view`, `access_log_retention`, `access_log_reject_change`,
  `access_log_reject_recent_delete`) a las listas de `rls.db.test.ts`. Los casos de la tabla de
  T-009.5 se cumplen con nombres y errores tal cual. El seed deja 14 líneas con origen `system`
  (inserciones del dueño sin sesión): las pruebas deben filtrarlas o contarlas.
- `seguridad` (T-009.6): revisar la migración, en especial la cláusula `SET` del origen en las dos
  funciones públicas que escriben y los permisos de `service_role` mencionados arriba.

**Orden para el dueño del producto:** aplicar `20261207000000_access_log.sql` después de
`20261206000000_restrict_doctor_clinic_updates.sql`, **antes o junto con** el despliegue del commit de
T-009. La app actual sigue funcionando con la migración aplicada. Al revés no funciona: el código de
T-009 sin la migración falla en las fichas, porque `record_view` no existe.

**Preguntas para el dueño del producto:** activar `pg_cron` en Supabase (Database › Extensions) antes
del lanzamiento y correr el comando de arriba.

## T-009.3 · Capa de datos (`listActivity`, `recordView`)

**Estado:** en revisión. Sin commit propio (los archivos ya entraron en los commits `wip(T-009)` del
líder técnico; la migración sigue sin aplicarse en ningún lado).
**Archivos:** `src/lib/data/types.ts`, `src/lib/data/repository.ts`, `src/lib/data/supabase/source.ts`,
`src/lib/data/supabase/mappers.ts`, `src/lib/data/mock/activity.ts` (nuevo), `src/lib/data/mock/source.ts`
y un ajuste a `supabase/migrations/20261207000000_access_log.sql`.

**Qué hice:**

- `DataSource`: `listActivity(query): Promise<ActivityPage>` y `recordView(entity, id): Promise<void>`,
  firmas del contrato. `repository.ts` exporta `listActivity`, `recordView` (envuelto en `cache()`) y
  reexporta `ActivityEntry`, `ActivityKind`, `ActivityPage`, `ActivityQuery` y `ViewableEntity`.
- Supabase, `listActivity`: valida antes de consultar (`limit` < 1, `before` no numérico o `patientId`
  que no es uuid → página vacía, igual que `queryActivity`); tope de 200 por página. Pide
  `limit + 1` filas ordenadas por `id` desc con los filtros del contrato (`views` → `action = view`,
  `changes` → `action <> view`, `patient_id`, `id < before`). `nextCursor` sale de las filas crudas
  (id de la fila `limit` si hubo una más), así una línea descartada por el mapper no rompe la
  paginación. Nombres con un segundo `select("id, first_name, last_name")` sobre `patients` (por
  lotes de 150; RLS limita al consultorio); paciente borrado → `patientName: null`. `byCurrentUser`
  compara `actor_user_id` con `auth.getUser()`.
- `toActivityEntry(row, currentUserId, names)`: valida `action`, `entity` y `origin`; un valor
  desconocido → `console.error` sin datos de la fila y la línea se descarta. Ids `bigint` → texto.
- Supabase, `recordView`: id que no es uuid → no hace nada; si no, `rpc("record_view")` y **un error
  se lanza** (la página falla; no hay lectura sin registro).
- Demo: `generateSampleActivity(dataset)` con su propio flujo aleatorio (semilla 20261113),
  determinista y derivado del conjunto ficticio: alta de paciente con la primera cita (origen
  `public_booking` si fue reserva en línea), alta de cita (`public_booking` o `app`), vista del enlace
  de reserva (`booking_link`), cobro prepagado (`system`), ficha abierta antes de cada consulta
  completada, cita `update {status}` al terminar, cobro creado, algunas vistas del recibo, faltas,
  cancelaciones (parte por enlace: `update {cancelled_at,status}` con `booking_link`), reembolsos y,
  por cada factura, vista `invoice_link` + factura creada. `byCurrentUser` solo en origen `app`.
  `recordView` en demo no hace nada; `listActivity` = `queryActivity(bitácora, query)`.
- Migración: a `service_role` se le quitan `insert`, `update`, `delete`, `truncate`, `references`
  y `trigger` sobre `access_log`, y todo sobre la secuencia. Conserva `select`. La purga sigue
  funcionando porque `purge_access_log` es `security definer` y corre como dueño.

**Desviación (volumen de la demo):** la ventana es de 30 días, pero el conjunto ficticio genera ~1 385
líneas en ese plazo. Respeté el tope de **800** (se quedan las más recientes), así que la demo cubre
del **23 de octubre al 9 de noviembre** (~17 días). Si se prefiere cubrir los 30 días, basta con subir
`MAX_ENTRIES` en `mock/activity.ts` a ~1 400 o bajar la densidad de las líneas opcionales.

**Cómo lo verifiqué:**

- `npx tsc --noEmit`: **sin errores** (los archivos de T-009.4 ya compilan con estas funciones).
- `npm run lint`: limpio. `npm test`: **299/299**. `MEDICOS_REQUIRE_DB=1 npm run test:db`: 6 archivos,
  **292/292**.
- Bitácora demo (script temporal, ya borrado): 800 líneas, idéntica en dos ejecuciones, ids
  crecientes con la hora, ninguna después de `DEMO_NOW`, todas con nombre del conjunto;
  `queryActivity({ kind: "all", limit: 50 })` → primera `"800"`, cursor `"751"`.
- Postgres 16 temporal (stub + 6 migraciones + seed; ya borrado), como `service_role`: `select` sí;
  `insert`, `update`, `delete` y `truncate` → `permission denied`; `purge_access_log()` con una fila
  de hace 5 años y 1 día → 1, segunda llamada → 0.

**Pendiente / riesgos:**

- `listActivity` hace 3 peticiones (bitácora, usuario, nombres). Con páginas de 50 es poco.
- `before` se valida contra el máximo de `bigint` (BigInt): `?antes=9999999999999999999` ya no rompe PostgREST, da página vacía; `patientId` no-uuid también da página vacía.
- Si `record_view` no existe (código desplegado sin la migración), las fichas, citas y recibos
  fallan a propósito: aplicar la migración antes o junto con el despliegue (ya estaba indicado).

**Para `seguridad` (T-009.6):** revisar que el fallo cerrado de `recordView` y que el mapper no
registre valores de la fila; y el recorte de permisos de `service_role`.

**Orden para el dueño del producto:** sin cambios: `20261207000000_access_log.sql` después de
`20261206000000_restrict_doctor_clinic_updates.sql`, antes o junto con el despliegue de T-009.
