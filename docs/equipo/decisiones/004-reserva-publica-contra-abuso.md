# 004 · Reserva pública contra abuso (sin servicios de terceros)

**Fecha:** 2026-12-13 · **Estado:** aceptada (T-002, commit `7a140ef`; migración
`20261209000000_booking_abuse_guards.sql`) · **Afecta a:** backend-supabase, dominio, integraciones,
frontend, qa, seguridad. Amplía el ADR 003 (alcances nuevos en `link_rate_limit`).

## Contexto

- `book_appointment` (`security definer`, ejecutable por `anon`) es la única función pública que **crea**
  datos de pacientes: un paciente (o actualiza su consentimiento) y una cita, con un token de enlace
  privado. Versión vigente: `20261207000000_access_log.sql` (`20261208000000_link_rate_limit.sql` no la toca).
- La llama la server action `bookAppointment` (`src/features/booking/actions.ts`), pero **también se puede
  llamar directo** a la API de Supabase con la llave pública. Todo control que viva solo en Next lo salta
  quien llama directo. Los controles que importan van **dentro** de la función.
- Hoy la función valida consentimiento, médico publicado, tipo de consulta, nombre (2–80), teléfono
  (`+52` y 10 dígitos), correo, fecha de nacimiento, anticipación, horizonte, horario, choques y un tope de
  **3 reservas en línea pendientes por teléfono y médico**. No limita cuántas reservas recibe un médico,
  no exige que la hora caiga en la rejilla de horarios que ofrece el widget, acepta cualquier carácter en
  los nombres y compara la fecha de nacimiento con el día UTC (no el del consultorio).
- Abuso que importa: llenar la agenda de un médico con citas falsas (ocupa horarios reales), llenar su
  lista de pacientes con fichas basura (y la bitácora, que no se borra en 5 años), y fragmentar la agenda
  con horas fuera de la rejilla.
- Restricciones del dueño del producto para esta fase: **sin cuentas nuevas, sin pagos y sin secretos que
  él tenga que crear**. WhatsApp (T-013) y captcha de terceros no existen todavía. Sin IP (ADR 002 y 003).
- `pgcrypto` existe, pero en esquemas distintos según el entorno (Supabase lo tiene en `extensions`; el
  arnés de pruebas lo crea donde caiga). `sha256(bytea)` de `pg_catalog` está en todos.
- Las excepciones revierten la transacción completa (patrón del ADR 003): un contador que se toma dentro
  de `book_appointment` solo cuenta reservas que **se guardaron**. Los intentos fallidos no escriben nada.

## Opciones

**Dónde viven los controles**

1. Solo en la server action (Next). Se salta llamando directo a la API. **Descartada** como control
   principal; se usa solo para lo que no tiene sentido en SQL (campo trampa).
2. **En `book_appointment`**, con la action como primera capa (mensajes claros, nada de viajes inútiles a
   la base). **Elegida.**
3. Quitar `execute` a `anon` y reservar desde Next con una credencial de servidor. Cierra la API directa,
   pero exige configurar una llave secreta en el hosting (decisión del dueño). **Pospuesta**: es el paso
   obligado el día que haya captcha (ver §6).

**Clave de los límites**

1. **Por médico** (contador en `link_rate_limit`) y **por contacto dentro del médico** (consultas sobre
   las citas que ya existen). No guarda nada nuevo de nadie. **Elegida.**
2. Por teléfono o correo entre médicos (hash en `link_rate_limit`). Guarda un derivado del teléfono (dato
   personal; 10^10 valores, el hash se revierte), y el error revelaría que un número reserva con otros
   médicos. **Descartada.**
3. Por IP. Mismas razones que el ADR 003 (dato personal, CGNAT, Wi-Fi del consultorio, la base no ve la IP
   real). Si un día se quiere, va en el borde de la plataforma (T-027). **Descartada.**
4. Tope global de la plataforma. Una sola fila caliente y cualquiera podría pausar las reservas de todos
   los médicos. **Descartada.**

**Tiempo mínimo de llenado**

1. Hora sin firmar en un campo oculto. Se falsifica. Descartada.
2. Firma con un secreto en variables de entorno de Next. El dueño tendría que crearlo. Descartada.
3. Boleto guardado en una tabla (una fila por formulario abierto). Cualquiera llena la tabla abriendo
   formularios. Descartada.
4. **Marca firmada por la base**, con un secreto que **genera la propia migración** al aplicarse (no está
   en el repositorio y nadie lo crea a mano). Sin estado: no escribe nada al abrir el formulario.
   **Elegida.**

## Decisión

### 1. Marca del formulario (tiempo mínimo de llenado)

- Tabla `public.booking_guard_secret (id smallint primary key check (id = 1), secret bytea not null,
  created_at timestamptz not null default now())`. La migración inserta una fila con 32 bytes aleatorios
  (de `gen_random_uuid()`, núcleo de Postgres). RLS activada sin políticas; `revoke all` a `public`,
  `anon`, `authenticated` **y** `service_role`. Rotar = actualizar esa fila (las marcas abiertas dejan de
  valer y el paciente recarga).
- HMAC-SHA256 (RFC 2104) con `pg_catalog.sha256`, en una función interna. No depende de `pgcrypto`.
- Formato: `v1.<segundos unix>.<hmac en hex>`, firmado sobre `v1|<segundos>|<id del médico>`. El id del
  médico **no** va en la marca (no se expone): se recalcula con el médico del `slug`.
- `public.booking_form_stamp(p_slug text) returns text` (ejecutable por `anon`): marca para un médico
  publicado; `null` si no existe o no está publicado. No escribe nada.
- `book_appointment` exige la marca: **3 s** como mínimo y **12 h** como máximo desde que se emitió.
  Firma inválida, de otro médico, del futuro o vencida → `form_expired`. Demasiado reciente → `too_fast`
  (el paciente vuelve a confirmar y pasa, porque la marca ya envejeció).
- Alcance honesto: quien llama directo a la API puede pedir una marca y esperar 3 s. Esto frena bots
  simples y formularios enviados en ráfaga, no a un atacante dedicado. Los límites de §3 son los que
  acotan el daño.

### 2. Validación estricta (servidor y SQL, misma regla)

La regla se escribe una vez en el dominio (`src/lib/domain/booking-input.ts`) y se repite en SQL; `qa` las
prueba con la misma tabla de casos.

| Dato | Regla |
|---|---|
| Nombre y apellidos | NFC, espacios repetidos a uno, sin espacios al inicio/fin; **2–80** caracteres; empieza con letra; solo letras latinas (A–Z, Latin-1 y Latin Extended-A: acentos, ñ, ü), espacio, apóstrofo (`'` `’`), guion y punto. Se guarda normalizado. |
| Celular | `+52` y 10 dígitos que no empiezan con 0; se rechazan 10 dígitos iguales. |
| Correo (opcional) | minúsculas, sin espacios; ≤ 254; parte local ≤ 64 de `[a-z0-9._%+-]`; dominio con al menos un punto, etiquetas `[a-z0-9-]`. |
| Fecha de nacimiento | `AAAA-MM-DD` real; **no posterior a hoy en la zona del consultorio**; como máximo 120 años atrás. |
| Hora de la cita | sin segundos; dentro de un bloque del horario **y sobre la rejilla** del widget (cada 15 min si la consulta dura ≤ 15 min; cada 30 min si no: `slotStep` en `availability.ts`). Fuera de rejilla → `invalid_time`. |
| Médico, tipo de consulta | `slug` con el formato de `isValidSlug`; id con formato uuid (en la action, antes de ir a la base). |
| Consentimiento | exactamente marcado (`on`). |

En la action, la fecha de nacimiento se compara con el día UTC (siempre igual o posterior al de México):
es solo un filtro previo; la base decide con la zona del consultorio.

### 3. Límites dentro de `book_appointment`

Se evalúan **después** de validar y de tomar el candado por médico que ya existe, y **antes** de insertar.

| Límite | Clave | Umbral | Error |
|---|---|---|---|
| Reservas en línea por médico | `link_rate_limit`, alcance `booking_doctor`, id del médico | **20 por hora** (ventana fija) | `rate_limited` (detail = segundos) |
| Reservas en línea por médico, por día | alcance `booking_doctor_day`, id del médico | **60 por 24 h** (ventana fija) | `rate_limited` |
| Pendientes por teléfono y médico (ya existe) | citas `marketplace` futuras `scheduled`/`confirmed` | **3** | `too_many_bookings` |
| Pendientes por correo y médico (nuevo; solo si hay correo) | igual, por `patients.email` | **3** | `too_many_bookings` |
| Reservas recientes por teléfono y médico (nuevo) | citas `marketplace` creadas en las últimas 24 h, **cualquier estado** (incluye canceladas) | **5** | `too_many_recent_bookings` |

- Umbrales de contador en `link_rate_limit_take` (un solo lugar, ADR 003 §2); los de consulta, en
  `book_appointment`. Constantes espejo en `BOOKING_LIMITS` del dominio (informativas, nunca para decidir).
- `link_rate_limit`: el `check` de `scope` se amplía con los dos alcances nuevos. La purga pasa a borrar
  filas de más de **2 días** (la ventana más larga es de 1 día).
- Índice parcial nuevo en `appointments (doctor_id, created_at) where channel = 'marketplace'` para el
  límite de recientes.
- Uso legítimo esperado de un médico independiente: pocas reservas en línea por hora. 20/h y 60/día dejan
  margen; si un médico lo necesita, se ajusta en la función.
- Consecuencia aceptada: alguien podría agotar el cupo de un médico y pausar sus reservas en línea un rato
  (ver "Riesgos aceptados").

### 4. Campo trampa (solo en Next)

- Un campo de texto extra en el formulario, oculto a la vista y a la navegación por teclado
  (`tabIndex={-1}`, `autoComplete="off"`, contenedor `aria-hidden`), con nombre poco común para que el
  autocompletado no lo llene. Si llega con valor, la action responde el error genérico ("No pudimos
  agendar tu cita…"), **sin** llamar a la base y **sin** escribir en el log.
- No va en SQL: quien llama directo a la API no lo envía.

### 5. Errores y mensajes

Códigos nuevos de `book_appointment`: `form_expired`, `too_fast`, `invalid_time`, `rate_limited`,
`too_many_recent_bookings`. La action los traduce con `src/features/booking/booking-errors.ts` (fuente de
los textos; los esperados no se escriben en el log):

| Código | Mensaje | Vuelve a elegir horario |
|---|---|---|
| `form_expired` | "Esta página ya expiró. Actualízala para confirmar tu cita." | no |
| `too_fast` | "Revisa tus datos y vuelve a confirmar." | no |
| `invalid_time` | "Ese horario no está disponible. Elige otro." | sí |
| `rate_limited` | "Este consultorio recibió muchas reservas en poco tiempo. Intenta más tarde o llama al consultorio." | no |
| `too_many_bookings` | "No pudimos agendar esta cita en línea. Llama al consultorio para agendar." | no |
| `too_many_recent_bookings` | "No pudimos agendar esta cita en línea. Llama al consultorio para agendar." | no |

- Los dos topes por contacto comparten un texto genérico (revisión de seguridad, T-002.7): la respuesta no
  dice cuál se aplicó ni habla de citas que ya existen. `rate_limited` no muestra los segundos de espera.
- Errores inesperados, campo trampa con valor o captcha fallido: "No pudimos agendar tu cita. Intenta de
  nuevo en un momento." (`BOOKING_GENERIC_ERROR`).

### 6. Punto de extensión: captcha y verificación del teléfono

`src/lib/integrations/booking-guards.ts` (dueño: `integraciones`), solo servidor:

```ts
export type HumanCheckResult = { ok: true } | { ok: false; reason: "missing" | "failed" | "unavailable" };

export interface HumanCheck {
  /** "none" hoy; un proveedor real cuando el dueño cree la cuenta (T-028). */
  readonly provider: "none";
  /** Campo del formulario con la respuesta del widget; null si no hay widget. */
  readonly formField: string | null;
  verify(answer: string | null): Promise<HumanCheckResult>;
}

export type PhoneCheckStart =
  | { status: "not_required" }
  | { status: "code_sent"; expiresAt: string }
  | { status: "unavailable" };

export interface PhoneVerifier {
  /** "none" hoy; "whatsapp" con T-013 (T-029). */
  readonly provider: "none";
  start(input: { bookingToken: string; phone: string }): Promise<PhoneCheckStart>;
}

export function getBookingGuards(): { humanCheck: HumanCheck; phoneVerifier: PhoneVerifier };
```

- Hoy `getBookingGuards()` devuelve los adaptadores **no-op** (siempre `ok` / `not_required`), en demo y en
  vivo. Sin variables de entorno nuevas. La action ya los llama en su lugar definitivo: `humanCheck.verify`
  antes de la base; `phoneVerifier.start` después de reservar y antes de redirigir.
- Lo que **cada uno exigirá** al activarse (cada uno con su ADR):
  - **Captcha (T-028):** la verificación ocurre en el servidor con la llave secreta del proveedor, así que
    solo protege si la reserva deja de ser ejecutable por `anon` y pasa por el servidor (opción 3 de
    "Dónde viven"). Requiere cuenta del proveedor, su llave, una credencial de servidor en el hosting y
    abrir la CSP al dominio del widget.
  - **Verificación del teléfono (T-029, depende de T-013):** se hace cumplir en la base: la cita en línea
    nace "por verificar", no ocupa el horario más que unos minutos y se confirma con una función pública
    que recibe el token y el código (código guardado con hash, vida corta, intentos limitados con un
    alcance nuevo de `link_rate_limit`). La action solo pide el envío.

### 7. Firma, permisos y despliegue

- `book_appointment` gana `p_form_stamp text` como **último** parámetro. Cambia la firma: la migración
  borra la versión de 9 parámetros y crea la de 10 (`security definer`, `search_path = ''`, origen
  `public_booking` en `SET`, `execute` solo para `anon` y `authenticated`). Así no queda una puerta sin marca.
- Funciones internas nuevas (HMAC, verificación y emisión de la marca para un médico y una hora): sin
  `execute` para `anon`, `authenticated` ni `service_role`.
- La migración y el código van en el **mismo despliegue y el mismo commit**: entre que se aplica la
  migración y sube la app, las reservas fallan con el error genérico.

### 8. Paciente existente (revisión de seguridad, T-002.7)

- La reserva reutiliza la ficha de un paciente del médico **solo** si coinciden exactamente el teléfono, la
  fecha de nacimiento y el nombre ya normalizado (una familia puede compartir teléfono). Si no, crea una
  ficha nueva con el consentimiento de esa reserva. Comparar también el apellido queda en T-030.
- Una reserva sin verificar **no modifica** la ficha ni el consentimiento registrado de un paciente que ya
  existe: la cita se le une y nada más. Actualizar datos o registrar un consentimiento nuevo desde la
  reserva se resuelve con T-029 (teléfono verificado) y T-003 (registro de consentimiento).

## Riesgos aceptados

- **Cupo por médico agotable:** alguien puede agotar a propósito el cupo de reservas en línea de un médico
  y pausarlas un rato, o agotar los topes de un contacto y bloquear sus reservas en línea con ese médico. Se
  acepta frente al daño que acotan (agenda llena de citas falsas); el teléfono del consultorio sigue
  funcionando. Se mitiga con protección en el borde (T-027), captcha (T-028) y verificación del teléfono
  (T-029).
- **Marca del formulario:** solo frena bots simples y envíos en ráfaga; no detiene a un atacante dedicado.
- **Sin verificación del teléfono** hasta T-029: la reserva acepta datos de terceros.

## Consecuencias

- Los controles que importan (límites, validación, marca, rejilla) viven en la base: cubren Next y la API
  directa, sin cuentas, sin pagos, sin IP y sin datos personales nuevos.
- La página `/medicos/[slug]/agendar` hace una llamada más a la base (`booking_form_stamp`, sin escrituras).
- Nombres fuera del alfabeto latino se rechazan. Si aparecen pacientes con otros alfabetos, se amplía la
  regla en el dominio y en SQL a la vez.
- Ninguno de estos controles comprueba que el teléfono sea de quien reserva: eso llega con T-029. Hasta
  entonces la reserva en línea sigue sin verificar.
- El secreto de la marca vive en la base (y en sus respaldos). Si se filtrara, solo permite saltar el
  tiempo mínimo; se rota con un `update`.
- Agregar un alcance a `link_rate_limit` sigue el ADR 003: ampliar el `check` y los umbrales en una
  migración nueva.
- Este documento no es asesoría legal.
