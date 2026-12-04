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
