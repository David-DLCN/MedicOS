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

**Programar la purga si `pg_cron` se activa después** (SQL Editor de Supabase, con la sesión del
dueño):

```sql
select cron.schedule('purge-access-log', '15 3 * * *', 'select public.purge_access_log()');
```

**Pendiente / riesgos:**

- Hasta que se active `pg_cron` la purga no corre. No hay prisa: lo primero vence en diciembre de
  2031.
- `service_role` conserva `insert`/`update`/`delete` sobre la tabla, como dice el plan. Los triggers
  bloquean `update` y el borrado de lo reciente, pero podría **agregar** líneas. Si `seguridad`
  prefiere, una migración posterior puede quitarle `insert`, `update` y `delete` (la purga corre
  como dueño y no los necesita).
- La ventana de duplicados no usa candado: dos peticiones exactamente simultáneas pueden dejar dos
  lecturas. Es inofensivo.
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
