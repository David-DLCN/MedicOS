# T-001 · Zona horaria IANA por consultorio · backend-supabase

## T-001.1 · Migración

**Estado:** hecha (T-001.1 en revisión).
**Archivos cambiados:** `supabase/migrations/20261205000000_clinic_time_zone.sql` (nuevo),
`docs/equipo/TABLERO.md` (fila T-001.1), esta nota.

**Qué hice:**
- Bloque `do` que aborta la migración, con la lista de las que faltan, si alguna de las 12 zonas
  del ADR 001 no está en `pg_timezone_names`.
- `check` `clinics_time_zone_allowed` con las 12 zonas (iguales a `CLINIC_TIME_ZONES` de
  `src/lib/domain/time-zones.ts`). `"UTC"` queda fuera a propósito: es solo de la demo.
- `public_doctor` y `booking_view` (`create or replace`, conservan permisos): agregan
  `clinic.timeZone`. El resto, copiado igual de `20261201000000_online_booking.sql`.
- `self_invoice_context`: `drop` + `create` con la columna nueva `clinic_time_zone text` al final;
  mismo `security definer`, `search_path` y permisos que en `20261115000000_initial_schema.sql`
  (`revoke all ... from public`; `grant execute ... to anon, authenticated`).
- `create_my_practice`: `drop` de la firma de 6 argumentos (si quedaran las dos, las llamadas de
  6 argumentos serían ambiguas) + `create` con `p_time_zone text default 'America/Monterrey'`.
  `null` → `America/Monterrey`; una zona fuera de la lista → error `invalid_time_zone`. Mismo
  cuerpo y permisos que antes (`revoke ... from public, anon`; `grant ... to authenticated`).
- Según el dueño: no hay consultorios reales, así que no hay paso de corrección por ciudad.
  No hay tablas nuevas ni RLS nueva; `book_appointment` no cambia.

**Cómo lo verifiqué:** no hay CLI de `supabase`. Usé un Postgres 16.15 local (tzdata del sistema)
con un stub mínimo de Supabase (roles `anon`/`authenticated`/`service_role`, `auth.users`,
`auth.uid()` leyendo `request.jwt.claim.sub`, y los privilegios por defecto de Supabase sobre
funciones de `public`). Datos ficticios. Lo borré al terminar.
- Las 4 migraciones en orden sobre una base vacía: sin errores.
- Sobre una base con las 3 anteriores y datos: la migración corre limpia; los permisos
  (`proacl`), `prosecdef` y `search_path` de las 4 funciones quedan **idénticos** a los de antes.
- `update clinics set time_zone = 'Europe/Madrid'` y `= 'UTC'` → fallan por `clinics_time_zone_allowed`;
  `'America/Tijuana'` pasa.
- Como `anon`: `public_doctor`, `booking_view` devuelven `clinic.timeZone`; `self_invoice_context`
  devuelve `clinic_time_zone`.
- `create_my_practice`: `anon` → `permission denied`; con 6 argumentos por nombre (como llama hoy
  la app) → `America/Monterrey`; con `'America/Tijuana'` → se guarda; `'Europe/Madrid'` →
  `invalid_time_zone`; `null` → `America/Monterrey`. Sigue creando los 4 tipos de consulta.
- `book_appointment` en un consultorio de Tijuana (diciembre, UTC−8): 09:00 local (17:00Z) se
  acepta y 08:00 local (16:00Z) da `outside_hours`.
- Rama de error del bloque `do` (lista con una zona falsa agregada): aborta con el mensaje esperado.
- `npx tsc --noEmit`, `npm run lint`, `npm run build`: no aplican (solo SQL); el árbol no compila
  hasta cerrar T-001.3 y T-001.4, como prevé el plan.

**Pendiente / riesgos:**
- **Orden para el dueño del producto** (no puedo aplicarla en el proyecto real): aplicar
  `20261205000000_clinic_time_zone.sql` después de las tres anteriores, y **en el mismo despliegue
  que T-001.3**, porque `self_invoice_context` cambia de forma y `create_my_practice` cambia de firma.
  Si el Postgres del proyecto tuviera tzdata < 2022g la migración se detiene sin cambiar nada
  (es una transacción) y hay que avisar.
- La lista de zonas está en 3 lugares de la migración y en `time-zones.ts`: agregar una zona exige
  tocar los cuatro (con migración nueva).
- `public_doctors` (directorio) no devuelve la zona: el plan no la pide y el directorio no muestra
  horarios. Si algún día los muestra, hace falta otra migración.
- La política de `update` de `clinics` sigue sin `with check` explícito (ya señalado por el
  arquitecto); el `check` nuevo protege la columna de zona.

**Solicitudes a otros agentes:**
- `seguridad`: revisar la recreación de `self_invoice_context` y `create_my_practice` (`security
  definer`, `search_path`, `grant`/`revoke`) y que exponer la zona del consultorio en las tres
  funciones públicas es aceptable.
- `qa` (T-001.5): convertir las comprobaciones de arriba en pruebas de la migración cuando exista
  el entorno de pruebas de base de datos.
- `backend-supabase` (yo, T-001.3): mapear `clinic_time_zone` a `SelfInvoiceView.timeZone` y
  pasar `p_time_zone` en el onboarding.

**Preguntas para el dueño del producto:** ninguna nueva.

## T-001.3 · Fuentes de datos y server actions

**Estado:** hecha (T-001.3 en revisión).
**Archivos cambiados:** `src/lib/data/types.ts`, `src/lib/data/repository.ts`,
`src/lib/data/mock/{seed,directory,source}.ts`, `src/lib/data/supabase/{mappers,source}.ts`,
`src/features/booking/actions.ts`, `src/features/calendar-import/actions.ts`,
`src/features/onboarding/{actions,sample-rows,sample-data}.ts`, `src/features/settings/actions.ts`,
`docs/equipo/TABLERO.md` (fila T-001.3), esta nota.

**Qué hice:**
- `SelfInvoiceView.timeZone: TimeZone` en `data/types.ts`.
- Supabase: `toTimeZone(valor, dónde)` en `mappers.ts` valida con `isClinicTimeZone`; si falla, usa
  `DEFAULT_TIME_ZONE` y deja `console.warn` con solo el nombre de la tabla o función (ni el valor, ni
  datos del consultorio o del paciente). `toClinic` lee `time_zone` (ya venía en `clinics(*)`).
  `toPublicClinic` arma `clinic` de `public_doctor` y `booking_view` (antes se pasaba el JSON tal
  cual). `getSelfInvoiceView` lee `clinic_time_zone`.
- Mock: `Clinic`, `PublicDoctor.clinic` (todos los médicos del directorio), `BookingView.clinic` y
  `SelfInvoiceView` con `DEMO_TIME_ZONE` (`"UTC"`). `listBusyTimes` recorre días en esa zona.
- `repository.ts`: `findPracticeContext` envuelto en `cache()` de React; `getPracticeContext` lo usa.
  Una sola consulta por petición aunque el layout, la página y los cargadores lo pidan. Ninguna server
  action lee el contexto antes de modificar el consultorio, así que no hay lecturas viejas en caché.
- Reserva demo: `addDays` y `availableDays` con `doctor.clinic.timeZone`. La rama en vivo no cambia:
  la regla la valida `book_appointment` con `at time zone`.
- Importar `.ics`: la zona y el `doctor.id` salen de `findPracticeContext()` (misma consulta con RLS
  que antes); `parseIcs` recibe `timeZone` y la ventana usa días de calendario de esa zona.
- Onboarding: `create_my_practice` recibe `p_time_zone: timeZoneForCity(city)`. Ajustes:
  `updateProfile` guarda `time_zone: timeZoneForCity(city)` en el mismo `update` que la ciudad.
  En los dos, la ciudad ya se valida contra el catálogo antes (`isKnownCity`).
- `sample-rows.ts`: `timeZone` es entrada obligatoria; cada fecha se mueve por semanas completas y
  su hora de reloj en `DEMO_TIME_ZONE` se convierte con `wallClock` + `fromWallClock` a la zona del
  consultorio (conserva segundos y milisegundos). Quitado `APP_CONFIG.utcOffsetMinutes`.
- **Fuera de la lista del encargo:** `src/features/onboarding/sample-data.ts` (server action que llama
  a `buildSampleRows`) tuvo que pasar la zona: lee `clinics(time_zone)` junto con el médico y la
  valida con `isClinicTimeZone` (si no, `DEFAULT_TIME_ZONE`). No es de `frontend` (no es `.tsx` ni
  `get-*-data.ts`); el revisor debe saber que cambió.

**Cómo lo verifiqué:**
- `npx tsc --noEmit`: 0 errores en mis archivos y en `src/` completo. Quedan 8 errores, todos en
  `tests/domain/availability.test.ts` (de `qa`, en curso: `timeZone: string` en lugar de `TimeZone`).
- `npx eslint src/lib/data src/features/*/actions.ts src/features/onboarding/sample-*.ts`: limpio.
- `npm test`: 221 pruebas en verde (en una corrida intermedia fallaron 2 de `availability.test.ts`
  mientras `qa` lo escribía; en la siguiente ya pasaban; no dependen de mis archivos).
- Script temporal de Vitest (fuera del repo, borrado): `timeZoneForCity("Tijuana, B.C.")` →
  `America/Tijuana`; `toClinic` con `America/Tijuana` la conserva; `Europe/Madrid` y ausente → Monterrey
  con aviso que no incluye el valor; todos los médicos demo con `"UTC"`; para cada médico del directorio
  demo, los ocupados con `addDays(..., "UTC")` son idénticos a los de antes (24 h) y **cada horario**
  ofrecido en 30 días (más de 100) lo acepta la validación de la acción y cae dentro del horario en
  reloj UTC, como antes; `buildSampleRows` en Tijuana (julio, con verano) da la misma hora de reloj
  local que en UTC para todas las citas.
- No corrí `npm run build` completo: depende del cierre de T-001.4 y de las pruebas de `qa`.
- Sin Supabase real: el `update` de `time_zone` en Ajustes lo frena el `check` de T-001.1 si la zona
  no está permitida; `timeZoneForCity` solo devuelve zonas de la lista.

**Pendiente / riesgos:**
- **Orden para el dueño del producto:** aplicar `20261205000000_clinic_time_zone.sql` (T-001.1) en el
  mismo despliegue que este código. Si el código sale antes, `create_my_practice` con `p_time_zone`
  falla (firma vieja) y `self_invoice_context` no trae la zona (cae a Monterrey con aviso).
- `demoBusySlots` sigue sumando horas exactas al inicio del día: correcto solo porque todo el
  directorio demo usa `"UTC"`. Si algún médico demo cambia de zona, hay que pasarlo a `atClockTime`.
- `importIcs` ahora hace también la consulta de tipos de consulta (viene en el contexto); costo menor.

**Solicitudes a otros agentes:**
- `qa`: `tests/domain/availability.test.ts` no compila con `tsc` (`timeZone` tipado como `string`;
  usar `TimeZone` o `as const`). Sumar pruebas de `toTimeZone`/`toPublicClinic` y de `buildSampleRows`
  con una zona con verano (los casos de arriba sirven).
- `frontend`: ninguna; `PracticeContext.clinic.timeZone`, `PublicDoctor.clinic.timeZone`,
  `BookingView.clinic.timeZone` y `SelfInvoiceView.timeZone` ya llegan en los dos modos.
- `seguridad`: el aviso del log no incluye datos; `importIcs` ahora obtiene el médico vía
  `getPracticeContext` (misma RLS).

**Preguntas para el dueño del producto:** ninguna nueva.
