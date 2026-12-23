# T-033.4 · Revisión del arnés en vivo · backend-supabase

**Estado:** aprobado con un ajuste menor. Sin migración nueva; sin cambios en `src/` ni `supabase/`.
No corrí `test:e2e:live` (la pila estaba en uso por otro agente): la corrida en vivo de confirmación queda pendiente.

## Cambio
- `scripts/live-stack.mjs`: PostgREST con los valores de fábrica de Supabase que faltaban:
  `PGRST_DB_EXTRA_SEARCH_PATH="public, extensions"` y `PGRST_DB_MAX_ROWS=1000` (comprobados con
  `postgrest --dump-config` v12.2.3). No cambia ningún caso actual. Así no aparecen diferencias si mañana una
  consulta devuelve muchas filas.

## Revisado y correcto
- **`e2e/live/seed.sql`**: `authenticator` es `login noinherit`, sin superusuario y solo con `anon` y
  `authenticated` (Supabase además le da `service_role`; aquí no hace falta y es más estrecho). Entra sin
  contraseña solo por el socket de la base temporal, que no escucha en TCP. Datos ficticios; el horario solo
  cambia médicos de prueba publicados. `supabase-stub.sql` no se toca.
- **Equivalencia con Supabase en estas rutas**: misma familia de PostgREST (v12); JWT HS256 con `role: anon`
  → `set role anon`; `request.jwt.claims` lo deja PostgREST y `auth.uid()` del stub lo lee igual que en Supabase.
  v12 aplica los ajustes por rol (`statement_timeout` de 20261214): lo confirma el arranque, que pide
  "role settings". Ninguna migración lee `request.headers`; `medicos.access_origin` lo fijan las propias
  funciones. Los errores (`raise exception '<código>'`, `detail` con segundos) llegan a la app en el mismo
  cuerpo `{code, message, details, hint}`: la puerta de enlace de Supabase no lo cambia.
  Diferencia conocida y aceptable: el proxy no exige `apikey` ni traduce llaves `sb_publishable_…` (eso lo hace la
  puerta de enlace de Supabase); la app manda una llave JWT de tipo anon.
- **`tests/db/pg-temp.ts`**: mismo flujo que el `global-setup` anterior (stub → migraciones ordenadas →
  datos ficticios; `MEDICOS_MIGRATIONS_DIR`; omitir o fallar con `MEDICOS_REQUIRE_DB`). `npm run test:db`:
  **938 pasadas** (14 archivos), igual que antes.
- **Pregunta del arquitecto**: `privacy_notice_versions` no tiene `check` ni disparador. Los disparadores
  de solo agregar son de `privacy_consents`. Retirar y restaurar por SQL no choca con nada.
- **Escrituras del dueño en las specs** (Supabase real: el dueño las haría desde el editor SQL):
  - Rotar el secreto: hace lo mismo que describe 20261209 y no hace falta restaurarlo (cada página pide marca nueva).
  - Contadores: `on conflict` sobre la llave primaria, valores que pasan el `check (hits > 0)` y alcances
    permitidos; se borran en `finally`. El intento rechazado no suma porque la excepción revierte el `take`.
  - Tope por celular: las citas directas cumplen el filtro de la función (`marketplace`, pendientes y
    futuras, mismo teléfono) y quedan a 21-23 días, fuera de los horarios de la semana siguiente.

## Para `qa`/`frontend` (specs, no las toqué)
1. Aviso: `retire("null")` repone `null` y no el valor anterior. Hoy da igual, porque la versión vigente tiene
   `null`. Sería más robusto leer `retired_at` antes y reponerlo, y pasar el valor como parámetro en lugar de
   interpolarlo en el SQL (hoy solo recibe constantes).
2. Cupo del médico: las reservas con éxito de las pruebas anteriores suman al contador `booking_doctor` (20/h).
   Hoy son unas 5. Si crecen los casos, conviene borrar ese contador al inicio de cada prueba que reserva.
3. Los datos de cada prueba (celular único) no se borran. Vale porque la base se crea en cada corrida, pero
   `--repeat-each` rompería los conteos.

## Orden de migraciones para el dueño
Ninguna.

## Para `seguridad` (T-033.6)
Revisar los candados y la descarga fijada, como estaba previsto. Esta revisión no expone nada nuevo al público.
