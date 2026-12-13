# T-002.7 · Revisión de seguridad de la reserva pública contra abuso · seguridad

**Estado:** en revisión. **Veredicto: aprobado con cambios.** Los cambios obligatorios van antes
del commit de T-002 (la migración aún no está aplicada en ningún entorno, así que se corrigen en el
mismo archivo). Sin commit.
**Archivos cambiados:** esta nota, `src/app/(public)/privacidad/page.tsx` (finalidad nueva en el
aviso), `docs/equipo/TABLERO.md` (T-002.7 en revisión).
**Revisé:** `git diff main...HEAD` de `claude/backend-supabase-t002`: ADR 004, notas `T-002-*`,
`20261209000000_booking_abuse_guards.sql` (contra `20261207000000_access_log.sql` y
`20261208000000_link_rate_limit.sql`), `features/booking/*`, la página `agendar`, `lib/data/**`,
`lib/integrations/booking-guards.ts`, `lib/domain/booking-input.ts` y las pruebas nuevas.

## Qué confirmé

- **Permisos y `search_path`:** las funciones nuevas y la reserva usan `search_path = ''` y nombres
  calificados. Solo `booking_form_stamp` y `book_appointment` (10 parámetros) son ejecutables por
  `anon` y `authenticated`; las internas, por ningún rol de la app. La versión de 9 parámetros se
  borra: no queda entrada pública sin marca.
- **Secreto:** RLS sin políticas y sin permisos para ningún rol de la app (incluido `service_role`).
  Las funciones que lo leen no son `security definer`, así que un permiso dado por error no basta
  para leerlo. No aparece en mensajes de error ni en el texto de las sentencias.
- **Marca:** HMAC-SHA256 correcto (casos del RFC 4231), comparación sobre resúmenes de ambas
  firmas, edades de 3 s a 12 h, firmas del futuro rechazadas, id del médico fuera de la marca.
- **Candados y contadores:** los topes por contacto y por médico se evalúan con el candado por
  médico tomado, así que no hay carrera entre reservas del mismo médico; los contadores viven en la
  misma transacción y un fallo no suma.
- **Campo trampa:** fuera de pantalla, fuera del orden de tabulación y oculto a lectores de
  pantalla; con valor, respuesta genérica sin base y sin log.
- **Logs:** solo se registran errores inesperados; la verificación del teléfono registra solo el
  proveedor. No se escriben teléfonos, correos ni nombres.
- **Punto de extensión:** captcha y verificación del teléfono se conectan sin rediseño; el ADR ya
  anota que el captcha exige sacar la reserva de `anon` y que la verificación se hace cumplir en la
  base.
- **Encabezados:** `next.config.ts` y `src/middleware.ts` sin cambios; la CSP de T-007 sigue igual.
- Sin datos personales nuevos ni IP.

## Cambios obligatorios (antes del commit)

1. **backend-supabase** · `supabase/migrations/20261209000000_booking_abuse_guards.sql`: una
   reserva en línea sin verificar no debe modificar la ficha de un paciente que ya existe. Si la
   reserva coincide con un paciente, la cita se le une y la ficha queda igual (sin tocar el
   consentimiento registrado). Además, la coincidencia por nombre debe ser exacta sobre el nombre ya
   normalizado. Detalle exacto entregado al líder técnico.
2. **backend-supabase** · `src/features/booking/booking-errors.ts`: `too_many_bookings` y
   `too_many_recent_bookings` con un mismo texto genérico que no hable de citas existentes:
   "No pudimos agendar esta cita en línea. Llama al consultorio para agendar."
3. **qa** · `tests/db/access-log.db.test.ts`, `tests/db/booking-guards.db.test.ts`,
   `tests/lib/booking-errors.test.ts`: ajustar a los dos cambios anteriores.

## Opcional (no bloquea)

- **backend-supabase:** en el comentario de rotación de la migración, indicar que el secreto nuevo se
  genera dentro de la sentencia (igual que al crearlo), nunca pegado como valor.
- **backend-supabase:** en el log de errores inesperados de la reserva, registrar el código de error
  de Postgres además del mensaje; y actualizar el comentario de `rate-limit.ts` (las ventanas ya no
  son solo de 10 minutos).
- **arquitecto (T-002.8):** dejar en el ADR 004 como riesgo aceptado que el cupo por médico y el
  tope por celular se pueden agotar a propósito hasta T-027, T-028 y T-029.
- **qa / arquitecto:** `npm audit --omit=dev` marca PostCSS dentro de Next (uso en compilación, ya
  conocido desde T-001; esta rama no cambia dependencias). Proponer tarea para subir Next.

## Aviso de privacidad

Agregué una finalidad: evitar reservas falsas o repetidas con los datos que ya da el paciente, sin
IP. Sigue marcado como borrador para revisión de un abogado.

## Cómo lo verifiqué

- `npx tsc --noEmit` y `npm run lint`: sin errores. `npm test`: 404 de 404.
- `MEDICOS_REQUIRE_DB=1 npm run test:db`: 484 de 484.
- `npm audit --omit=dev`: solo el aviso de PostCSS dentro de Next.

## Preguntas para el dueño del producto (no es asesoría legal)

1. Cuando un paciente que ya existe reserva en línea, ¿basta con su consentimiento anterior o cada
   reserva debe quedar registrada con su propio consentimiento y la versión del aviso? Esto define
   T-003.
2. Mientras no se verifique el celular (T-029), ¿es aceptable que la reserva en línea registre un
   consentimiento sin confirmar que quien lo da es el titular de los datos?
3. ¿La finalidad nueva del aviso (evitar reservas falsas) requiere un consentimiento aparte o basta
   con informarla? Revisarlo con el abogado junto con el resto del aviso.
