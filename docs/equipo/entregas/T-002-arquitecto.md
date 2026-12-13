# T-002 · Reserva pública contra abuso · arquitecto

**Estado:** hecha (plan). T-002 queda `en curso`.
**Archivos cambiados:** `docs/equipo/decisiones/004-reserva-publica-contra-abuso.md`, `docs/equipo/TABLERO.md`,
esta nota.
**Qué hice:** revisé `book_appointment` (versión vigente en `20261207000000_access_log.sql`), la tabla y las
funciones de `20261208000000_link_rate_limit.sql`, `features/booking/actions.ts`, `booking-form.tsx`,
`booking-widget.tsx`, la página `/medicos/[slug]/agendar`, `lib/data/types.ts`, las dos fuentes,
`supabase/rate-limit.ts`, `data/ids.ts`, `domain/phone.ts`, `domain/booking.ts`, `domain/availability.ts`
y `tests/db/helpers.ts` / `public-booking.db.test.ts`. Escribí el ADR 004 y dividí la tarea en T-002.1 a T-002.7.
**Cómo lo verifiqué:** lectura de código y búsquedas (`book_appointment`, `pgcrypto`, `slotStep`,
`serverActions`). No cambié código.

## Lo que encontré

- `book_appointment` es ejecutable por `anon`: todo control que viva solo en la action se salta. Lo
  importante va en SQL; la action solo filtra antes (mensajes claros, menos viajes a la base) y pone el
  campo trampa.
- La action manda `typeId` sin validar su formato: un valor mal formado llega a la base y se escribe en
  el log del servidor (mismo caso que `cancelBooking` antes de `isUuid`).
- SQL acepta teléfonos que empiezan con 0 (el dominio no) y horas fuera de la rejilla del widget; la
  fecha de nacimiento se compara con el día UTC (ya anotado en T-001).
- `pgcrypto` está en esquemas distintos en Supabase y en el arnés; con `search_path = ''` no se puede
  nombrar igual en ambos. Por eso el HMAC se arma con `pg_catalog.sha256`.
- `link_rate_limit_take` revierte con la transacción: dentro de la reserva solo cuenta reservas guardadas.
  Es lo que queremos (los intentos fallidos no escriben nada).

## Contrato (para todos)

### SQL (`supabase/migrations/20261209000000_booking_abuse_guards.sql`)

| Objeto | Firma | Permisos | Nota |
|---|---|---|---|
| Tabla `public.booking_guard_secret` | `id smallint pk check (id = 1)`, `secret bytea not null`, `created_at timestamptz not null default now()` | RLS sin políticas; `revoke all` a `public`, `anon`, `authenticated`, `service_role` | La migración inserta 32 bytes aleatorios de `gen_random_uuid()` |
| `public.booking_stamp_mac(p_message text) returns text` | HMAC-SHA256 (RFC 2104) en hex con el secreto de la tabla; `stable` | sin `execute` para la app ni `service_role` | Solo `pg_catalog.sha256` |
| `public.booking_form_stamp_for(p_doctor uuid, p_issued_at timestamptz) returns text` | `v1.<segundos>.<hmac>` sobre `v1\|<segundos>\|<doctor>` | sin `execute` para la app ni `service_role` | La usan la pública y las pruebas (como dueño) |
| `public.booking_form_stamp(p_slug text) returns text` | marca para médico publicado; `null` si no | `execute` a `anon`, `authenticated` | `stable`, `security definer`, `search_path = ''`, no escribe |
| `public.booking_form_stamp_check(p_doctor uuid, p_stamp text) returns text` | `'ok'`, `'too_fast'` o `'form_expired'` | sin `execute` para la app ni `service_role` | Formato con regex y largo ≤ 100 antes de calcular; comparación de la firma completa |
| `public.book_appointment(p_slug text, p_consultation_type_id uuid, p_starts_at timestamptz, p_first_name text, p_last_name text, p_date_of_birth date, p_phone text, p_email text, p_privacy_consent boolean, p_form_stamp text) returns uuid` | `drop` de la de 9 parámetros, `create` de la de 10 | `execute` solo `anon`, `authenticated` | `security definer`, `volatile`, `search_path = ''`, `set medicos.access_origin = 'public_booking'` |
| `link_rate_limit` | `check (scope in ('booking_link','invoice_link','booking_doctor','booking_doctor_day'))` | sin cambio | |
| `link_rate_limit_take` | `create or replace`: `booking_doctor` 20 / 60 min, `booking_doctor_day` 60 / 1 día | sin cambio | |
| `purge_link_rate_limit` | `create or replace`: filas de más de **2 días** | sin cambio | |
| Índice | `appointments (doctor_id, created_at) where channel = 'marketplace'` | — | Límite de recientes |

Orden dentro de `book_appointment` (los errores nuevos en **negrita**):

1. `consent_required` → `doctor_not_found` → **`form_expired` / `too_fast`** (marca) → `type_not_found`.
2. Normalizar nombres (NFC, espacios) → `invalid_name`; `invalid_phone`; `invalid_email`;
   `invalid_birth_date` (hoy en `d.time_zone`, ≤ 120 años).
3. `too_soon`, `too_far`; **`invalid_time`** (segundos ≠ 0 o fuera de la rejilla `slotStep` desde el inicio
   del bloque); `outside_hours`.
4. Candado por médico (el que ya existe) → `slot_taken` → `too_many_bookings` (teléfono **y**, si hay,
   correo) → **`too_many_recent_bookings`** → **`rate_limited`** (`booking_doctor`, luego
   `booking_doctor_day`; `detail` = segundos).
5. Paciente e inserciones como hoy (con nombres normalizados).

Comentario de cabecera de la migración: qué agrega, que no guarda IP ni datos personales nuevos, que el
secreto lo crea la migración y no está en el repositorio, cómo rotarlo (`update` de la fila) y que la app
debe subir en el mismo despliegue.

### TypeScript

`src/lib/domain/booking-input.ts` (nuevo, puro):

```ts
export const BOOKING_LIMITS = {
  activePerContact: 3,
  recentPerPhone: 5, // 24 h, cualquier estado
  doctorPerHour: 20,
  doctorPerDay: 60,
  minFillSeconds: 3,
  stampMaxHours: 12,
} as const; // espejo de SQL: solo para textos

export type BookingField = "firstName" | "lastName" | "birthDate" | "phone" | "email" | "consent";

export interface BookingInput {
  slug: string;
  typeId: ID;
  startsAt: ISODateTime; // toISOString(), sin segundos
  firstName: string; // normalizado
  lastName: string;
  birthDate: ISODate;
  phone: string; // E.164
  email: string; // "" o minúsculas
  stamp: string;
}

export type BookingInputResult =
  | { ok: true; value: BookingInput }
  | { ok: false; fields: Partial<Record<BookingField, string>> } // datos del paciente
  | { ok: false; slot: true }; // horario, slug o tipo mal formados: volver a elegir

export function normalizePersonName(value: string): string;
export function isValidPersonName(value: string): boolean;
export function isValidBookingEmail(value: string): boolean;
export function isPlausibleMxPhone(e164: string): boolean;
/** `todayIso`: día límite para la fecha de nacimiento (la action pasa el día UTC). */
export function parseBookingInput(raw: Record<string, string>, todayIso: ISODate): BookingInputResult;
```

Los textos de error de campo salen de aquí (los mismos de hoy). `parseBookingInput` usa `isUuid`
(`lib/data/ids.ts` es de backend: si `dominio` no debe importar de `lib/data`, mover `isUuid` a
`lib/domain/ids.ts` y reexportarlo desde `lib/data/ids.ts`; lo coordina `dominio` con `backend-supabase`),
`isValidSlug`, `toE164Mx`.

`src/lib/data/types.ts` → `DataSource`:

```ts
/** Signed form stamp for the booking page (ADR 004); null if the doctor is not bookable. */
getBookingFormStamp(slug: string): Promise<string | null>;
```

Supabase: `rpc("booking_form_stamp")`. Demo: `"demo"` si el médico existe y está publicado, si no `null`.
`repository.ts` la reexporta.

`src/lib/integrations/booking-guards.ts`: interfaces del ADR 004 §6 (`HumanCheck`, `PhoneVerifier`,
`getBookingGuards`), adaptadores no-op, `import "server-only"`.

`BookingFormState` no cambia de forma (sigue `error`, `fields`, `slotTaken`).

## Flujo de datos

```
GET /medicos/[slug]/agendar
  └─ getPublicDoctor(slug) + getBookingFormStamp(slug) ─> rpc booking_form_stamp ─> "v1.<s>.<hmac>"
       └─ <BookingForm stamp=…>  (input oculto "stamp" + campo trampa)

POST (server action bookAppointment)
  1. campo trampa con valor ─────────────> error genérico (sin base, sin log)
  2. parseBookingInput ──────────────────> fields / slotTaken
  3. guards.humanCheck.verify (no-op) ───> ok
  4. demo: reglas del widget, token demo │ vivo: rpc book_appointment(…, p_form_stamp)
        └─ marca → validación → rejilla → candado → choques → topes por contacto → contador por médico → insert
  5. error esperado ─> mensaje del ADR §5 (sin log) · otro ─> genérico + log
  6. guards.phoneVerifier.start (no-op: not_required) ─> redirect /cita/<token>?nueva=1
```

## Subtareas, orden y paralelo

```
T-002.1 backend (migración) ─────────────┐
T-002.2 dominio (validación pura) ───────┼─> T-002.4 backend (datos y action) ─> T-002.5 frontend ─┐
T-002.3 integraciones (punto de ext.) ───┘                                                          │
T-002.1 ──────────────────────────────────> T-002.6 qa (SQL desde ya; unitarias tras T-002.2/.4) ───┴─> T-002.7 seguridad → revisor → 1 commit → T-002.8 arquitecto (docs)
```

- T-002.1, T-002.2 y T-002.3 en **paralelo** (no comparten archivos; el contrato está arriba).
- **Un solo commit** para T-002.1 a T-002.7: la firma de `book_appointment` cambia y la action debe
  cambiar con ella.

### T-002.1 · backend-supabase · migración

Archivo: `supabase/migrations/20261209000000_booking_abuse_guards.sql` (o la fecha siguiente a la última
migración al empezar). Todo lo de "Contrato · SQL". Parte de la versión de `book_appointment` de
`20261207000000_access_log.sql`; conserva intactos candado, origen, choques e inserciones. Verificar que
`normalize(…, NFC)` funciona en el arnés (codificación UTF8) y que las clases de letras por rango de código
se comportan igual en Supabase y en el arnés.
**Terminado:** migraciones limpias en el arnés; comprobación manual de marca válida/vieja/reciente/de otro
médico, de 21 reservas seguidas en un médico y del vector de prueba HMAC de RFC 4231 (caso 2);
`test:db` en verde salvo lo que cambia por la firma (lo ajusta qa); nota `entregas/T-002-backend-supabase.md`.

### T-002.2 · dominio · validación pura

Archivos: `src/lib/domain/booking-input.ts` (nuevo); si hace falta, `src/lib/domain/phone.ts`
(`isPlausibleMxPhone`) y `src/lib/domain/ids.ts`. Regla exacta del ADR 004 §2, idéntica a la de SQL.
**Terminado:** `tsc` y `lint` en verde; tabla de ejemplos válidos e inválidos en la nota para que qa la
use en ambos lados; nota `entregas/T-002-dominio.md`.

### T-002.3 · integraciones · punto de extensión

Archivos: `src/lib/integrations/booking-guards.ts` (nuevo), `docs/integraciones/verificacion-de-reserva.md`
(nuevo, breve: contrato, qué exige cada proveedor al activarse —ADR 004 §6—, que hoy es no-op).
Sin dependencias nuevas, sin variables de entorno, sin llamadas de red.
**Terminado:** `tsc` y `lint` en verde; nota `entregas/T-002-integraciones.md`.

### T-002.4 · backend-supabase · datos y action

Archivos: `src/lib/data/types.ts`, `src/lib/data/repository.ts`, `src/lib/data/supabase/source.ts`,
`src/lib/data/mock/source.ts`, `src/features/booking/actions.ts`.
- `getBookingFormStamp` en ambas fuentes y en el repositorio.
- `bookAppointment`: campo trampa (nombre acordado con frontend, p. ej. `sitio_web`) → error genérico sin
  log; `parseBookingInput(raw, día UTC)`; `getBookingGuards().humanCheck.verify(null)`; `rpc` con
  `p_form_stamp`; mapa de errores del ADR §5 (texto de `too_many_bookings` con `BOOKING_LIMITS`);
  `invalid_time` en `SLOT_CODES`; `rate_limited` con `rateLimitSeconds` (solo para reconocerlo; el mensaje
  no muestra segundos); `phoneVerifier.start` antes del `redirect`. En demo: mismo campo trampa y
  `parseBookingInput`; la marca no se comprueba.
- Corregir el comentario "Codes raised by book_appointment" para que apunte a la migración nueva.
**Terminado:** `tsc`, `lint`, `build` en verde junto con T-002.5; nota en `entregas/T-002-backend-supabase.md`.

### T-002.5 · frontend · formulario

Archivos: `src/app/(public)/medicos/[slug]/agendar/page.tsx` (pide la marca; si es `null`, mismo
`redirect` que hoy), `src/features/booking/booking-form.tsx` (prop `stamp` en input oculto; campo trampa
no controlado, fuera de la vista, `tabIndex={-1}`, `autoComplete="off"`, contenedor `aria-hidden`, sin
etiqueta visible). Sin cambios visuales para el paciente.
**Terminado:** guía de diseño; escritorio y 390 px sin scroll horizontal; con lector de pantalla y
teclado el campo trampa no aparece; `tsc`, `lint`, `build`; nota `entregas/T-002-frontend.md`.

### T-002.6 · qa · pruebas

Archivos: `tests/db/booking-guards.db.test.ts` (nuevo), `tests/db/helpers.ts` (`bookingArgs` con marca:
el dueño la obtiene con `booking_form_stamp_for(doctor, now() - interval '1 minute')`),
`tests/db/access-log.db.test.ts` y `tests/db/rls.db.test.ts` (firma nueva y funciones/tabla nuevas en las
listas de permisos), `tests/domain/booking-input.test.ts` (nuevo), `tests/domain/mock-public-links.test.ts`
o similar (marca en demo).

| # | Caso | Esperado |
|---|---|---|
| 1 | Reserva con marca válida de hace 1 min | token; paciente y cita creados |
| 2 | Sin marca, texto basura, firma alterada, marca de otro médico, marca del futuro | `form_expired`; nada escrito |
| 3 | Marca de hace 1 s / de hace 12 h + 1 s | `too_fast` / `form_expired` |
| 4 | `booking_form_stamp` (anon) médico publicado / sin publicar / inexistente | texto `v1.<n>.<64 hex>` / `null` / `null`; ninguna fila nueva en ninguna tabla |
| 5 | `booking_stamp_mac` con la clave y el mensaje del caso 2 de RFC 4231 (dueño: cambia el secreto dentro de una transacción y la revierte) | `5bdcc146…3843` |
| 6 | `anon`, `authenticated`, `service_role`: leer/escribir `booking_guard_secret`; `execute` de las funciones internas | `permission denied` |
| 7 | Nombres válidos: "María José", "O'Connor", "De la Garza-Ruiz", "Ma. Guadalupe", "Núñez", "  Ana   Sofía " | aceptados; se guardan normalizados ("Ana Sofía") |
| 8 | Nombres inválidos: con dígitos, `<`, `@`, `/`, salto de línea, 1 letra, 81 caracteres, solo espacios, que empieza con guion | `invalid_name` |
| 9 | Teléfono `+520123456789`, `+521111111111`, `+52812345678` | `invalid_phone` |
| 10 | Correo con parte local de 65, sin punto en el dominio, con espacio; en mayúsculas | `invalid_email`; el de mayúsculas se guarda en minúsculas |
| 11 | Nacimiento "mañana" en el consultorio cuando en UTC ya es ese día (Tijuana, noche); 121 años atrás | `invalid_birth_date` en ambos |
| 12 | Hora 09:07, 09:00:30; 09:15 en consulta de 30 min; 09:15 en consulta de 15 min; día de cambio de horario en Tijuana | `invalid_time` ×3; aceptada; la rejilla coincide con `availableDays` |
| 13 | 3 pendientes con el mismo correo y teléfonos distintos; 4.ª | `too_many_bookings`; correo vacío no cuenta |
| 14 | 5 reservas del mismo teléfono en 24 h (2 canceladas); 6.ª; con una de hace 25 h (dueño cambia `created_at`) | `too_many_recent_bookings`; la de 25 h no cuenta |
| 15 | 20 reservas en un médico (teléfonos distintos); 21.ª | `rate_limited`, `detail` entero 1–3600; `hits` sigue en 20; sin paciente ni cita nuevos; otro médico reserva normal |
| 16 | `booking_doctor_day` con `hits = 60` (dueño) | `rate_limited` |
| 17 | Reservas que fallan (`slot_taken`, `invalid_name`, `too_fast`) | no cambian ningún contador |
| 18 | Purga con filas de hace 30 h y de hace 3 días | borra solo la de 3 días |
| 19 | Catálogo: solo existe `book_appointment` de 10 parámetros, `security definer`, `search_path = ''`, `execute` para `anon` | como se indica; la de 9 no existe |
| 20 | Bitácora: reserva crea `create` de paciente y cita con origen `public_booking` | igual que antes |
| 21 | Dominio: `parseBookingInput` con la misma tabla de 7–12 (fecha con día UTC) + `typeId`/`slug`/`startsAt` mal formados → `slot: true` | coincide con SQL |
| 22 | Demo: `getBookingFormStamp` publicado / inexistente | `"demo"` / `null` |
| 23 | Pruebas existentes (`public-booking`, `access-log`, `rls`, `time-zone`, `link-rate-limit`, `cross-references`) | en verde |

Mutación (al menos): quitar la comprobación de marca; tomar el contador antes de validar; dejar viva la
firma de 9 parámetros; aceptar horas fuera de rejilla.
Punta a punta (T-010, no aquí): campo trampa con valor → error; envío en menos de 3 s → "vuelve a confirmar".
**Terminado:** `npm test` y `MEDICOS_REQUIRE_DB=1 npm run test:db` en verde; nota `entregas/T-002-qa.md`.

### T-002.7 · seguridad · revisión

Migración (permisos, `search_path`, que el secreto no se pueda leer desde ningún rol de la app, HMAC y
comparación, orden de candados, que no queden funciones públicas sin marca), mensajes (que no revelen más
que hoy), campo trampa (accesibilidad sin romper), y si el aviso de privacidad necesita cambio (no se
guarda nada personal nuevo). Hallazgos sensibles solo en el resumen al líder técnico.

### T-002.8 · arquitecto · docs (después del commit)

`docs/arquitectura.md` (reserva en línea y sus controles), línea en `README.md` y ADR 004 a "aceptada".

## Pendiente / riesgos

- **Sin verificación del teléfono** la reserva sigue aceptando datos de terceros; se cierra con T-029.
- **API directa:** la marca solo frena bots simples; los límites por médico y por contacto acotan el daño.
- **Cupo por médico agotable:** alguien puede pausar las reservas en línea de un médico un rato. Aceptado
  (ver ADR §3); monitorear con el médico piloto.
- **Despliegue:** migración y app juntas; entre una y otra las reservas fallan.
- **Nombres no latinos:** rechazados; se amplía si aparece el caso.
- **Captcha real (T-028)** obliga a sacar la reserva de `anon` y a una credencial de servidor.

## Solicitudes a otros agentes

- `backend-supabase`: T-002.1 y T-002.4.
- `dominio`: T-002.2 (y acordar con backend dónde vive `isUuid`).
- `integraciones`: T-002.3.
- `frontend`: T-002.5.
- `qa`: T-002.6; en T-010, los dos casos de punta a punta.
- `seguridad`: T-002.7.
- `revisor`: un solo commit; que no quede `book_appointment` de 9 parámetros y que toda función pública
  que cree datos exija la marca y tome el contador antes de insertar.

## Cierre (T-002.8)

Tras el commit `7a140ef`: ADR 004 en **aceptada**, con los textos de `booking-errors.ts` (§5), la regla del
paciente existente de la revisión de seguridad (§8) y los riesgos aceptados; enlazado desde
`docs/arquitectura.md` (sección "Reserva en línea contra abuso") y `README.md` (seguridad y tabla de
migraciones). Comparar también el apellido al reutilizar la ficha queda en T-030.

## Preguntas para el dueño del producto

1. **Umbrales:** 20 reservas en línea por hora y 60 por día por médico; 3 pendientes por celular o correo;
   5 reservas en 24 h por celular. ¿De acuerdo, o algún médico piloto recibe más?
2. **Nombres:** solo alfabeto latino (con acentos, ñ, ü). ¿Esperas pacientes con nombres en otro alfabeto?
3. **Captcha (T-028):** cuando quieras activarlo hará falta una cuenta del proveedor que elijas y
   configurar una llave de servidor en el hosting. No se elige ninguno ahora.
4. **Verificación por WhatsApp (T-029):** depende de la cuenta de WhatsApp Business (T-013).
5. Siguen abiertas las de T-026: proveedor y plan de producción (protección en el borde, T-027).
