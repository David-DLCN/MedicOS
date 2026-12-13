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
