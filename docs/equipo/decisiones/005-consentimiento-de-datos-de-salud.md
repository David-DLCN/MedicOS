# 005 · Registro del consentimiento para datos de salud

**Fecha:** 2026-12-13 · **Estado:** aceptada (T-003, commit `95f434d`; migración
`20261210000000_privacy_consents.sql`). **Política vigente: `per_booking`, provisional** hasta que responda
el dueño del producto (§3) · **Afecta a:** backend-supabase, dominio, frontend, qa, seguridad. Amplía el
ADR 002 (entidad nueva en la bitácora) y el ADR 004 (firma de `book_appointment`).

## Contexto

- Hoy el único registro del consentimiento es `patients.privacy_consent_at` (`timestamptz`), que pone
  `book_appointment` **solo al crear** al paciente (`20261209000000_booking_abuse_guards.sql`). No dice qué
  versión del aviso se aceptó, por qué canal ni si se verificó quién lo dio. Antes de T-002 la reserva de un
  paciente existente **sobrescribía** la fecha: solo se conserva la última.
- Ningún código de `src/` lee esa columna (no está en el tipo `Patient`). La leen dos pruebas de `tests/db/`
  y aparece como etiqueta en `features/activity/labels.ts`.
- El ADR 004 §8 fija que una reserva sin verificar **no modifica** la ficha de un paciente existente.
- `book_appointment` se puede llamar directo con la llave pública (ADR 004): toda regla del consentimiento
  debe hacerse cumplir **en la base**.
- El alta manual de pacientes en el panel (`/patients/new`, T-032) ya existe, pero **no registra
  consentimiento**; el canal `in_clinic` espera a la fase B de T-031. Antes solo había datos de ejemplo.
- Preguntas legales **abiertas** (las revisa el dueño del producto con su abogado; este documento no es
  asesoría legal):
  1. Si un paciente existente vuelve a reservar, ¿basta su consentimiento anterior o cada reserva registra
     el suyo?
  2. ¿Vale un consentimiento sin verificar que quien lo da es el titular (antes de T-029)?
  3. ¿La casilla de la reserva basta como consentimiento **expreso** para datos de salud (art. 9 LFPDPPP),
     o ese consentimiento se recaba en el consultorio, con firma?
  4. Plazo de conservación de la prueba del consentimiento.
  5. Menores y representantes: quién consiente cuando la cita es para otra persona.

El dueño pidió: un mecanismo que sirva con cualquier respuesta, cada consentimiento como **evento propio**,
la política en **un solo lugar** y, mientras no responda, **la opción conservadora** (registrar uno en cada
reserva).

## Opciones

**Dónde se guarda**

1. Más columnas en `patients` (versión, canal). Se sobrescriben, no guardan historia y cada reserva
   modificaría la ficha (choca con el ADR 004 §8). **Descartada.**
2. **Tabla de eventos append-only** `privacy_consents`, una fila por consentimiento (o revocación).
   **Elegida.**
3. Solo en la bitácora (`access_log`). La bitácora no guarda datos del evento (versión, canal) por diseño
   (ADR 002). **Descartada.**

**Versión del aviso**

1. Texto libre que manda el cliente. Cualquiera puede escribir lo que quiera. **Descartada.**
2. La base decide la versión vigente sin parámetro. Registra lo que la base cree vigente, no lo que la app
   mostró; y un cambio de aviso exige coordinar migración y despliegue sin forma de detectar desfase.
   **Descartada.**
3. **La app manda la versión** (una constante de TypeScript, nunca un campo del formulario) y la base la
   valida contra una tabla de versiones aceptadas. **Elegida.**

**Dónde vive la política (reutilizar vs. registrar en cada reserva)**

1. En la server action. Se salta por la API directa. **Descartada.**
2. Fila en una tabla de configuración. Se cambia con un `update` sin revisión ni historia en git.
   **Descartada.**
3. **Función SQL que devuelve la política** (`privacy_consent_policy()`), como `access_log_retention()` en el
   ADR 002: un solo lugar, versionada en git, se cambia con una migración de una línea. **Elegida.**

**`patients.privacy_consent_at`**

1. Mantenerla como derivada (trigger que la actualiza). Cada reserva modificaría la ficha y dejaría una
   línea `update` en la bitácora: choca con el ADR 004 §8. **Descartada.**
2. Dejarla congelada. Dos fuentes que divergen. **Descartada.**
3. **Migrar a eventos y borrarla** en la misma migración, con comprobación de conteo. **Elegida.**

## Decisión

### 1. Tabla `public.privacy_notice_versions`

| Columna | Tipo | Nota |
|---|---|---|
| `version` | `text` PK, `check (version = 'legacy' or version ~ '^[0-9]{4}-[0-9]{2}(-[0-9]+)?$')` | `2026-12`, `2027-03`, `2027-03-2` |
| `published_at` | `timestamptz` | `null` solo en `legacy` |
| `retired_at` | `timestamptz` | `null` = se acepta; con fecha, se acepta hasta esa hora |
| `description` | `text not null` | Qué cambió (una línea, sin datos personales) |

- Filas iniciales: `legacy` ("Anterior al registro de versiones (T-003)", `retired_at = now()`) y `2026-12`
  (`published_at = now()`, `retired_at = null`).
- **Versión aceptada** = existe, no es `legacy`, `published_at <= now()` y (`retired_at is null` o
  `retired_at > now()`). Función interna `privacy_notice_accepts(p_version text) returns boolean`.
- RLS activada; política de `select` `using (true)` para `authenticated` (dato público, no es del
  paciente). Sin escritura para ningún rol de la app ni `service_role`. Solo migraciones la cambian.
- **Constante única en TypeScript:** `PRIVACY_NOTICE_VERSION = "2026-12"` en `src/lib/domain/privacy.ts`. La
  usan la action (parámetro de la reserva) y el aviso (`/privacidad` muestra la versión). Una prueba de
  `test:db` comprueba que la constante es una versión aceptada por la base.
- **Cambiar el aviso** = (1) migración que inserta la versión nueva; (2) despliegue de la app con la
  constante nueva; (3) migración posterior que pone `retired_at` a la anterior. Entre (1) y (3) se aceptan
  las dos, así no falla ninguna reserva durante el despliegue.
- El texto de cada versión queda en la historia de git de `src/app/(public)/privacidad/page.tsx`. Archivar
  cada versión aparte (p. ej. `docs/legal/`) se decide con el abogado (pregunta abierta, no bloquea).

### 2. Tabla `public.privacy_consents` (append-only)

| Columna | Tipo | Nota |
|---|---|---|
| `id` | `uuid` PK `default gen_random_uuid()` | uuid porque `access_log.entity_id` es uuid |
| `doctor_id` | `uuid not null` | **Sin llave foránea** (como `access_log`): la prueba sobrevive a los borrados |
| `patient_id` | `uuid not null` | Sin llave foránea |
| `appointment_id` | `uuid` | Cita con la que llegó (reserva en línea). Sin llave foránea |
| `event` | `text not null default 'granted'`, `check in ('granted','revoked')` | Hoy solo se escribe `granted`; `revoked` queda para la revocación (T-031) |
| `occurred_at` | `timestamptz not null default now()` | UTC |
| `notice_version` | `text not null references privacy_notice_versions (version)` | |
| `channel` | `text not null`, `check in ('online_booking','in_clinic')` | Hoy solo `online_booking`; `in_clinic` queda para T-031 |
| `verification` | `text not null default 'unverified'`, `check in ('unverified','verified')` | Hoy siempre `unverified`; `verified` queda para T-029 |
| `recorded_by` | `uuid` | `auth.uid()` de quien lo registra con sesión; `null` en la reserva pública y en la migración |

Restricciones adicionales:

- `check (channel <> 'online_booking' or appointment_id is not null or notice_version = 'legacy')`.
- `check (channel <> 'in_clinic' or recorded_by is not null)`.

Sin nombres, teléfonos ni texto libre: solo ids, fechas y valores de catálogo.

- **"Quién":** el paciente (`patient_id`), por qué canal, quién lo capturó (`recorded_by`) y si se verificó
  la identidad (`verification`). El consentimiento de un representante (menores) queda como pregunta
  abierta: se agregaría una columna con valor por defecto, sin romper nada.
- **Verificación sin `update`:** las filas nunca cambian. Cuando exista T-029, la verificación se registra
  **como evento nuevo** (`verification = 'verified'`, mismo `appointment_id`) o la reserva registra el
  consentimiento al confirmarse el código. Lo decide el ADR de T-029; este diseño admite las dos.
- **Estado vigente de un paciente** = su evento más reciente (por `occurred_at`, luego `id`): consiente si
  es `granted`; no consiente si es `revoked` o no hay eventos. La regla está en el dominio
  (`currentConsent`) y en SQL (`privacy_consent_needs_new`, §3).
- **Permisos:** `revoke all` a `public`, `anon`, `authenticated`; `grant select` a `authenticated` con RLS
  `doctor_id = (select public.current_doctor_id())`. `service_role` solo lee. Sin políticas de escritura.
- **Protección (igual que `access_log`):** trigger `before update` que siempre falla
  (`privacy_consents_append_only`); `before delete` que falla si la fila tiene menos que el plazo de
  conservación (`privacy_consents_retention`); `before truncate` que siempre falla; `truncate` revocado a
  `service_role`.
- Índices: `(doctor_id, patient_id, occurred_at desc)` y BRIN en `occurred_at`.

### 3. Política: una función, valor conservador

```sql
-- 'per_booking' (cada reserva registra su consentimiento) | 'reuse_previous'
create function public.privacy_consent_policy() returns text
language sql stable set search_path = '' as $$ select 'per_booking' $$;
```

- **Por defecto `per_booking`** (instrucción del dueño). Cambiarla = una migración con `create or replace`
  de esta función. No hay espejo en TypeScript (no hace falta: ver §5).
- La aplica **una sola** función interna, `privacy_consent_needs_new(p_doctor uuid, p_patient uuid,
  p_patient_is_new boolean, p_version text) returns boolean`:
  - paciente nuevo → `true`;
  - `per_booking` → `true`;
  - `reuse_previous` → `false` solo si el evento más reciente del paciente es `granted` **con la misma
    versión** que se acepta ahora; si no hay eventos, el último es `revoked` o es de otra versión
    (incluida `legacy`) → `true`;
  - cualquier otro valor de la política → `raise exception 'invalid_consent_policy'` (falla cerrada).
- Con `reuse_previous`, la verificación no cuenta todavía (todo es `unverified`). Si el abogado exige que
  solo se reutilice un consentimiento verificado, se agrega la condición en esta misma función.
- Registrar en cada reserva **no modifica la ficha** (ADR 004 §8): agrega un evento ligado a la cita, sin
  tocar `patients`. Lo que afirma es cierto aunque no se haya verificado: "quien reservó con estos datos
  aceptó esta versión del aviso".

### 4. `book_appointment` (11 parámetros)

- Parámetro nuevo **al final**: `p_privacy_notice_version text`. Se borra la versión de 10 parámetros y se
  crea la de 11 (mismo patrón que el ADR 004 §7: no queda una entrada que reserve sin versión).
- Orden de validación: `consent_required` → **`notice_version_invalid`** (`privacy_notice_accepts` falso,
  incluidos `null`, `legacy` y versiones retiradas) → el resto como hoy.
- El `insert` del paciente nuevo ya no usa `privacy_consent_at`. El `insert` de la cita devuelve su id.
  Después:
  `if public.privacy_consent_needs_new(d.id, v_patient, v_is_new, p_privacy_notice_version) then insert into public.privacy_consents (doctor_id, patient_id, appointment_id, notice_version, channel) values (…, 'online_booking'); end if;`
  (`event`, `verification`, `occurred_at` por defecto; `recorded_by` = `null`).
- Todo en la misma transacción: si algo falla, no queda consentimiento sin cita ni cita sin consentimiento
  (con `per_booking`).
- El candado por médico ya serializa las reservas: no hay carrera en `reuse_previous`.

### 5. Formulario y UI: la casilla se exige siempre

- **Recomendación (decidida):** la casilla del aviso es obligatoria en **toda** reserva, sea cual sea la
  política. Razones: (a) el formulario público no sabe si quien reserva ya es paciente, y averiguarlo para
  ocultar la casilla **revelaría** que esa persona es paciente de ese médico; (b) pedirla no cuesta nada y
  sirve con cualquier respuesta legal; (c) la política solo decide si la base guarda un evento nuevo.
- La versión **no** viaja en el formulario: la action manda `PRIVACY_NOTICE_VERSION` del servidor. Quien
  llama directo a la API solo puede mandar una versión aceptada.
- Error nuevo `notice_version_invalid` → "El aviso de privacidad se actualizó. Actualiza la página para
  revisarlo y confirmar tu cita." con el mismo botón "Actualizar y reintentar" de `form_expired`. No se
  escribe en el log (es esperado durante un despliegue).
- El texto de la casilla y del aviso los propone `seguridad` (borrador para el abogado). El aviso muestra la
  versión y menciona que se guarda un registro del consentimiento (fecha, versión, canal), sin IP.

### 6. Ficha del paciente y capa de datos

- `DataSource.listConsentsForPatient(patientId: ID): Promise<PrivacyConsent[]>` (más reciente primero), en
  las dos fuentes y en `repository.ts`. Supabase: `select` sobre `privacy_consents` con RLS. Demo: eventos
  ficticios deterministas (`mock/consents.ts`).
- La ficha (`/patients/[id]`) muestra una tarjeta **Privacidad**: estado vigente (fecha, canal, versión,
  "sin verificar") y el historial. Ya registra la lectura con `recordView("patient")`: los consentimientos
  son parte de la ficha y **no** agregan otra lectura.

### 7. Bitácora (ADR 002)

- `access_log.entity` amplía su `check` con `consent`; `access_log_write` mapea `privacy_consents` →
  `consent` y toma `patient_id` de la fila. Trigger `after insert or delete` en `privacy_consents` (no hay
  `update`). Las reservas lo registran con origen `public_booking`.
- `record_view` no cambia (no hay pantalla de detalle de un consentimiento). En TypeScript,
  `ViewableEntity` pasa a una lista explícita (`"patient" | "appointment" | "transaction"`) para que
  `consent` no se cuele.

### 8. Conservación

- Plazo en un solo lugar: `privacy_consent_retention() returns interval` → `'5 years'` (igual que la
  bitácora; **pregunta abierta** para el abogado).
- `purge_privacy_consents(p_limit integer default 10000) returns integer` (`service_role`): borra filas más
  viejas que el plazo **solo si ya no son la prueba vigente**: hay un evento más reciente del mismo paciente
  o el paciente ya no existe. Se programa con `pg_cron` solo si la extensión está activa (patrón del ADR
  002 §4). Las primeras filas vencen en 2031.
- Borrar un paciente (derecho de cancelación) **no** borra sus eventos: sin llave foránea, quedan como
  prueba de que hubo consentimiento, sin datos personales directos. Pregunta abierta para el abogado.

### 9. Migración de lo existente

En la misma migración, **antes** de crear el trigger de la bitácora sobre la tabla nueva (no es un hecho
nuevo, no debe aparecer como "consentimiento registrado hoy"):

1. Un evento por paciente con `privacy_consent_at` no nulo: `granted`, `occurred_at = privacy_consent_at`,
   `notice_version = 'legacy'`, `channel = 'online_booking'` (el único que escribía la columna),
   `verification = 'unverified'`, `appointment_id` y `recorded_by` nulos.
2. Comprobación: si el número de eventos `legacy` no coincide con el de pacientes con fecha →
   `raise exception` (la migración entera se revierte).
3. `alter table public.patients drop column privacy_consent_at`.

### 10. Alcance

- **Entra en T-003:** lo de este documento con el canal `online_booking`.
- **Fuera (T-031):** consentimiento registrado por el médico en el consultorio (`in_clinic`, con
  `recorded_by`) y revocación (`revoked`) desde el panel. Necesita la respuesta a las preguntas 3 y 5 (el alta
  manual ya existe desde T-032, sin consentimiento). La tabla ya los admite: no hará falta cambiar el esquema.
- **Fuera (T-029):** `verified`.

## Riesgos aceptados

- Hasta T-029, todo consentimiento en línea es **sin verificar**: alguien puede reservar con los datos de
  otra persona y dejar un evento a su nombre. Lo que el evento dice es cierto (alguien aceptó con esos
  datos); su valor legal es la pregunta 2.
- Con `per_booking`, una reserva falsa sobre un paciente existente agrega un evento a su historial. No
  cambia su ficha y los topes del ADR 004 acotan el volumen.
- De antes de T-003 solo se conoce la **última** fecha de consentimiento de cada paciente, sin versión.
- **Nivel de confianza (revisión de seguridad, `entregas/T-003-seguridad.md` parte 2):** hoy el estado
  vigente (`currentConsent`, `privacy_consent_needs_new`) y la purga (§8) toman el evento más reciente sin
  mirar su canal ni su verificación. Basta mientras todo es `online_booking` sin verificar; en cuanto
  existan eventos `in_clinic` o `verified` (T-031, T-029), el estado vigente y la purga deberán **ponderar
  la confianza de cada evento**. Lo define el ADR de T-031 y lo revisa `seguridad` antes de implementar.
- **Revocación prometida:** el aviso dice que el consentimiento se puede revocar en el consultorio, pero el
  panel no puede registrarlo hasta T-031. **Bloquea recibir datos reales** hasta entonces.

## Consecuencias

- La prueba del consentimiento deja de sobrescribirse: cada evento guarda fecha, versión, canal, estado de
  verificación y la cita con la que llegó.
- Cambiar la política o el plazo es una migración de una línea; cambiar el aviso, dos migraciones y un
  despliegue (§1).
- `book_appointment` cambia de firma otra vez: migración y app en el **mismo despliegue y commit**.
- Toda vía nueva que registre consentimientos (consultorio, WhatsApp) escribe en `privacy_consents` con su
  canal; ninguna vuelve a guardar el consentimiento en `patients`.
- La política `per_booking` es **provisional**: cuando el dueño responda (preguntas 1 y 2), cambiarla es una
  migración con `create or replace` de `privacy_consent_policy()`, sin tocar el esquema ni la app.
- T-031 hereda dos requisitos: un ADR propio sobre estado vigente y purga según la confianza de cada evento
  (revisado por `seguridad`), y la revocación en el panel antes de recibir datos reales.
- La purga solo queda programada si `pg_cron` está activo al aplicar la migración; si no, se programa a mano
  (comando en `entregas/T-003-backend-supabase.md`). Lo primero vence en 2031.
- Este documento no es asesoría legal.
