# T-003 · Registro de consentimiento para datos de salud · backend-supabase

## T-003.1 · Migración `privacy_consents`

**Estado:** hecha (en revisión)
**Archivos cambiados:** `supabase/migrations/20261210000000_privacy_consents.sql` (nuevo),
`docs/equipo/TABLERO.md`, esta nota.

**Qué hice:** escribí la migración según el contrato SQL de `entregas/T-003-arquitecto.md` y el ADR 005, en
el orden pedido: tablas `privacy_notice_versions` (filas `legacy` y `2026-12`) y `privacy_consents`
(append-only, sin llaves foráneas salvo `notice_version`, con los dos `check` cruzados) → funciones de
política (`privacy_consent_policy` = `per_booking`), versión aceptada, `privacy_consent_needs_new`,
retención y rechazo → triggers de protección → backfill `legacy` con comprobación de conteo y `drop column
patients.privacy_consent_at` → `access_log` (`check` con `consent`, `access_log_write` con
`privacy_consents → consent`, trigger nuevo) → `book_appointment` de 11 parámetros (se borra la de 10) →
`purge_privacy_consents` y `pg_cron` condicional (03:30 UTC) → permisos y RLS.
`book_appointment` parte de `20261209000000`: solo cambian los cinco puntos del contrato; marca,
validación, rejilla, topes y candado quedan idénticos.

**Cómo lo verifiqué:**

- `MEDICOS_REQUIRE_DB=1 npm run test:db` (Postgres 16 local, mismo arnés que la CI): **todas las migraciones
  aplican limpias**. Resultado: 156 fallidas / 331 en verde, todas las fallidas porque `bookingArgs`
  (`tests/db/helpers.ts`) todavía llama la firma de 10 parámetros (la ajusta qa en T-003.6).
- Para aislar el resto, corrí la misma suite en una **copia temporal** del repositorio (fuera de él) con
  `bookingArgs` pasando `'2026-12'` como parámetro 11: **481 en verde, 6 fallidas, todas esperadas**:
  - `access-log` · "la reserva de un paciente nuevo registra paciente y cita…": ahora hay una tercera línea
    `create consent` (`public_booking`), que es lo que pide el contrato (caso 1 de qa).
  - `access-log` · "la reserva de un paciente existente solo crea la cita…": lee y escribe
    `patients.privacy_consent_at` (columna borrada); además ahora hay una línea `create consent`.
  - `access-log` · "la función pública book_appointment(… 10 tipos) sigue ejecutable…": firma de 10.
  - `booking-guards` · "solo existe book_appointment de 10 parámetros": ahora son 11.
  - `booking-guards` · "book_appointment es security definer…": busca la firma de 10.
  - `public-booking` · "la reserva crea al paciente con su consentimiento…": lee
    `patients.privacy_consent_at`.
- Prueba de humo temporal (en la misma copia, no está en el repositorio), **5/5 en verde**: paciente nuevo y
  existente con `per_booking` (un evento por reserva, ligado a la cita, `unverified`, `recorded_by` nulo, y
  `create consent` en la bitácora con origen `public_booking`); `reuse_previous` no agrega evento con el
  último `granted` de la misma versión; política desconocida → `invalid_consent_policy`; versión `null`,
  `''`, `legacy`, inexistente, texto libre y retirada → `notice_version_invalid`, y con `retired_at` futuro
  pasa; consentimiento falso con versión inválida → `consent_required`; `update`/`truncate` →
  `privacy_consents_append_only`, `delete` reciente → `privacy_consents_retention`; `check`s cruzados;
  permisos de `anon`, `authenticated` (solo lo suyo) y `service_role` (solo lee); purga (borra el vencido
  con evento posterior y el vencido sin paciente; conserva el último vencido de un paciente vivo y el
  reciente).
- **Backfill manual:** Postgres temporal; stub + migraciones hasta `20261209000000` + `tests/db/seed.sql`;
  tres pacientes ficticios del médico A (dos con `privacy_consent_at`, uno sin ella); conteo de
  `access_log` antes (17 líneas); aplicar `20261210000000`. Resultado: **2 eventos** `granted` / `legacy` /
  `online_booking` / `unverified`, cada uno con `occurred_at` = la fecha que tenía el paciente,
  `appointment_id` y `recorded_by` nulos; el paciente sin fecha no tiene evento; **0 líneas nuevas** en
  `access_log`; la columna `patients.privacy_consent_at` **ya no existe**; `book_appointment` solo con 11
  parámetros. Nombre del `check` de `access_log.entity` comprobado en el catálogo:
  `access_log_entity_check`.
- No toqué `src/` ni `tests/`; `tsc`, `lint` y `build` se corren con T-003.3 (la action cambia con la
  firma).

**Decisiones de detalle dentro del contrato:**

- `privacy_consent_needs_new` valida la política **antes** de mirar si el paciente es nuevo: un valor
  desconocido falla también con paciente nuevo (falla cerrada; el ADR lista "paciente nuevo → true" primero,
  pero así ninguna reserva pasa con una política rota). `p_patient_is_new` nulo cuenta como nuevo.
- `privacy_notice_versions` lleva un `check` extra: `published_at` solo puede ser nulo en `legacy` (lo dice
  el ADR §1 como nota de la columna).
- `privacy_consent_retention()` conserva `execute` para `service_role` (igual que `access_log_retention`,
  "sin execute para la app"); las demás funciones internas y las de rechazo lo revocan también a
  `service_role`.
- La comprobación del backfill compara tres cuentas (filas insertadas, eventos `legacy` y pacientes con
  fecha); si no cuadran, `raise exception` y se revierte toda la migración.

**Pendiente / riesgos:**

- **Despliegue:** migración y app en el mismo despliegue (firma de 11). Entre una y otra, las reservas
  fallan.
- La columna borrada no se puede recuperar salvo recreándola desde los eventos `legacy`.
- `pg_cron`: si no está activo al aplicar, la purga no queda programada. Para programarla después, como
  dueño: `select cron.schedule('purge-privacy-consents', '30 3 * * *', 'select public.purge_privacy_consents()');`
  (las primeras filas vencen en 2031).

**Migraciones que debe correr el dueño del producto, en orden:** todas las anteriores que falten y luego
`20261210000000_privacy_consents.sql`, **en el mismo despliegue** que la app de T-003 (cuando T-003.3 y
T-003.5 estén aprobadas).

**Solicitudes a otros agentes:**

- `qa` (T-003.6): ajustar `bookingArgs` (parámetro 11) y las 6 pruebas listadas arriba.
- `seguridad` (T-003.7): revisar la migración (toca consentimiento y la reserva pública).

**Preguntas para el dueño del producto:** las del plan del arquitecto (política, verificación, plazo de
conservación); ninguna nueva.
