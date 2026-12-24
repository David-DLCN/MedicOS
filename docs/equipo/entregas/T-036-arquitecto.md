# T-036 · Plan del arquitecto: citas, cobros y facturas con el criterio de `patients`

**Estado:** plan. **Rama:** `claude/backend-supabase-t036`. **Migración:**
`supabase/migrations/20261215000000_sample_data_and_record_permissions.sql` (única, nueva).

## Restricciones duras

- Producción (DraftProject) tiene las 13 migraciones hasta `20261214000000` y puede tener filas en
  citas, cobros y facturas. Nadie se conecta a ella: todo contra `npm run test:db` o la pila local.
- No se edita ninguna migración aplicada. La nueva solo cambia permisos, políticas y funciones: sin
  `NOT NULL`, `check` ni `unique` nuevos (si alguno hiciera falta, `not valid`).
- Origen de la bitácora: nunca `set medicos.*` en la cabecera; `set_config(..., true)` al entrar y
  restauración antes de cada `return` (R1/R2 de T-037).
- Repo público: notas y comentarios sin detalle de cómo explotar fallas.

## Quién escribe hoy en cada tabla

| Tabla | `insert` | `update` |
|---|---|---|
| `appointments` | `book_appointment` (definer) y carga de ejemplos (insert directo por RLS, con id elegido) | `cancel_booking` (definer). La app no actualiza |
| `transactions` | solo carga de ejemplos (insert directo, id elegido) | nadie |
| `invoices` | solo carga de ejemplos (insert directo) | nadie |

Las funciones `definer` corren como su dueño: no dependen de los permisos de `authenticated`.

## Diseño (migración 20261215)

1. **Sin `insert` directo en las tres tablas.** El único cliente es la carga de ejemplos, que pasa a
   función. Política "for all" de cada tabla → `select`, `update`, `delete` (mismo filtro
   `doctor_id = public.current_doctor_id()`); `revoke insert` a `public, anon, authenticated`. Así el
   id siempre lo pone la base (default `gen_random_uuid()`). `service_role` igual que en T-034.
2. **`update` por columna** (`revoke update` a `public, anon, authenticated` y `grant update (...)`):
   - `appointments`: `consultation_type_id, starts_at, ends_at, status, modality, reminder_sent_at,
     reminder_confirmed_at, cancelled_at`. Fuera: `id, doctor_id, patient_id, channel,
     external_booking_id, booking_token, created_at`.
   - `transactions`: `amount, status, method, settled_at`. Fuera: `id, doctor_id, appointment_id,
     patient_id, currency, created_at, invoice_token`.
   - `invoices`: ninguna (una factura emitida no se edita; la cancelación con PAC será una función).
3. **`public.load_sample_data(p_data jsonb) returns table (patients int, appointments int,
   transactions int, invoices int)`**, `security definer`, `set search_path = ''`, una transacción:
   - Entrada: objeto con cuatro arreglos. Cada fila trae una **clave de ejemplo** (texto 1–64, única
     por arreglo) y referencias por clave: cita → `patient_key` y `consultation_type` (nombre, se
     resuelve entre los tipos del médico); cobro → `appointment_key` (el paciente se toma de la cita);
     factura → `transaction_key` (el paciente, del cobro). Se ignoran ids, `doctor_id`, tokens y
     cualquier otra clave.
   - Validación antes de escribir (todo o nada, error genérico `invalid_sample`): reglas de fichas de
     `load_sample_patients` (copiadas); claves resueltas; enums válidos; fechas dentro de una ventana
     acotada; montos en rango; topes por arreglo (fichas 1–200 y los demás según el juego actual con
     margen, reflejados en `sample-rows.ts`); marcas del juego ficticio: celular `0000`, correo vacío o
     `example.com`, RFC receptor con prefijo demo, `external_booking_id` nulo o con la forma del demo.
   - `perform set_config('medicos.access_origin', 'app', true)`; `not_allowed` sin médico; mismo
     candado por médico que `create_patient`; `sample_not_empty` si el médico ya tiene fichas, citas,
     cobros o facturas.
   - Ids nuevos de la base; el mapa clave → id se arma dentro (CTE `materialized` o variables jsonb).
     Bloque `exception` interno que relanza `invalid_sample` (como en 20261213). Restaurar el origen
     antes de cada salida. `revoke all` a `public, anon, service_role`; `grant execute` a `authenticated`.
4. **`drop function public.load_sample_patients(jsonb)`.** Ver "Despliegue".
5. **`current_doctor_id()`**: `create or replace` con `set search_path = ''`, mismo cuerpo
   calificado (`public.doctors`, `auth.uid()`), misma firma; reafirmar `revoke`/`grant` de 20261115.

## Subtareas

| ID | Dueño | Qué | Archivos | Depende |
|---|---|---|---|---|
| T-036.1 | backend-supabase | Migración (puntos 1–5); `sample-rows.ts` arma el objeto con claves (sin ids ni `doctor_id`, quita `withPatientIds`); `sample-data.ts` llama una sola RPC y mapea `sample_not_empty` / error genérico; pruebas db: `sample-data.db.test.ts` (nuevo, reemplaza `sample-patients.db.test.ts`), `column-permissions`, `rls` (insert negado en las 3 tablas, columnas protegidas), `access-origin` y `role-timeouts` (carga completa bajo 8 s como `authenticated`), `tests/deploy/migrations-origin.test.ts` y `tests/lib/sample-rows.test.ts` | — | — |
| T-036.2 | frontend | Con 20 coincidencias (el tope) el texto dice que hay **al menos 20** y que se muestran las más recientes; sin cambio de API | `src/features/patients/new-patient-form.tsx`, e2e de `patients` si fija el texto | — |
| T-036.3 | qa | Mutaciones formales (abajo) con `MEDICOS_MIGRATIONS_DIR` sobre una copia en el scratchpad, nunca en el repo; prueba de actualización sobre datos previos; `npm run test:e2e:live` como regresión de la reserva | nota `T-036-qa.md`; prueba nueva si hace falta en `tests/db/` | T-036.1 |
| T-036.4 | seguridad | Revisión: función `definer` nueva, columnas protegidas, tokens, `current_doctor_id` | nota `T-036-seguridad.md` | T-036.1–.3 |
| T-036.5 | revisor | Revisión final | — | T-036.4 |
| T-036.6 | arquitecto | README (tabla de migraciones, quién escribe en cada tabla) tras el commit | `README.md`, `docs/` | T-036.5 |

T-036.1 y T-036.2 van en paralelo (no comparten archivos).

## Mutaciones (T-036.3): cada una debe hacer fallar al menos una prueba db

Sobre 20261213 (copia): M1 quitar el `revoke insert` de `patients`; M2 `create_patient` como
`invoker`; M3 quitar el filtro por médico en la búsqueda de duplicados; M4 `grant update` de toda la
tabla `patients`; M5 quitar el tope `too_many_acknowledged`. Sobre 20261215: M6 aceptar el id que
manda el cliente en `load_sample_data`; M7 quitar `sample_not_empty`; M8 quitar la marca ficticia
(celular o RFC); M9 devolver `insert` en una de las tres tablas; M10 hacer editable `booking_token` o
`invoice_token`; M11 `current_doctor_id` con `search_path = public`; M12 quitar una restauración del
origen. Las de 20261213 que dependan de `load_sample_patients` se rehacen sobre `load_sample_data`.

## Actualización sobre datos previos (criterio)

Copia de migraciones hasta `20261214000000` + filas en citas, cobros (con `invoice_token`) y facturas
de dos médicos → aplicar `20261215000000` sin error; las filas siguen legibles por su médico y la
reserva pública (`book_appointment`, `cancel_booking`) funciona después.

## Despliegue (el dueño aplica a mano)

1. Commit aprobado; `npm run test:db` y `test:e2e:live` en verde en CI.
2. **Migración en DraftProject justo antes de la app, en el mismo despliegue.**
3. Despliegue de la app en Vercel.

Ventana entre 2 y 3 (app vieja, base nueva): "Cargar ejemplos" falla en su primer paso porque
`load_sample_patients` ya no existe: no se escribe nada. Por eso se **elimina** la función: si se
mantuviera, la app vieja crearía fichas y luego fallaría en citas (sin `insert`), justo el estado a
medias que esta tarea quita. En el orden inverso (app nueva, base vieja) falla la RPC nueva sin
escribir nada. Alta manual, reserva y lectura del panel funcionan en ambos órdenes.

## Criterios de terminado

- `npx tsc --noEmit`, `npm run lint`, `npm test`, `npm run test:db`, `npm run build`,
  `npm run test:e2e:live` en verde; e2e de `patients` en escritorio y 390 px.
- Ninguna fila de citas, cobros o facturas se crea por `insert` directo de `authenticated`/`anon`;
  columnas fuera de la lista rechazan `update`.
- Un fallo en cualquier punto de la carga deja el consultorio vacío y el reintento funciona.
- Las 12 mutaciones detectadas; actualización sobre datos previos sin error.
- Seguridad y revisor aprueban; README al día.

## Decisiones reversibles

- **Insert por función, no por columna:** la app no inserta en estas tablas; una alta futura de citas
  o cobros tendrá su función con validación (como `create_patient`). Se revierte con un `grant`.
- **Facturas sin `update`:** el CFDI timbrado es inmutable; se abre por columna si hace falta.
- **`delete` se mantiene** como en `patients` (cascada y limpieza de ejemplos).
- **Tipos de consulta por nombre** en la carga: hoy la app ya los resuelve así.
- **Texto "al menos 20"** sin cambiar la API: la base no cuenta más allá del conjunto mostrado.

## Riesgos y preguntas

- Tamaño de la carga (miles de citas y su bitácora) dentro de los 8 s de `authenticated`: medirlo en
  `role-timeouts`; si no alcanza, partir el juego (menos historia), no subir el tiempo.
- Pregunta al dueño: cuándo aplica la migración en producción (ventana corta, mismo despliegue).
- Sigue abierta la de T-034: si una cuenta con ejemplos debe borrarlos antes de datos reales.
