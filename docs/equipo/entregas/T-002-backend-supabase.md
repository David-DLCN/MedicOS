# T-002 · Reserva pública contra abuso · backend-supabase

## T-002.1 · Migración `booking_abuse_guards`

**Estado:** en revisión (pide revisión de `seguridad`, T-002.7: crea una función pública nueva y
cambia la reserva pública, que toca consentimiento).
**Archivos cambiados:**
- `supabase/migrations/20261209000000_booking_abuse_guards.sql` (nueva)
- `docs/equipo/TABLERO.md` (T-002.1 en revisión)

**Qué hice** (contrato de `T-002-arquitecto.md`, sin cambios de firma):
- `booking_guard_secret`: una fila, 32 bytes aleatorios de dos `gen_random_uuid()` generados al
  aplicar la migración. RLS sin políticas; `revoke all` a `public`, `anon`, `authenticated` y
  `service_role`.
- `booking_stamp_mac(text)`: HMAC-SHA256 (RFC 2104) con `pg_catalog.sha256`, sin `pgcrypto`.
  Claves de más de 64 bytes se resumen primero (como pide el RFC).
- `booking_form_stamp_for(uuid, timestamptz)`, `booking_form_stamp_check(uuid, text)` y
  `booking_form_stamp(text)` (pública, `stable`, no escribe; `null` si el `slug` mide más de 100,
  no existe o no está publicado).
- `link_rate_limit`: `check` con `booking_doctor` (20 / 60 min) y `booking_doctor_day` (60 / 1 día);
  purga a 2 días. Índice parcial `appointments_marketplace_created_idx`.
- `book_appointment`: `drop` de la de 9 parámetros y `create` de la de 10 (`p_form_stamp` al final).
  Validación del ADR 004 §2 alineada con `src/lib/domain/booking-input.ts` (T-002.2), rejilla
  `slotStep`, topes por correo y recientes por teléfono y contadores por médico antes de insertar.
  Candado, origen `public_booking`, choques e inserciones igual que en `20261207000000_access_log.sql`.

**Apartes mínimos del plan:**
- Funciones internas **sin** `security definer`: aunque alguien les diera `execute` por error, no
  podrían leer el secreto. Las llama `book_appointment` / `booking_form_stamp` (dueño) o el dueño en
  las pruebas.
- Orden de la hora: segundos → `invalid_time`; fuera de todo bloque → `outside_hours`; dentro de un
  bloque pero fuera de la rejilla → `invalid_time`. (El plan listaba `invalid_time` antes de
  `outside_hours`; para una hora fuera de horario no hay bloque desde el cual medir la rejilla.)
- Correo: se quitan espacios en blanco de ambos extremos (no solo U+0020) antes de bajar a
  minúsculas, como `trim()` del dominio.
- Marca: la antigüedad se mide en segundos enteros (la marca guarda el segundo truncado), así que
  el mínimo real es de 2 a 3 s.
- La comparación de firmas se hace sobre el `sha256` de ambas marcas.

**Diferencias con el dominio (T-002.2):** ninguna en las reglas. Solo el recorte del correo: JS
`trim()` quita también U+FEFF y espacios Unicode raros que `[[:space:]]` en locale C puede no
quitar; en ese caso SQL responde `invalid_email` (el dominio ya lo habría rechazado o normalizado).

**Cómo lo verifiqué** (Postgres 16 temporal en el scratchpad con stub, migraciones y semilla; borrado):
- Las 8 migraciones aplican limpias; `normalize(…, NFC)` y las clases `À-…` funcionan en UTF8 /
  locale C.
- RFC 4231 casos 2 y 6 (clave larga): coinciden.
- Marca: válida de hace 1 min y de hace 11 h 59 min → reserva; sin marca, basura, alterada, de otro
  médico, del futuro y de hace 12 h + 1 s → `form_expired`; de hace 1 s y la recién emitida →
  `too_fast`. `booking_form_stamp`: formato `v1.<n>.<64 hex>`; `null` sin publicar / inexistente.
- Tabla de casos de `T-002-dominio.md`: nombres, celulares, correos, nacimiento (hoy, 120 años
  exactos sí; mañana en Tijuana y 120 años + 1 día no) dan lo mismo que el dominio; "  Ana   Sofía "
  se guarda "Ana Sofía"; correo en mayúsculas se guarda en minúsculas.
- Hora: 09:07, 09:00:30, 09:00:00.5 y 09:15 (consulta de 30 min) → `invalid_time`; 09:15 con consulta
  de 15 min → reserva; fuera de horario → `outside_hours`.
- Topes: 4.ª pendiente con el mismo correo y teléfonos distintos → `too_many_bookings`; 6.ª reciente
  por teléfono (con canceladas) → `too_many_recent_bookings`; las de hace 25 h no cuentan.
- Contador: con 20 en la hora → `rate_limited` (detail 3000), contador sigue en 20, sin paciente ni
  cita nuevos; con 60 en el día → `rate_limited` (86400). Reservas que fallan no suben contadores.
  Purga: borra la fila de 3 días y deja la de 30 h.
- `anon` y `service_role`: `permission denied` en la tabla y en las tres funciones internas; `anon`
  obtiene marca y la reserva sin marca da `form_expired`. Catálogo: solo la de 10 parámetros,
  `security definer`, `search_path=""`, `execute` para `anon` y `authenticated`.
- `MEDICOS_REQUIRE_DB=1 npm run test:db`: el arnés arranca; 295 en verde, 38 en rojo, todas por el
  cambio planeado (para `qa`, T-002.6):
  - firma de 9 parámetros: `public-booking` (18), `time-zone` (12), `access-log` (5 de reserva +
    1 de catálogo/permisos). Se arreglan con `bookingArgs` con marca
    (`booking_form_stamp_for(doctor, now() - interval '1 minute')` como dueño).
  - purga a 2 días: `link-rate-limit` (2: "borra solo filas de más de un día" y "respeta el tamaño
    del lote").
- No toqué `tests/db/helpers.ts` (no hizo falta para arrancar). Sin cambios en TypeScript.

**Pendiente / riesgos:**
- Despliegue: la app (T-002.4/T-002.5) debe subir con esta migración; entre una y otra las reservas
  fallan.
- Hallazgo sobre el paciente existente: anotado aparte para `seguridad` (no está en el plan; no lo cambié).

**Migraciones que debe correr el dueño del producto, en orden:**
1. `20261208000000_link_rate_limit.sql` (si aún no está aplicada).
2. `20261209000000_booking_abuse_guards.sql`, en el mismo despliegue que T-002.4 y T-002.5.

## T-002.4 · Datos y server action

**Estado:** en revisión (pide revisión de `seguridad`, T-002.7: cambia la reserva pública, que crea
datos de pacientes y registra consentimiento).
**Archivos cambiados:**
- `src/lib/data/types.ts`, `src/lib/data/repository.ts`: `getBookingFormStamp(slug): Promise<string | null>`.
- `src/lib/data/supabase/source.ts`: `rpc("booking_form_stamp")`; `slug` con `isValidSlug` antes de ir a la base.
- `src/lib/data/mock/source.ts`: `"demo"` si el médico existe y está publicado; si no, `null`. No se comprueba ni limita.
- `src/lib/data/ids.ts`: ahora reexporta `isUuid` de `src/lib/domain/ids.ts` (sin duplicado).
- `src/features/booking/actions.ts`: `bookAppointment` reescrita según el flujo del plan.
- `src/features/booking/booking-errors.ts` (nuevo, puro): textos del ADR 004 §5, `SLOT_CODES` (con
  `invalid_time`), `bookingErrorOutcome(error)` → `{ message, slotTaken, log }`; `rate_limited` se reconoce
  con `rateLimitSeconds` y el texto no muestra segundos. El comentario de códigos apunta a la migración nueva.
- `src/features/booking/form-fields.ts` (nuevo, puro): nombres de los campos nuevos (un archivo
  `"use server"` solo puede exportar funciones async, por eso no van en `actions.ts`).
- `tests/lib/booking-errors.test.ts` (nuevo).

**Flujo de `bookAppointment`:**
1. Campo trampa con valor → error genérico, sin base y sin log.
2. `parseBookingInput(campos, día UTC de getNow())` → `fields` o `slotTaken` (formato de estado sin cambios).
3. `getBookingGuards().humanCheck.verify(campo del proveedor o null)`; si falla → genérico (log solo si `unavailable`).
4. Vivo: `book_appointment` con los datos normalizados y `p_form_stamp`; errores esperados sin log, desconocidos
   → genérico y log; respuesta que no es uuid → genérico y log. Demo: reglas del widget como antes; la marca no se mira.
5. `phoneVerifier.start({ bookingToken, phone })`; si lanza, se registra solo el proveedor (sin mensaje, que
   podría traer el teléfono) y se sigue: la cita ya está guardada.
6. `redirect("/cita/<token>?nueva=1")`.

**Para frontend (T-002.5)**, importar de `src/features/booking/form-fields.ts`:
- `BOOKING_STAMP_FIELD` = `"stamp"`: `<input type="hidden">` con el valor de `getBookingFormStamp(slug)`
  (repositorio). Si devuelve `null`, el médico no recibe reservas: no mostrar el formulario (como hoy con
  `getPublicDoctor` nulo o sin publicar).
- `BOOKING_HONEYPOT_FIELD` = `"mc_referencia_extra"`: campo de texto trampa, oculto a la vista y al teclado
  (`tabIndex={-1}`, `autoComplete="off"`, contenedor `aria-hidden`), vacío por defecto. Nombre poco común a
  propósito para que el autocompletado del navegador no lo llene.
- Texto nuevo de error a nivel formulario para `invalid_name`: "Escribe tu nombre y tus apellidos solo con letras."

**Verificación:** `npx tsc --noEmit`, `npm run lint`, `npm test` (402 en verde) y `npm run build` en verde.
`build` compila aunque el formulario aún no envía la marca; en vivo, hasta T-002.5 toda reserva daría
`form_expired`. No toqué `tests/db/**`. La prueba de la demo (caso 22: `"demo"` / `null`) queda para `qa`.

**Migraciones que debe correr el dueño del producto:** las mismas de T-002.1 (`20261208000000_link_rate_limit.sql`
si falta, luego `20261209000000_booking_abuse_guards.sql`), en el mismo despliegue que T-002.4 y T-002.5.

## T-002.7 · Cambios de la revisión de seguridad

La migración aún no se aplicó en ningún entorno, así que se corrigió en el mismo archivo.

- `supabase/migrations/20261209000000_booking_abuse_guards.sql`, `book_appointment`: el paciente existente
  se busca por teléfono, fecha de nacimiento y `first_name = v_first` (nombre normalizado, exacto, sin
  `lower`). Si no hay coincidencia se crea la ficha con `privacy_consent_at = now()`; si la hay, la reserva
  **no modifica** la ficha (se quitó el `else`; la actualización de datos queda para T-029 / T-003).
  Comentarios de cabecera actualizados. El comentario de rotación del secreto indica generar el valor
  nuevo dentro de la sentencia, nunca pegarlo como literal.
- `src/features/booking/booking-errors.ts`: `too_many_bookings` y `too_many_recent_bookings` responden el
  mismo texto ("No pudimos agendar esta cita en línea. Llama al consultorio para agendar."); se quitó el
  import de `BOOKING_LIMITS`. `tests/lib/booking-errors.test.ts` ajustado.
- `src/features/booking/actions.ts`: en errores inesperados de la reserva se registra `error.code` y
  `error.message` (sin `details` ni `hint`).
- `src/lib/data/supabase/rate-limit.ts`: comentario del tope de espera al día (ventanas de 10 min de los
  enlaces; las de la reserva por médico son más largas, se recortan y no se muestran).

**Verificación:** `npx tsc --noEmit`, `npm run lint` y `npm test` (404) en verde.
`MEDICOS_REQUIRE_DB=1 npm run test:db`: 483 de 484; falla solo, como se esperaba,
`access-log.db.test.ts` › "la reserva de un paciente existente actualiza su consentimiento y crea la cita"
(ya no hay `update` en la bitácora). `booking-guards` pasa completo. Ajuste de `tests/db/**` para `qa`.

**Migraciones para el dueño del producto:** sin cambios en el orden (`20261208000000_link_rate_limit.sql` si
falta, luego `20261209000000_booking_abuse_guards.sql`), en el mismo despliegue que la app.
