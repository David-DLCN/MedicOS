# T-001 · Zona horaria IANA por consultorio (y configuración de pruebas de T-004) · seguridad

**Estado:** hecha. Veredicto: **aprobado con observaciones** (ninguna bloquea T-001).
**Archivos cambiados:** esta nota.

**Qué revisé:**
- `supabase/migrations/20261205000000_clinic_time_zone.sql`: las cuatro funciones `security definer`
  recreadas (`public_doctor`, `booking_view`, `self_invoice_context`, `create_my_practice`) conservan
  `search_path = public` y los mismos permisos que en las migraciones originales. Las funciones
  públicas solo agregan la zona horaria del consultorio, que no es dato personal y ya se deduce de la
  ciudad publicada. `create_my_practice` valida `p_time_zone` contra la lista permitida y el `check`
  `clinics_time_zone_allowed` protege la columna en cualquier escritura.
- Capa de datos: el aviso de log de `toTimeZone` solo nombra la tabla o función; no incluye valores
  ni datos del consultorio o del paciente. `cache()` de React en `findPracticeContext` memoriza por
  petición: no comparte contexto entre usuarios ni entre peticiones.
- Server actions: la zona siempre sale del servidor (`timeZoneForCity` sobre una ciudad ya validada
  contra el catálogo, o la base de datos). Ningún formulario manda la zona. La reserva en vivo sigue
  validándose en `book_appointment`; la demo repite la validación en la acción.
- Importación `.ics`: ahora identifica al médico antes de leer el archivo (mejora menor).
- Páginas públicas (`medicos/[slug]`, `agendar`, `cita/[token]`, `facturar/[token]`): lo único nuevo
  es la zona para mostrar horas.
- `vitest.config.ts`: sin secretos ni variables de entorno; la cobertura se escribe dentro de
  `node_modules/.cache`. Las pruebas usan datos ficticios (RFC genéricos del SAT).

**Cómo lo verifiqué:** lectura del diff contra `main` y de los cambios sin commit; comparación línea
a línea con `20261115000000_initial_schema.sql` y `20261201000000_online_booking.sql`;
`npm audit --omit=dev` y `npm audit` en la rama y sobre el `package-lock.json` de `main`.

**Pendiente / riesgos:**
- Dependencias de desarrollo: la serie 3 de Vitest arrastra avisos públicos de severidad alta y
  crítica (Vitest, `@vitest/mocker`, `tinypool`). Solo afectan al entorno de pruebas, no a lo que se
  despliega, pero conviene cerrarlos antes de llevar las pruebas a CI (T-006). Vitest 4.1.12 los
  corrige y admite `@types/node` 20.
- Producción (`npm audit --omit=dev`): sin cambios respecto a `main`; persiste el aviso de PostCSS
  dentro de Next. Se atiende aparte (actualización de Next o `overrides`).
- Endurecimiento de permisos de edición en `doctors` y `clinics` (columnas editables y `with check`
  explícito), como defensa en profundidad. Es anterior a T-001 y no lo agrava; va en una tarea nueva.

**Solicitudes a otros agentes:**
- `qa`: subir `vitest` y `@vitest/coverage-v8` a 4.1.12 (o posterior sin avisos), correr `npm test`
  y `npm audit`; corregir en la nota de T-004 el motivo de la serie 3.
- `backend-supabase` (tarea nueva, P1): migración que limite las columnas que el médico puede editar
  en `doctors` y `clinics` y agregue `with check` explícito a la política de edición de `clinics`.
  Detalle entregado al líder técnico.
- Líder técnico: `npm audit fix` (sin cambios mayores) para los avisos de desarrollo que lo admiten;
  decidir cómo atender el aviso de PostCSS en Next.

**Preguntas para el dueño del producto:** ninguna. Mostrar la zona horaria del consultorio no
añade datos personales; esto no es asesoría legal.
