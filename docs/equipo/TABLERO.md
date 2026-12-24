# Tablero de tareas

Estados: `pendiente` · `en curso` · `bloqueada` · `en revisión` · `hecha`.
Prioridad: **P0** bloquea el lanzamiento público · **P1** antes de cobrar · **P2** después.
El agente que toma una tarea cambia su estado aquí; el líder técnico la marca `hecha`.

> **Esperando al dueño del producto (T-003 está hecha, pero su política es provisional; con su abogado):** (1) si un paciente existente que vuelve a
> reservar reutiliza su consentimiento anterior o registra uno nuevo en cada reserva; (2) si vale un
> consentimiento en línea sin verificar que lo da el titular. Mientras no responda queda la opción
> conservadora: **un consentimiento por reserva** (`privacy_consent_policy()` = `per_booking`, ADR 005 §3),
> siempre "sin verificar" hasta T-029. Cambiarla es una migración de una línea. Preguntas completas en
> `entregas/T-003-arquitecto.md`.
>
> **T-031 (fase A hecha el 2026-12-18; fase B en espera de las preguntas 3 y 5):** el dueño autorizó por
> escrito el 2026-12-18 hacer la fase A sin esperar las preguntas 3 y 5 (pregunta (h)). Políticas provisionales activas: (a) si una reserva en línea posterior
> restablece una revocación hecha en el consultorio, provisional **no, solo un consentimiento en el
> consultorio** (`privacy_consent_restore_policy()` = `in_clinic`); (b) quién revoca o consiente por un menor
> o representado y si se registra, provisional **no se registra quién** (el médico anota lo que le piden en
> persona); (c) si revocar borra los registros anteriores, provisional **no** (`privacy_consent_revocation_erases()`
> = `false`). Siguen abiertas las preguntas **3** (¿la casilla en línea basta como consentimiento expreso de
> datos de salud?) y **5** (menores y representantes) de T-003, con sus opciones en el ADR 006 §8.
> (h) adelantar la fase A: **respondida, sí** (2026-12-18).
> De la revisión de seguridad: (d) qué deja de pasar al revocar y si se puede revocar solo una finalidad,
> provisional **solo se registra y se muestra** (ADR 006 §10); (e) si acepta lanzar la fase A sabiendo que
> una revocación no se deshace desde el panel hasta la fase B (mientras tanto, corrección por migración del
> dueño de la base); (f) si quiere un aviso en el panel cuando otra ficha de la misma persona tiene una
> revocación vigente (tarea aparte); (g) si se elige 3B, si condiciona solo crear datos clínicos o también
> leer el expediente. Preguntas completas en `entregas/T-031-arquitecto.md`.

## Fase 1 · Cerrar la puerta (días 1–30)

| ID | Tarea | Dueño | Apoyo | Depende de | Prioridad | Estado |
|---|---|---|---|---|---|---|
| T-001 | Zona horaria IANA por consultorio (Monterrey, Hermosillo, Chihuahua, Tijuana, Juárez) en lugar del desfase fijo. Plan: ADR 001 y `entregas/T-001-arquitecto.md` | dominio | backend-supabase, frontend | — | P0 | hecha |
| T-001.1 | Migración: `check` de zonas permitidas, zona en funciones públicas y en `create_my_practice` | backend-supabase | seguridad | — | P0 | hecha |
| T-001.2 | `time-zones.ts`, nueva API de `dates.ts`, `format.ts`, `ics.ts` y dominio con zona explícita | dominio | qa | — | P0 | hecha |
| T-001.3 | Fuentes de datos, tipos y server actions con `timeZone` | backend-supabase | — | T-001.1, T-001.2 | P0 | hecha |
| T-001.4 | Páginas, componentes y cargadores con `timeZone` | frontend | — | T-001.2 | P0 | hecha |
| T-001.5 | Pruebas de fechas en horario de verano (las de la migración SQL pasan a T-005) | qa | dominio | T-004, T-001.2 a T-001.4 | P0 | hecha |
| T-002 | Endurecer la reserva pública contra abuso sin servicios de terceros: límites, validación estricta, marca de tiempo firmada, campo trampa y punto de extensión para captcha y verificación (estos dos en T-028 y T-029). Plan: ADR 004 y `entregas/T-002-arquitecto.md` | backend-supabase | dominio, integraciones, frontend, qa, seguridad | — | P0 | hecha |
| T-002.1 | Migración `booking_abuse_guards`: secreto y marca del formulario (HMAC con `sha256`), `book_appointment` con `p_form_stamp`, validación estricta y rejilla de horarios, topes por correo y recientes por teléfono, alcances `booking_doctor`/`booking_doctor_day` en `link_rate_limit`, purga a 2 días | backend-supabase | seguridad | — | P0 | hecha |
| T-002.2 | `src/lib/domain/booking-input.ts`: `parseBookingInput`, normalización y reglas de nombre, correo y celular, `BOOKING_LIMITS` | dominio | qa | — | P0 | hecha |
| T-002.3 | `src/lib/integrations/booking-guards.ts`: `HumanCheck` y `PhoneVerifier` con adaptadores no-op; doc en `docs/integraciones/` | integraciones | — | — | P0 | hecha |
| T-002.4 | `getBookingFormStamp` en `DataSource` (Supabase y demo); `bookAppointment` con campo trampa, `parseBookingInput`, guardas y mensajes nuevos | backend-supabase | — | T-002.1 a T-002.3 | P0 | hecha |
| T-002.5 | Página `agendar` y `booking-form.tsx`: marca en campo oculto y campo trampa accesible | frontend | — | T-002.4 | P0 | hecha |
| T-002.6 | Pruebas de la reserva endurecida (`test:db`, dominio, demo) y ajuste de `bookingArgs` | qa | backend-supabase | T-002.1 (T-002.2 y T-002.4 para las unitarias) | P0 | hecha |
| T-002.7 | Revisión de seguridad de T-002 | seguridad | — | T-002.1 a T-002.6 | P0 | hecha |
| T-002.8 | Docs con el ADR 004 (después del commit) | arquitecto | — | T-002.7 | P1 | hecha |
| T-003 | Registro de consentimiento expreso para datos de salud (quién, cuándo, versión del aviso, canal, verificación). Plan: ADR 005 y `entregas/T-003-arquitecto.md`. **La política final espera al dueño** (ver nota arriba): queda la opción conservadora `per_booking`, provisional | backend-supabase | dominio, seguridad, frontend, qa | T-002 | P0 | hecha |
| T-003.1 | Migración `privacy_consents`: tablas `privacy_notice_versions` y `privacy_consents` (append-only, RLS), `privacy_consent_policy()` = `per_booking`, `book_appointment` con `p_privacy_notice_version` (11 parámetros), entidad `consent` en la bitácora, backfill `legacy` y borrado de `patients.privacy_consent_at`, retención y purga | backend-supabase | seguridad | — | P0 | hecha |
| T-003.2 | `src/lib/domain/privacy.ts` (`PRIVACY_NOTICE_VERSION`, tipos, `currentConsent`, `noticeVersionLabel`); `consent` en `ActivityEntity` y `ViewableEntity` explícito | dominio | qa | — | P0 | hecha |
| T-003.3 | `listConsentsForPatient` en `DataSource` (Supabase y demo), versión en la reserva, error `notice_version_invalid`, consentimientos en la bitácora de la demo | backend-supabase | — | T-003.1, T-003.2 | P0 | hecha |
| T-003.4 | Aviso de privacidad con versión y registro del consentimiento; propuesta de texto de la casilla (borrador para el abogado) | seguridad | — | T-003.2 | P0 | hecha |
| T-003.5 | Tarjeta "Privacidad" en la ficha, etiquetas de actividad, casilla y "Actualizar y reintentar" en la reserva | frontend | — | T-003.2 a T-003.4 | P0 | hecha |
| T-003.6 | Pruebas del consentimiento (`test:db`, dominio, demo, errores) y ajuste de `bookingArgs` | qa | backend-supabase | T-003.1 (T-003.2 y T-003.3 para las unitarias) | P0 | hecha |
| T-003.7 | Revisión de seguridad de T-003. Aprobada con cambios (ver `entregas/T-003-seguridad.md`, parte 2) | seguridad | — | T-003.1 a T-003.6 | P0 | hecha |
| T-003.8 | Docs con el ADR 005 (después del commit) | arquitecto | — | T-003.7 | P1 | hecha |
| T-004 | Configurar Vitest y cubrir `src/lib/domain` | qa | dominio | — | P0 | hecha |
| T-005 | Pruebas de RLS con dos consultorios contra Supabase local, y de la migración de zona horaria (`book_appointment` en Tijuana, `check` de zonas) | qa | backend-supabase | T-004 | P0 | hecha |
| T-006 | GitHub Actions: tsc, lint, build y pruebas (unitarias y de base de datos) en cada push y PR (`.github/workflows/ci.yml`, primera corrida en verde) | qa | — | T-004 | P0 | hecha |
| T-007 | Encabezados de seguridad (CSP, HSTS, frame-ancestors, Referrer-Policy) | seguridad | frontend | — | P0 | hecha |
| T-008 | Monitoreo de errores | seguridad | — | Cuenta de Sentry (dueño del producto) | P0 | bloqueada |
| T-009 | Bitácora de acceso a pacientes y expedientes (lecturas y cambios, 5 años, Ajustes › Actividad). Plan: ADR 002 y `entregas/T-009-arquitecto.md` | backend-supabase | seguridad | — | P0 | hecha |
| T-009.1 | Migración `access_log`: tabla append-only con RLS, triggers en pacientes/citas/cobros/facturas, `record_view`, funciones públicas `volatile` con registro, purga de 5 años | backend-supabase | seguridad | — | P0 | hecha |
| T-009.2 | `src/lib/domain/activity.ts`: tipos y `queryActivity` puro | dominio | qa | — | P0 | hecha |
| T-009.3 | `DataSource`: `listActivity` y `recordView` (Supabase y demo con bitácora ficticia) | backend-supabase | — | T-009.1, T-009.2 | P0 | hecha |
| T-009.4 | Pantalla Ajustes › Actividad y `recordView` en ficha, detalle de cita y recibo | frontend | — | T-009.2, T-009.3 | P0 | hecha |
| T-009.5 | Pruebas de la bitácora (`test:db`, dominio y demo) | qa | backend-supabase | T-009.1, T-009.2 (T-009.3 para la demo) | P0 | hecha |
| T-009.6 | Revisión de seguridad de T-009 y frase en el aviso de privacidad | seguridad | — | T-009.1 a T-009.5 | P0 | hecha |
| T-009.7 | README y docs con la bitácora (después del commit) | arquitecto | — | T-009.6 | P1 | hecha |
| T-010 | Prueba de punta a punta del flujo de reserva con Playwright; que falle ante cualquier violación de CSP. Plan: `entregas/T-010-arquitecto.md` | qa | frontend | T-004 | P1 | hecha |
| T-010.1 | `@playwright/test` 1.63.0, `playwright.config.ts` (escritorio y 390 px, servidor de producción en modo demo), detector de CSP en `e2e/fixtures.ts`, script `test:e2e` | qa | — | — | P1 | hecha |
| T-010.2 | `e2e/booking.spec.ts` (flujo feliz, campo trampa, datos inválidos, aviso sin marcar, sin scroll horizontal) y `e2e/csp.spec.ts` (nonce, canario) | qa | — | T-010.1 | P1 | hecha |
| T-010.3 | Ajustes de UI para selectores por rol (no hizo falta) | frontend | — | — | P1 | hecha |
| T-010.4 | Paso de Playwright en CI con reporte como artefacto si falla | qa | — | T-010.2 | P1 | hecha |
| T-010.5 | Revisión de seguridad (aprobada con cambios, aplicados) y revisión final | seguridad | revisor | T-010.4 | P1 | hecha |
| T-010.6 | Error encontrado por T-010: la reserva demo no avanzaba (ids de tipos de consulta no uuid); ids uuid deterministas en `mock/directory.ts` | backend-supabase | qa | — | P1 | hecha |
| T-011 | Actualizar `README.md` a la arquitectura actual (detalle en `docs/arquitectura.md`) | arquitecto | — | — | P1 | hecha |
| T-021 | Limitar las columnas que el médico puede editar en `doctors` y `clinics` (permisos por columna y `with check` explícito); cubrirlo en T-005 | backend-supabase | seguridad, qa | — | P0 | hecha |
| T-022 | Pruebas de `buildSampleRows`, `toTimeZone`/`toPublicClinic` (mappers) y `formatDate`/`formatTime` con zona; usar `isUuid` en `activity-params.ts` y mover un comentario en `booking/actions.ts` (revisión de T-026) | qa | backend-supabase | — | P1 | pendiente |
| T-023 | Endurecer tokens públicos y coherencia de paciente entre cita, cobro y factura; cerrar una función interna (hallazgos menores de seguridad en T-021); cupo propio para cancelar desde el enlace (revisión de T-026) | backend-supabase | seguridad, qa | — | P2 | pendiente |
| T-024 | Exportar la bitácora de acceso de un consultorio (para auditoría) | backend-supabase | frontend, seguridad | T-009 | P2 | pendiente |
| T-025 | Decidir qué pasa con la bitácora y el expediente al cerrar la cuenta de un médico (exportación previa) | arquitecto | seguridad | T-009 | P2 | pendiente |
| T-026 | Límites de frecuencia en las páginas de enlaces públicos (cita, calendario de la cita y autofactura). Plan: ADR 003 y `entregas/T-026-arquitecto.md` | backend-supabase | seguridad | — | P1 | hecha |
| T-026.1 | Migración `link_rate_limit`: tabla de contadores por token, `link_rate_limit_take`, purga perezosa, límite en `booking_view`/`self_invoice_context`/`cancel_booking`, ventana de duplicados de enlaces a 60 min | backend-supabase | seguridad | — | P1 | hecha |
| T-026.2 | `PublicLinkResult` en `DataSource` (Supabase y demo), `rateLimitSeconds` y mensaje en `cancelBooking` | backend-supabase | — | T-026.1 | P1 | hecha |
| T-026.3 | Aviso "enlace pausado" en `/cita/[token]` y `/facturar/[token]`; 429 con `Retry-After` en el `.ics` | frontend | — | T-026.2 | P1 | hecha |
| T-026.4 | Pruebas del límite (`test:db`, concurrencia, permisos, ventana de 60 min) y del helper | qa | backend-supabase | T-026.1 (T-026.2 para las unitarias) | P1 | hecha |
| T-026.5 | Revisión de seguridad de T-026 | seguridad | — | T-026.1 a T-026.4 | P1 | hecha |
| T-026.6 | Docs con el ADR 003 (después del commit y de T-011) | arquitecto | — | T-026.5, T-011 | P2 | hecha |
| T-027 | Protección en el borde contra peticiones masivas a la API pública (reglas de la plataforma de hosting y de Supabase, tiempos máximos de consulta). Hosting: Vercel (dueño, 2026-12-21). Plan: ADR 007 y `entregas/T-027-arquitecto.md` | seguridad | arquitecto | Plan de Vercel y región de Supabase (dueño) solo para T-027.5 y T-027.6 | P1 | hecha (código y T-027.5; T-027.6 espera al dueño) |
| T-027.1 | Migración `20261214000000_role_statement_timeouts.sql` (`anon` 3 s, `authenticated` 8 s, recarga de PostgREST); medir las funciones legítimas bajo ese tiempo; orden de despliegue en el README | backend-supabase | seguridad | — | P1 | hecha |
| T-027.2 | Guía `docs/despliegue/vercel.md` para el dueño (firewall por rutas públicas, Hobby vs Pro no verificado, variables por nombre, vistas previas, orden de migraciones); decisión de no cachear HTML; umbrales solo en el resumen al líder | seguridad | — | — | P1 | hecha |
| T-027.3 | `export const maxDuration = 15` en el layout raíz y en cada `route.ts` | frontend | — | — | P1 | hecha |
| T-027.4 | Pruebas: tiempos por rol en el catálogo y funciones legítimas bajo ese tiempo (`test:db`); rutas de la guía existen y son públicas; forma de `vercel.json`; `maxDuration` en todo `route.ts` | qa | backend-supabase | T-027.1 a T-027.3 | P1 | hecha |
| T-027.5 | `vercel.json` solo con `regions` (`iad1`; región respondida: us-east-1). Hecha dentro de T-037: `vercel.json` = `{"regions": ["iad1"]}`; guía con preguntas 2 y 5 respondidas. `entregas/T-037-seguridad.md` | seguridad | — | — | P1 | hecha |
| T-027.6 | Reglas del firewall en el panel y verificación en producción (encabezados, CSP, tiempo máximo, regla que responde) | seguridad | dueño del producto | Primer despliegue; plan de Vercel (dueño) | P1 | bloqueada |
| T-027.7 | Docs con el ADR 007 (después del commit) | arquitecto | — | T-027.4 | P2 | hecha |
| T-028 | Captcha de terceros en la reserva pública sobre `HumanCheck` (ADR 004 §6): ADR propio, reserva fuera de `anon` con credencial de servidor, CSP del widget | integraciones | backend-supabase, seguridad, frontend | T-002; cuenta del proveedor y llave de servidor (dueño del producto) | P1 | pendiente |
| T-029 | Verificación del teléfono por WhatsApp en la reserva sobre `PhoneVerifier` (ADR 004 §6): cita "por verificar" en la base, código con hash, intentos limitados | integraciones | backend-supabase, seguridad, frontend | T-002, T-013 | P1 | pendiente |
| T-030 | Seguimiento de T-002 (revisión final): `yearsBefore` con 29 de febrero en `booking-input.ts`; comparar también el apellido al reutilizar la ficha del paciente (migración nueva); `invalid_birth_date` de la base al campo; pruebas unitarias de `bookAppointment`; subir Next por el aviso de PostCSS; registrar en el log del servidor `notice_version_invalid` de la reserva (señal de app y base desalineadas, revisión de T-003); que `book_appointment` use `person_name_normalize` y `person_input_error` de T-032 (una sola copia SQL de las reglas) | backend-supabase | dominio, qa | T-002 | P2 | pendiente |
| T-031 | Consentimiento registrado por el médico en el consultorio (canal `in_clinic`) y revocación desde el panel, sobre la tabla de T-003 (ADR 005 §10). Requisito de la revisión de T-003: ADR propio que defina el estado vigente y la purga según el nivel de confianza de cada evento (en consultorio o verificado frente a en línea sin verificar), revisado por seguridad antes de implementar. Bloquea recibir datos reales: el aviso ya promete la revocación. **Fase A hecha (2026-12-18, autorizada por escrito por el dueño sin esperar 3 y 5); fase B espera las preguntas 3 y 5.** Plan: `entregas/T-031-arquitecto.md` (fase A: confianza y revocación; fase B: consentimiento en consultorio) | backend-supabase | frontend, seguridad, qa | T-003; respuesta del dueño a las preguntas 3 y 5 de T-003 y a las de T-031 | P1 | pendiente |
| T-031.1 | Revisión de seguridad del diseño (ADR 006), requisito de T-003. Aprobada con cambios R1 a R9, ya aplicados al ADR y al plan (`entregas/T-031-seguridad.md`) | seguridad | arquitecto | — | P1 | hecha |
| T-031.2 | Fase A · `privacy.ts`: `consentTrust`, `consentState` (recorrido con resistencia), `currentConsent` sobre él, `purgeableConsents`, desempate del orden, `PRIVACY_CONSENT_RESTORE_POLICY` | dominio | qa | T-031.1 | P1 | hecha |
| T-031.3 | Fase A · migración `privacy_consent_trust`: confianza, políticas (restablecer, borrar), `privacy_consent_current`, `privacy_consent_needs_new` y purga según confianza, `privacy_consent_revoke` | backend-supabase | seguridad | T-031.1 | P1 | hecha |
| T-031.4 | Fase A · `features/patients/actions.ts` (`revokePrivacyConsent`), demo con una revocación ficticia, etiqueta neutra en la bitácora de la demo | backend-supabase | — | T-031.2, T-031.3 | P1 | hecha |
| T-031.5 | Fase A · tarjeta Privacidad: estado vigente con confianza, eventos "sin efecto", botón y confirmación de revocación; etiqueta de actividad | frontend | — | T-031.2, T-031.4 | P1 | hecha |
| T-031.6 | Fase A · pruebas (casos A1–A27 del plan: estado vigente, revocación seguida de reserva, purga, RLS, ruta pública sin fugas, `check` nuevos, mismo milisegundo) | qa | backend-supabase, dominio | T-031.3 (T-031.2 y T-031.4 para las unitarias) | P1 | hecha |
| T-031.7 | Fase A · revisión de seguridad | seguridad | — | T-031.2 a T-031.6 | P1 | hecha |
| T-031.8 | Fase B · migración y action del consentimiento en consultorio (`privacy_consent_record_in_clinic`) con la opción elegida de las preguntas 3 y 5 | backend-supabase | seguridad | Commit de la fase A; T-032; preguntas 3 y 5 (dueño) | P1 | pendiente |
| T-031.9 | Fase B · botón y confirmación "Registrar consentimiento en consultorio" | frontend | — | T-031.8 | P1 | pendiente |
| T-031.10 | Fase B · pruebas (casos B1–B9 del plan) | qa | backend-supabase | T-031.8 | P1 | pendiente |
| T-031.11 | Fase B · revisión de seguridad y ajuste del aviso si las respuestas lo piden | seguridad | — | T-031.8 a T-031.10 | P1 | pendiente |
| T-031.12 | Docs con el ADR 006 (después de cada commit) | arquitecto | — | T-031.7 / T-031.11 | P2 | pendiente |
| T-032 | Alta manual de pacientes en el panel, con la validación de la reserva, aviso de duplicados del mismo consultorio y sin consentimiento registrado (la necesita la fase B de T-031). Plan: `entregas/T-032-arquitecto.md` | backend-supabase | frontend, seguridad, qa | — | P1 | hecha |
| T-032.1 | Migración `20261211000000_manual_patient_creation.sql` (`create_patient` invoker con RLS, `person_input_error`, `person_name_normalize`), `parsePersonFields` en `booking-input.ts`, `patient-input.ts`, `createPatient` en `DataSource` (Supabase y demo), `features/patients/actions.ts` | backend-supabase | — | — | P1 | hecha |
| T-032.2 | Botón "Nuevo paciente", `/patients/new`, aviso de duplicado y confirmación, aviso "sin consentimiento registrado" en la ficha nueva | frontend | — | T-032.1 | P1 | hecha |
| T-032.3 | Pruebas P1–P17, D1–D5, M1, X1–X7, E1–E2 y juego de casos compartido `tests/fixtures/person-input-cases.ts` | qa | backend-supabase | T-032.1 (T-032.2 para e2e) | P1 | hecha |
| T-032.4 | Revisión de seguridad de T-032. Aprobada con cambios: aviso de la ficha nueva según el estado real de consentimiento (frontend, medio); tope de confirmaciones en la base y cerrar el `insert` directo antes de datos reales (bajos). `entregas/T-032-seguridad.md` | seguridad | frontend, backend-supabase | T-032.1 a T-032.3 | P1 | hecha |
| T-032.5 | Docs del alta manual (después del commit) | arquitecto | — | T-032.4 | P2 | hecha |
| T-034 | Seguimiento de T-032 (hallazgo 3 de seguridad): pasar la carga de datos de ejemplo a una función y quitar el `insert` directo de `patients` por RLS, para que toda alta pase por `create_patient` y su validación. Además, de la revisión final: el tope de 20 confirmaciones deja sin salida un alta con más de 20 coincidencias, y falta la prueba del aviso `?nueva=1` con consentimiento vigente. Antes de recibir datos reales. `entregas/T-032-seguridad.md`. Plan: `entregas/T-034-arquitecto.md`. Cierre: `entregas/T-034-lider.md` | backend-supabase | seguridad, qa | T-032 | P1 | hecha |
| T-034.1 | Migración `20261213000000_patient_insert_via_functions.sql` (políticas de `patients` sin `insert`, `create_patient` a `definer` con el conjunto acotado de 20 más recientes, `load_sample_patients`), `sample-data.ts`, ajuste de `rls` y `access-log` en `tests/db`, pruebas db nuevas | backend-supabase | — | — | P1 | hecha |
| T-034.2 | Pruebas del aviso `?nueva=1` (e2e: sin eventos, confianza baja, sin parámetro; unitarias de `currentConsent`) y mutaciones sobre la migración | qa | backend-supabase | T-034.1 | P1 | hecha (mutaciones formales pasan a T-036) |
| T-034.3 | Revisión de seguridad (funciones `definer` sin RLS de respaldo). **Aprobada** tras re-revisión; los cambios pedidos en la primera pasada están aplicados y cerrados: ids de ficha no reutilizables (columnas editables de `patients` e ids de la base en la carga de ejemplos, alto); carga de ejemplos solo con datos ficticios y celular acotado (medios); `service_role` conserva `insert`. `entregas/T-034-seguridad.md` | seguridad | backend-supabase | T-034.1, T-034.2 | P1 | hecha |
| T-034.4 | Revisión final. **Aprobada** con cuatro bajos (seguimientos en T-036; comentario del e2e corregido por el líder) | revisor | — | T-034.3 | P1 | hecha |
| T-034.5 | Docs (quién escribe en `patients`) después del commit | arquitecto | — | T-034.4 | P2 | hecha |
| T-033 | Punta a punta de la reserva **en vivo** con Supabase local: versión del aviso desactualizada ("Actualizar y reintentar"), marca expirada, envío demasiado rápido y límites de frecuencia; más una prueba unitaria de que todos los ids demo del directorio son uuid únicos. **Requisito antes de abrir la reserva a pacientes reales** (revisión de seguridad de T-010). Plan: `entregas/T-033-arquitecto.md` | qa | backend-supabase, seguridad | T-010 | P2 | hecha |
| T-033.1 | Arnés en vivo: `tests/db/pg-temp.ts`, `scripts/live-stack.mjs` (PostgREST fijado por sha256 + proxy local), `e2e/live/seed.sql`, `playwright.live.config.ts`, `npm run test:e2e:live` | qa | backend-supabase | — | P2 | hecha |
| T-033.2 | Prueba unitaria: ids del directorio demo son uuid únicos | qa | — | — | P2 | hecha |
| T-033.3 | `e2e/live/*.spec.ts`: feliz, aviso desactualizado, marca expirada y vencida, demasiado rápido, límites del médico y del enlace | qa | — | T-033.1 | P2 | hecha |
| T-033.4 | Revisión del arnés, rol `authenticator` y datos ficticios | backend-supabase | — | T-033.1 | P2 | hecha |
| T-033.5 | Job `en-vivo` en CI y README (Pruebas) | qa | — | T-033.3 | P2 | hecha |
| T-033.6 | Revisión de seguridad | seguridad | — | T-033.4, T-033.5 | P2 | hecha |
| T-036 | Seguimiento de T-034 (antes de datos reales): en citas, cobros y facturas, columnas editables por permiso e ids generados por la base (mismo criterio que `patients`); carga de ejemplos atómica entre tablas (hoy un fallo tras crear las fichas deja datos a medias y el reintento da "ya tiene pacientes"); `current_doctor_id()` con `search_path = ''`; texto "Ya hay 20 fichas" cuando hay más de 20 coincidencias (`new-patient-form.tsx`); mutaciones formales sobre la migración `20261213000000`. `entregas/T-034-lider.md`. Plan: `entregas/T-036-arquitecto.md`; cierre: `entregas/T-036-lider.md` | backend-supabase | seguridad, frontend, qa | T-034 | P2 | hecha |
| T-037 | Revisión de seguridad de 1407ecc (merge 28bdd16, fuera del equipo): origen de la bitácora con `set_config` y restauración en 20261207–20261213; corrección solo en una migración nueva 20261215. **Aprobada sin migración nueva** (no hubo hallazgos que corregir en la base). Plan: `entregas/T-037-arquitecto.md`. Cierre: `entregas/T-037-lider.md` | seguridad | backend-supabase, qa | — | P1 | hecha |
| T-037.1 | Revisión con la lista del plan (§1); nota sin detalle explotable. **Aprobada** | seguridad | — | — | P1 | hecha |
| T-037.2 | Pruebas db R1, C1–C3; migración `20261215000000_*` solo si T-037.1 encuentra algo (no hizo falta). `tests/db/access-origin.db.test.ts`, 114 pruebas | backend-supabase | — | T-037.1 (la migración) | P1 | hecha |
| T-037.3 | Escaneo estático R2 en `npm test`; verificar C1–C3 y mutación ligera (todas detectadas) | qa | backend-supabase | — | P1 | hecha |
| T-037.4 | Revisión final. **Aprobada** con dos bajos (tablero, ya corregido; nombre del proyecto en la guía, se mantiene a pedido del dueño) | revisor | — | T-037.1 a T-037.3, T-027.5 | P1 | hecha |
| T-037.5 | Docs: ADR 002, 006 y 007 (región ya fijada) y comentario de la sección 7 de `20261207000000_access_log.sql` solo como nota en el ADR (la migración no se edita), después del commit | arquitecto | — | T-037.4 | P2 | pendiente |
| T-035 | Seguimiento de T-031 fase A (no bloquean): la purga calcula el estado vigente una vez por paciente en lugar de por fila (rendimiento, mismo resultado); `purgeableConsents` y la purga SQL tratan igual la fecha de corte (truncada a milisegundos o no, en los dos); texto del aviso `?nueva=1` cuando hay una revocación vigente ("Sin consentimiento vigente" en lugar de "sin registro"). `entregas/T-031-lider.md` | backend-supabase | dominio, frontend, qa | T-031 fase A | P2 | pendiente |

## Fase 2 · Piloto con 10 médicos (días 31–60)

| ID | Tarea | Dueño | Apoyo | Depende de | Prioridad | Estado |
|---|---|---|---|---|---|---|
| T-012 | Pasada de accesibilidad al panel del médico (etiquetas, controles de 44 px) | frontend | — | — | P1 | pendiente |
| T-013 | Recordatorios y confirmación por WhatsApp Business | integraciones | backend-supabase | Cuenta de WhatsApp Business (dueño del producto) | P1 | bloqueada |
| T-014 | Documentos del expediente en Supabase Storage con políticas por consultorio | backend-supabase | seguridad | — | P1 | pendiente |
| T-015 | Métodos de pago reales en finanzas (efectivo, tarjeta, SPEI, aseguradora) | dominio | frontend | — | P2 | pendiente |

## Fase 3 · Empezar a cobrar (días 61–90)

| ID | Tarea | Dueño | Apoyo | Depende de | Prioridad | Estado |
|---|---|---|---|---|---|---|
| T-016 | Integrar un PAC y autofactura CFDI 4.0 para el paciente | integraciones | backend-supabase, seguridad | Cuenta del PAC (dueño del producto) | P1 | bloqueada |
| T-017 | Planes y cobro recurrente (Perfil, Consultorio, Clínica) | integraciones | backend-supabase, frontend | Cuenta de pagos (dueño del producto) | P1 | bloqueada |
| T-018 | URLs limpias por ciudad y especialidad (`/monterrey/cardiologos`) | seo | frontend | — | P1 | pendiente |
| T-019 | Texto propio en páginas de especialidad y ciudad | seo | — | T-018 | P2 | pendiente |
| T-020 | Decidir la certificación NOM-024 (ADR) | arquitecto | seguridad | — | P2 | pendiente |
