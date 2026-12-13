# T-003 · Registro de consentimiento para datos de salud · arquitecto

**Estado:** hecha (plan). T-003 quedó `en curso` hasta el commit; ver T-003.8 al final.
**Archivos cambiados:** `docs/equipo/decisiones/005-consentimiento-de-datos-de-salud.md` (propuesta),
`docs/equipo/TABLERO.md`, esta nota.
**Qué hice:** revisé `book_appointment` vigente (`20261209000000_booking_abuse_guards.sql`), su historia
(`20261201000000_online_booking.sql`, `20261207000000_access_log.sql`), `features/booking/*`,
`domain/booking-input.ts`, `domain/activity.ts`, `features/activity/labels.ts`, `lib/data/{types,repository}.ts`,
las dos fuentes, la ficha `/patients/[patientId]`, el aviso `/privacidad` y `tests/db/helpers.ts`. Escribí el
ADR 005 y dividí la tarea en T-003.1 a T-003.8. Abrí T-031 (consentimiento en consultorio y revocación).
**Cómo lo verifiqué:** lectura de código y búsquedas (`privacy_consent`, `ViewableEntity`, `access_log`). No
cambié código.

## Lo que encontré

- `patients.privacy_consent_at` solo la escribe `book_appointment` (al crear al paciente). Ningún archivo de
  `src/` la lee; la leen `tests/db/access-log.db.test.ts` (l. 231–238) y `tests/db/public-booking.db.test.ts`
  (l. 133), y tiene etiqueta en `features/activity/labels.ts`.
- La carga de datos de ejemplo (`onboarding/sample-data.ts`) crea pacientes **sin** consentimiento: tras
  T-003 su ficha dirá "Sin consentimiento registrado". Es correcto (son ficticios).
- No hay alta manual de pacientes en el panel: el canal "en consultorio" no tiene todavía desde dónde
  usarse. Queda en T-031.
- `ViewableEntity = Exclude<ActivityEntity, "invoice">`: si se agrega `consent` a `ActivityEntity`, se
  colaría en `recordView`. Hay que volverla una lista explícita.

## Contrato (para todos)

### SQL · `supabase/migrations/20261210000000_privacy_consents.sql`

| Objeto | Firma / definición | Permisos | Nota |
|---|---|---|---|
| Tabla `public.privacy_notice_versions` | `version text pk check (version = 'legacy' or version ~ '^[0-9]{4}-[0-9]{2}(-[0-9]+)?$')`, `published_at timestamptz`, `retired_at timestamptz`, `description text not null` | RLS; política `select` `using (true)` para `authenticated`; `revoke all` a `public`, `anon`, `authenticated`, `service_role`; `grant select` a `authenticated` y `service_role` | Filas: `legacy` (`published_at null`, `retired_at now()`), `2026-12` (`published_at now()`, `retired_at null`) |
| Tabla `public.privacy_consents` | columnas del ADR 005 §2 (`id`, `doctor_id`, `patient_id`, `appointment_id`, `event`, `occurred_at`, `notice_version` FK, `channel`, `verification`, `recorded_by`) y sus dos `check` cruzados | RLS `select` a `authenticated` con `doctor_id = (select public.current_doctor_id())`; `revoke all` a `public`, `anon`, `authenticated`; `grant select` a `authenticated`; `service_role`: `revoke insert, update, delete, truncate, references, trigger` | Sin FK salvo `notice_version` |
| Índices | `privacy_consents (doctor_id, patient_id, occurred_at desc)`; BRIN `(occurred_at)` | — | |
| `public.privacy_consent_policy() returns text` | `language sql stable set search_path = ''` → `'per_booking'` | sin `execute` para la app ni `service_role` | **El único lugar de la política** |
| `public.privacy_notice_accepts(p_version text) returns boolean` | ADR 005 §1 | sin `execute` para la app ni `service_role` | `false` con `null` |
| `public.privacy_consent_needs_new(p_doctor uuid, p_patient uuid, p_patient_is_new boolean, p_version text) returns boolean` | ADR 005 §3; política desconocida → `invalid_consent_policy` | sin `execute` para la app ni `service_role` | Último evento por `occurred_at desc, id desc` |
| `public.privacy_consent_retention() returns interval` | `immutable` → `'5 years'` | sin `execute` para la app | Espejo: `PRIVACY_CONSENT_RETENTION_YEARS` |
| Triggers | `privacy_consents_append_only` (`before update`, siempre falla), `privacy_consents_retention` (`before delete when (old.occurred_at >= now() - public.privacy_consent_retention())`), `privacy_consents_no_truncate` (`before truncate`) | — | Funciones de rechazo propias: errores `privacy_consents_append_only`, `privacy_consents_retention` |
| `public.purge_privacy_consents(p_limit integer default 10000) returns integer` | `security definer`, `search_path = ''`; ADR 005 §8 (vencidas **y** con evento posterior del mismo paciente o sin paciente) | `execute` solo `service_role` | `pg_cron` diario 03:30 UTC si la extensión está activa |
| `access_log` | `check (entity in ('patient','appointment','transaction','invoice','consent'))` | sin cambio | `drop constraint` / `add constraint` (nombre real: consultarlo en el catálogo; el `check` es en línea) |
| `public.access_log_write()` | `create or replace`: `when 'privacy_consents' then 'consent'`; `patient_id` de la fila (como en las demás, rama `else`) | sin cambio | |
| Trigger `privacy_consents_access_log_write` | `after insert or delete ... for each row execute function public.access_log_write()` | — | Se crea **después** del backfill |
| `public.book_appointment(p_slug text, p_consultation_type_id uuid, p_starts_at timestamptz, p_first_name text, p_last_name text, p_date_of_birth date, p_phone text, p_email text, p_privacy_consent boolean, p_form_stamp text, p_privacy_notice_version text) returns uuid` | `drop` de la de 10, `create` de la de 11; cuerpo = el vigente + cambios de abajo | `execute` solo `anon`, `authenticated` | `security definer`, `volatile`, `search_path = ''`, `set medicos.access_origin = 'public_booking'` |
| `patients.privacy_consent_at` | backfill → comprobación → `drop column` | — | ADR 005 §9 |

Cambios en el cuerpo de `book_appointment` (todo lo demás, idéntico a `20261209000000`):

1. Tras `consent_required`: `if not public.privacy_notice_accepts(p_privacy_notice_version) then raise exception 'notice_version_invalid'; end if;`
2. `v_is_new boolean := false;` → `true` cuando se inserta el paciente. El `insert` del paciente sin
   `privacy_consent_at`.
3. `insert into public.appointments … returning id into v_appointment;`
4. `if public.privacy_consent_needs_new(d.id, v_patient, v_is_new, p_privacy_notice_version) then insert into public.privacy_consents (doctor_id, patient_id, appointment_id, notice_version, channel) values (d.id, v_patient, v_appointment, p_privacy_notice_version, 'online_booking'); end if;`
5. Comentario de errores con `notice_version_invalid` en su lugar.

Orden del archivo: tablas y versiones → funciones de política, retención y rechazo → triggers de
protección → **backfill + comprobación + `drop column`** → `access_log` (`check`, `access_log_write`,
trigger nuevo) → `book_appointment` → purga y `pg_cron` → permisos. Comentario de cabecera: qué agrega, sin
datos personales nuevos ni IP, cómo cambiar la política (una migración con `create or replace` de
`privacy_consent_policy`), cómo publicar una versión del aviso (ADR 005 §1) y que la app sube en el mismo
despliegue.

### TypeScript

`src/lib/domain/privacy.ts` (nuevo, **dominio**, puro):

```ts
/** Version of the privacy notice in force. Must be an accepted row of privacy_notice_versions (ADR 005 §1). */
export const PRIVACY_NOTICE_VERSION = "2026-12";
/** Events backfilled from patients.privacy_consent_at (before versions were recorded). */
export const LEGACY_NOTICE_VERSION = "legacy";
/** Mirror of privacy_consent_retention() in SQL. Only for texts. */
export const PRIVACY_CONSENT_RETENTION_YEARS = 5;

export type ConsentEvent = "granted" | "revoked";
export type ConsentChannel = "online_booking" | "in_clinic";
export type ConsentVerification = "unverified" | "verified";

export interface PrivacyConsent {
  id: ID;
  patientId: ID;
  appointmentId: ID | null;
  event: ConsentEvent;
  occurredAt: ISODateTime;
  noticeVersion: string; // "legacy" or "YYYY-MM[-n]"
  channel: ConsentChannel;
  verification: ConsentVerification;
}

/** Newest first: occurredAt desc, then id desc (same order as SQL). */
export function sortConsents(events: readonly PrivacyConsent[]): PrivacyConsent[];
/** Latest event if it is "granted"; null when there are none or the latest is "revoked". */
export function currentConsent(events: readonly PrivacyConsent[]): PrivacyConsent | null;
/** "2026-12" -> "diciembre de 2026"; "legacy" -> "anterior a diciembre de 2026"; other -> as is. */
export function noticeVersionLabel(version: string): string;
```

`src/lib/domain/activity.ts` (**dominio**): `ActivityEntity` gana `"consent"`; `ViewableEntity =
"patient" | "appointment" | "transaction"` (explícito).

`src/lib/data/types.ts` → `DataSource` (**backend-supabase**):

```ts
/** Privacy consent events of a patient, newest first (ADR 005). Empty if none or not visible. */
listConsentsForPatient(patientId: ID): Promise<PrivacyConsent[]>;
```

- Supabase: `from("privacy_consents").select("id, patient_id, appointment_id, event, occurred_at,
  notice_version, channel, verification").eq("patient_id", id).order("occurred_at", { ascending: false })
  .order("id", { ascending: false })`; mapper `toPrivacyConsent` en `supabase/mappers.ts` que **lanza** ante
  un valor de catálogo desconocido. `patientId` con formato inválido → `[]` sin ir a la base (`isUuid`).
- Demo: `src/lib/data/mock/consents.ts`, determinista desde el mismo conjunto: un evento `online_booking`
  (versión vigente, `unverified`) por cada cita `marketplace`; un evento `legacy` en algunos pacientes
  (p. ej. 1 de cada 5 sin citas en línea, por índice) para que la demo muestre esa etiqueta; el resto sin
  eventos.
- `repository.ts`: `export const listConsentsForPatient = (patientId: ID) => source.listConsentsForPatient(patientId);`
  y reexporta el tipo `PrivacyConsent`.

`src/features/booking/actions.ts` (**backend-supabase**): `p_privacy_notice_version: PRIVACY_NOTICE_VERSION`
en el `rpc`. El formulario **no** manda la versión.
`src/features/booking/booking-errors.ts` (**backend-supabase**): `notice_version_invalid` → "El aviso de
privacidad se actualizó. Actualiza la página para revisarlo y confirmar tu cita." (no va en `SLOT_CODES`, no
se registra en el log). Comentario de cabecera apuntando a la migración nueva.
`src/lib/data/mock/activity.ts` (**backend-supabase**): una línea `create consent` con origen
`public_booking` junto a cada reserva en línea ficticia.

## Flujo de datos

```
POST bookAppointment (action)
  parseBookingInput (casilla "on" obligatoria, siempre) → humanCheck → rpc book_appointment(…, p_form_stamp, PRIVACY_NOTICE_VERSION)
     consent_required → notice_version_invalid → (ADR 004: marca, validación, rejilla, candado, topes)
     → paciente (nuevo o existente, ficha intacta) → cita → privacy_consent_needs_new? → insert privacy_consents
                                                           └ trigger → access_log (create consent, public_booking)

GET /patients/[id]
  getPatient → recordView("patient") → listConsentsForPatient → currentConsent → tarjeta "Privacidad"
```

## Subtareas, orden y paralelo

```
T-003.1 backend (migración) ──────┐
T-003.2 dominio (privacy.ts) ─────┼─> T-003.3 backend (datos, action, demo) ─> T-003.5 frontend ─┐
T-003.4 seguridad (aviso, textos) ┘ (T-003.4 necesita la constante de T-003.2)                   │
T-003.1 ─────────────────────────────> T-003.6 qa (SQL desde ya; unitarias tras T-003.2/.3) ─────┴─> T-003.7 seguridad → revisor → 1 commit → T-003.8 arquitecto
```

- T-003.1, T-003.2 y T-003.4 en paralelo (no comparten archivos). **Un solo commit** para T-003.1 a
  T-003.7: la firma de `book_appointment` cambia y la action debe cambiar con ella.

### T-003.1 · backend-supabase · migración

Archivo: `supabase/migrations/20261210000000_privacy_consents.sql`. Todo "Contrato · SQL". Parte del
`book_appointment` de `20261209000000`; no toca marca, validación, rejilla, topes ni candado.
**Terminado:** migraciones limpias en el arnés; comprobación manual del backfill (aplicar hasta
`20261209000000`, crear pacientes con y sin `privacy_consent_at`, aplicar la nueva: un evento `legacy` por
cada uno con fecha, ninguna línea nueva en `access_log`, columna borrada) anotada en la nota; `test:db` en
verde salvo lo que cambia por la firma o por la columna (lo ajusta qa); nota
`entregas/T-003-backend-supabase.md`.

### T-003.2 · dominio · tipos y reglas puras

Archivos: `src/lib/domain/privacy.ts` (nuevo), `src/lib/domain/activity.ts`.
**Terminado:** `tsc` y `lint` en verde (lo que rompa `ActivityEntity` en `features/activity/labels.ts` y
`mock/activity.ts` lo arreglan T-003.5 y T-003.3); nota `entregas/T-003-dominio.md`.

### T-003.3 · backend-supabase · capa de datos, action y demo

Archivos: `src/lib/data/types.ts`, `src/lib/data/repository.ts`, `src/lib/data/supabase/source.ts`,
`src/lib/data/supabase/mappers.ts`, `src/lib/data/mock/source.ts`, `src/lib/data/mock/consents.ts` (nuevo),
`src/lib/data/mock/activity.ts`, `src/features/booking/actions.ts`, `src/features/booking/booking-errors.ts`.
**Terminado:** `tsc`, `lint`, `build` en verde junto con T-003.5; nota en `entregas/T-003-backend-supabase.md`.

### T-003.4 · seguridad · aviso y textos

Archivo: `src/app/(public)/privacidad/page.tsx`. Mostrar "Versión {PRIVACY_NOTICE_VERSION}" y la fecha con
`noticeVersionLabel`; agregar que se guarda un registro del consentimiento (fecha, versión del aviso, canal y
cita), sin IP, que se conserva {PRIVACY_CONSENT_RETENTION_YEARS} años y que se puede revocar en el
consultorio. Proponer en la nota el texto de la casilla de `booking-form.tsx` (lo aplica frontend) que haga
**expreso** el consentimiento, sin prometer nada que el abogado no haya visto. Sigue como borrador.
**Terminado:** `tsc`, `lint`; nota `entregas/T-003-seguridad.md` (parte 1).

### T-003.5 · frontend · ficha, actividad y formulario

Archivos: `src/app/(doctor)/patients/[patientId]/page.tsx`, componente nuevo
`src/features/patients/privacy-consents-card.tsx` (o en `components/ui` si sale genérico),
`src/features/patients/consent-labels.ts` (canal: "Reserva en línea" / "En consultorio"; verificación: "Sin
verificar" / "Verificado"; evento: "Aceptó" / "Revocó"), `src/features/activity/labels.ts` (entidad
`consent`: "Consentimiento registrado por reserva en línea"; la etiqueta `privacy_consent_at` se queda para
líneas viejas de la bitácora), `src/features/booking/booking-form.tsx` (texto de la casilla de T-003.4;
botón "Actualizar y reintentar" también con `notice_version_invalid`).

Tarjeta **Privacidad** en la columna derecha de la ficha, debajo de Contacto: estado vigente en una línea
("Aceptó el aviso **{versión}** el **{fecha}** · Reserva en línea · Sin verificar"), sin color de acento ni
`danger`; si no hay consentimiento vigente, "Sin consentimiento registrado." en texto atenuado. Historial
debajo (más reciente primero; los 5 últimos y "Ver todos (n)" con `<details>`). Fechas en la zona del
consultorio. Sin llamada nueva a `recordView`.
**Terminado:** guía de diseño; escritorio y 390 px sin scroll horizontal; `tsc`, `lint`, `build`; nota
`entregas/T-003-frontend.md`.

### T-003.6 · qa · pruebas

Archivos: `tests/db/privacy-consents.db.test.ts` (nuevo), `tests/db/helpers.ts` (`bookingArgs` con el
parámetro 11: `PRIVACY_NOTICE_VERSION` por defecto; `extra.noticeVersion` lo reemplaza, también con `null`),
`tests/db/access-log.db.test.ts` y `tests/db/public-booking.db.test.ts` (sin `privacy_consent_at`),
`tests/db/rls.db.test.ts` (tablas y funciones nuevas en las listas de permisos), `tests/domain/privacy.test.ts`
(nuevo), `tests/domain/mock-consents.test.ts` (nuevo), `tests/lib/booking-errors.test.ts`.

| # | Caso | Esperado |
|---|---|---|
| 1 | Reserva de paciente nuevo | 1 evento: `granted`, `online_booking`, `2026-12`, `unverified`, `appointment_id` = la cita, `recorded_by` null; `access_log` con `create consent` origen `public_booking` |
| 2 | Paciente existente reserva (política por defecto) | evento nuevo con la cita nueva; la fila de `patients` idéntica; ninguna línea `update patient` |
| 3 | Política `reuse_previous` (dueño: `create or replace` dentro de la transacción) con último evento `granted` de la versión vigente | sin evento nuevo; cita creada |
| 4 | `reuse_previous` con último evento `legacy`, de otra versión o `revoked` (dueño inserta) | evento nuevo |
| 5 | Política con valor desconocido | `invalid_consent_policy`; nada escrito |
| 6 | Versión `null`, `''`, `legacy`, `2025-01` (no existe), texto libre, versión retirada (dueño pone `retired_at` en el pasado), versión con `retired_at` futuro | `notice_version_invalid` ×5, nada escrito; la última pasa |
| 7 | Consentimiento `false` y versión inválida | `consent_required` (orden) |
| 8 | `PRIVACY_NOTICE_VERSION` de TypeScript | `privacy_notice_accepts` = true (como dueño) |
| 9 | `anon`: `select`/`insert` en las dos tablas; `execute` de las funciones internas | `permission denied` |
| 10 | `authenticated` A: lee los de A, no los de B; `insert`/`update`/`delete` | solo A; `permission denied` |
| 11 | `service_role`: `select` sí; `insert`, `update`, `delete`, `truncate` | `permission denied` en escrituras |
| 12 | Dueño: `update` / `delete` de una fila reciente / `truncate` | `privacy_consents_append_only` / `privacy_consents_retention` / `privacy_consents_append_only` |
| 13 | Purga: vencido con evento posterior; vencido y último del paciente; vencido de paciente borrado; reciente | borra 1.º y 3.º; conserva 2.º y 4.º |
| 14 | Borrar un paciente | sus eventos siguen; `access_log` con `delete patient` |
| 15 | `check`s cruzados: `online_booking` sin cita y versión no `legacy`; `in_clinic` sin `recorded_by` (dueño inserta) | violan el `check` |
| 16 | Catálogo: solo `book_appointment` de 11 parámetros, `security definer`, `search_path = ''`, `execute` para `anon`; `patients.privacy_consent_at` no existe | como se indica |
| 17 | Fallos de la reserva (`slot_taken`, `too_fast`, `rate_limited`) | ningún evento |
| 18 | Dominio: `currentConsent` (vacío, solo `revoked`, `granted` tras `revoked`, empate de fecha por id), `noticeVersionLabel`, `sortConsents` | según ADR §2 |
| 19 | Demo: `listConsentsForPatient` determinista, más reciente primero; id desconocido → `[]` | |
| 20 | `bookingErrorOutcome({ message: "notice_version_invalid" })` | texto nuevo, `slotTaken: false`, `log: false` |
| 21 | Pruebas existentes (`public-booking`, `booking-guards`, `access-log`, `rls`, `time-zone`, `link-rate-limit`, `cross-references`, `column-permissions`) | en verde |

Mutación (al menos): política fija a `reuse_previous`; quitar `notice_version_invalid`; aceptar `legacy`;
crear el trigger de bitácora antes del backfill (debe fallar una prueba de "sin líneas por el backfill" si qa
la puede montar; si no, lo cubre la verificación manual de T-003.1).
**Terminado:** `npm test` y `MEDICOS_REQUIRE_DB=1 npm run test:db` en verde; nota `entregas/T-003-qa.md`.

### T-003.7 · seguridad · revisión

Migración (permisos, `search_path`, append-only, que no quede `book_appointment` de 10 parámetros, que la
versión no se acepte como texto libre, que la política no se pueda cambiar desde ningún rol de la app),
datos (sin datos personales nuevos en las tablas ni en el log), aviso y casilla. Hallazgos sensibles solo en
el resumen al líder técnico.

### T-003.8 · arquitecto · docs (después del commit)

ADR 005 a "aceptada" (con la política vigente), `docs/arquitectura.md` (consentimiento), tabla de
migraciones del `README.md`.

## Pendiente / riesgos

- **Política final y validez legal:** esperan la respuesta del dueño (preguntas abajo). El código no cambia
  de forma con la respuesta: a lo sumo la función de política o la condición de verificación.
- **Sin verificación** hasta T-029: todo consentimiento en línea queda `unverified`.
- **Despliegue:** migración y app juntas; entre una y otra las reservas fallan con el error genérico.
- **Columna borrada:** `privacy_consent_at` desaparece; la información queda en eventos `legacy`. Revertir
  exigiría recrearla desde los eventos.
- **Datos de ejemplo** sin consentimiento: su ficha lo dice. No se inventan consentimientos.

## Solicitudes a otros agentes

- `backend-supabase`: T-003.1 y T-003.3.
- `dominio`: T-003.2.
- `seguridad`: T-003.4 y T-003.7.
- `frontend`: T-003.5.
- `qa`: T-003.6.
- `revisor`: un solo commit; que no quede `book_appointment` de 10 parámetros, que la política viva solo en
  `privacy_consent_policy()` y que ninguna ruta escriba en `patients` el consentimiento.

## Preguntas para el dueño del producto (para revisar con su abogado; no es asesoría legal)

1. **Paciente existente:** ¿basta su consentimiento anterior (`reuse_previous`) o cada reserva registra el
   suyo (`per_booking`, lo que queda activo)? Si se reutiliza, ¿solo cuando es de la misma versión del
   aviso?
2. **Sin verificar:** ¿es válido el consentimiento en línea mientras no se verifique el celular (T-029)? ¿Y
   reutilizar uno sin verificar?
3. **Datos de salud:** ¿la casilla de la reserva basta como consentimiento expreso para datos sensibles, o
   ese consentimiento se recaba en el consultorio con firma (T-031)? ¿Hace falta separar el consentimiento
   para agendar del de datos de salud?
4. **Conservación:** ¿5 años desde cada evento (con el último siempre conservado) es el plazo correcto? ¿Se
   conservan los eventos de un paciente que pidió cancelar sus datos?
5. **Menores y representantes:** ¿quién consiente cuando la cita es para un menor u otra persona, y debe
   quedar registrado?
6. **Texto de cada versión del aviso:** ¿basta la historia de git o se archiva cada versión aparte?

## T-003.8 · Docs con el ADR 005

**Estado:** hecha. Sin commit (lo hace el líder técnico).
**Archivos cambiados:** `docs/equipo/decisiones/005-consentimiento-de-datos-de-salud.md`,
`docs/arquitectura.md`, `README.md`, `docs/equipo/TABLERO.md`, esta nota.
**Leí:** ADR 005, ADR 004 (formato de "aceptada"), `entregas/T-003-seguridad.md` (partes 1 y 2),
`entregas/T-003-backend-supabase.md` (`pg_cron`), `docs/arquitectura.md`, `README.md`, el tablero.
**Cómo lo verifiqué:** lectura y búsquedas; solo documentación, no cambié código.

- **ADR 005:** estado `aceptada` (T-003, commit `95f434d`, migración `20261210000000_privacy_consents.sql`),
  con la política vigente `per_booking` marcada **provisional** hasta la respuesta del dueño. En riesgos:
  el estado vigente y la purga toman el último evento sin ponderar su confianza (lo resuelve el ADR de
  T-031, revisado por seguridad) y la revocación prometida en el aviso bloquea datos reales hasta T-031.
  En consecuencias: cómo cambiar la política, lo que hereda T-031 y la purga sin `pg_cron`. Sin detalles
  explotables de la revisión.
- **`docs/arquitectura.md`:** sección nueva "Consentimiento de datos de salud"; corregida la línea de la
  reserva que decía que no toca el consentimiento (ahora agrega un evento sin tocar la ficha); ruta
  `/privacidad` con versión; reserva en línea en "Funciones del producto".
- **`README.md`:** viñeta del ADR 005 en la arquitectura, fila `20261210000000_privacy_consents` en la tabla
  de migraciones, despliegue junto con el código de T-003 y comando de `pg_cron` de la purga nueva.
- **Tablero:** T-003.8 y T-003 `hecha`; la nota "Esperando al dueño" se queda arriba y dice que la política
  es provisional. Corregí "ver nota abajo" → "arriba" en T-003.

### Pendiente

- Respuesta del dueño a las preguntas de arriba (política final, validez sin verificar, conservación,
  menores). La política se cambia con una migración de una línea.
- T-031 antes de recibir datos reales.
