# T-021 · Columnas editables de `doctors` y `clinics` · backend-supabase

**Estado:** hecha (pendiente de revisión de `seguridad`, pruebas de `qa` y aplicar la migración)

**Archivos cambiados:**
- `supabase/migrations/20261206000000_restrict_doctor_clinic_updates.sql` (nueva)
- `docs/equipo/TABLERO.md` (fila T-021)

**Qué hice:**
- Limitar columnas editables: `doctors` y `clinics` pasan de `update` sobre toda la tabla a
  `update` por columna para `authenticated`, solo con las columnas que escribe la app
  (`settings/actions.ts` y `settings/website-actions.ts`). `anon` y `authenticated` ya no tienen
  `insert`, `delete`, `truncate`, `references` ni `trigger` en esas dos tablas (el alta va por
  `create_my_practice`). La lectura (`select`) no cambia.
- Trigger `doctors_lock_identity` (`before update`, security invoker, `search_path` vacío,
  `execute` revocado de `public`, `anon` y `authenticated`): rechaza cambios a `id`, `user_id` y
  `clinic_id` con el error `doctor_identity_immutable`, aunque un grant futuro reabra esas columnas.
  Aplica a todos los roles; si algún día hay que mover un médico de consultorio, se hace en una
  migración que lo contemple.
- `with check` explícito: la política `clinic: el médico edita su consultorio` se recrea con
  `with check` igual al `using`.
- Revisé las funciones `security definer` y el trigger de slug: ninguna actualiza `id`, `user_id`
  ni `clinic_id` de `doctors` (`create_my_practice` inserta; `doctors_default_slug` es `before insert`;
  `book_appointment` y `cancel_booking` no escriben en `doctors` ni `clinics`).

**Columnas editables (la regla que `qa` debe probar en T-005):**

| Tabla | `authenticated` puede actualizar | No puede actualizar |
|---|---|---|
| `doctors` | `title`, `full_name`, `specialty`, `phone`, `billing_legal_name`, `billing_rfc`, `billing_tax_regime`, `billing_postal_code`, `license_number`, `billing_address`, `slug`, `bio`, `schedule`, `booking_notice_minutes`, `booking_horizon_days`, `published` | `id`, `user_id`, `clinic_id`, `email`, `created_at` |
| `clinics` | `name`, `city`, `time_zone`, `address` | `id`, `created_at` |

`anon`: nada en ninguna de las dos. `insert`/`delete` directos: nadie de la app (solo por
`create_my_practice`). `doctors.email` no lo edita la app: viene de la cuenta al dar de alta.

**Cómo lo verifiqué:**
- Postgres 16 local temporal con stub de Supabase (roles `anon`/`authenticated`, `auth.users`,
  `auth.uid()`, privilegios por defecto como Supabase). Las 5 migraciones aplican limpias. Borrado al terminar.
- Dos consultorios ficticios creados con `create_my_practice`. Como médico A:
  - Los `update` de Ajustes › Perfil y Sitio web (incluido publicar) funcionan; un slug repetido
    sigue dando `23505` (la app lo traduce a "Esa dirección ya la usa otro médico").
  - Cambiar `clinic_id`, `user_id`, `id`, `email`, `created_at` de `doctors` o `id`/`created_at` de
    `clinics` → `permission denied`; `insert`/`delete`/`truncate` en ambas → `permission denied`.
  - Editar el médico o el consultorio de B → 0 filas.
  - Con un grant temporal de `clinic_id`/`user_id`, el trigger rechaza el cambio; con un grant temporal
    de `clinics.id`, el `with check` lo rechaza.
- `book_appointment` (anon) reserva en el médico publicado y `cancel_booking` cancela.
- `npx tsc --noEmit` sin errores; `npm run lint` sin avisos; `npm test` 280/280.
- No corrí `npm run build` (sin cambios en TypeScript).

**Pendiente / riesgos:**
- **Para el dueño del producto:** aplicar `20261206000000_restrict_doctor_clinic_updates.sql` después
  de las cuatro anteriores (en orden de fecha). No requiere cambio de código ni de despliegue.
- Si la app empieza a escribir otra columna de `doctors` o `clinics`, hace falta una migración que la
  agregue al grant; si no, el guardado falla con `permission denied` (aparece en el log del servidor).

**Solicitudes a otros agentes:**
- `qa`: en T-005, probar la tabla de columnas de arriba (permitidas y no permitidas), el error
  `doctor_identity_immutable` y que un médico no puede editar el consultorio de otro.
- `seguridad`: revisar la migración (toca permisos de tablas con datos del médico).

**Preguntas para el dueño del producto:** ninguna.
