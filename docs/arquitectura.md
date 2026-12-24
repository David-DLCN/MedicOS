# Arquitectura de MedicOS

Detalle del [`README.md`](../README.md). Describe el código de hoy; las decisiones con contexto y
alternativas están en [`docs/equipo/decisiones/`](equipo/decisiones).

## Rutas

| Ruta | Grupo | Qué es |
|---|---|---|
| `/dashboard`, `/appointments`, `/patients`, `/finance`, `/settings` | `(doctor)` | Las 5 secciones del menú del médico (`src/components/layout/nav-items.ts`) |
| `/appointments/[appointmentId]`, `/patients/[patientId]` | `(doctor)` | Detalle de cita y ficha del paciente (registran lectura) |
| `/patients/new` | `(doctor)` | Alta manual de paciente (T-032; no registra consentimiento) |
| `/finance/close` | `(doctor)` | Cierre de caja diario |
| `/settings/{profile,consultations,website,integrations,activity}` | `(doctor)` | Pestañas de Ajustes; `activity` es la bitácora |
| `/` y `/medicos` | `(public)` | Directorio de médicos publicados |
| `/medicos/[slug]`, `/medicos/[slug]/agendar` | `(public)` | Página del médico y reserva |
| `/cita/[token]`, `/cita/[token]/calendario` | `(public)` | Enlace privado de la cita y su archivo `.ics` |
| `/privacidad` | `(public)` | Aviso de privacidad (borrador, con su versión; ADR 005) |
| `/facturar/[token]` | — | Autofactura CFDI del paciente |
| `/receipts/[transactionId]` | — | Recibo de honorarios imprimible (registra lectura) |
| `/login`, `/onboarding`, `/restablecer`, `/auth/callback` | — | Cuentas (solo en vivo; en demo, las tres primeras redirigen al panel) |
| `/api/health` | — | Modo y estado de la configuración, sin valores secretos |

En vivo, `src/middleware.ts` manda a `/login` a quien no tiene sesión, salvo en las rutas públicas
(`PUBLIC_PREFIXES`).

## Capa de datos

```
página / cargador (src/features/*/get-*-data.ts)
  → src/lib/data/repository.ts        fachada única; memoiza con cache() lo que se pide varias veces
    → DataSource (src/lib/data/types.ts)
      → mock/source.ts                demo: conjunto ficticio determinista (mock/seed.ts, generate.ts)
      → supabase/source.ts            en vivo: consultas con RLS + mappers.ts a tipos de dominio
  → src/lib/domain/*                  cálculos puros sobre los tipos de dominio
```

- Escrituras: server actions en `src/features/**/actions.ts` (solo en vivo).
- Visitantes sin cuenta: nunca leen tablas; llaman funciones SQL `security definer` que devuelven lo
  mínimo (`public_doctors`, `public_doctor`, `public_busy`, `booking_form_stamp`, `book_appointment`,
  `booking_view`, `cancel_booking`, `self_invoice_context`).
- Límite por enlace ([ADR 003](equipo/decisiones/003-limites-de-frecuencia.md)): `booking_view`,
  `cancel_booking` y `self_invoice_context` cuentan las peticiones por cita o cobro (sin IP) y, al
  pasarse, responden `rate_limited`. La capa de datos lo entrega como `PublicLinkResult`; la página
  muestra "enlace pausado" y el `.ics` responde 429. En demo nunca limita.
- Demo: "hoy" fijo (`DEMO_NOW` en `src/lib/config.ts`) y zona `UTC` (`DEMO_TIME_ZONE`). Los pagos se
  derivan de las citas, así que cada ingreso corresponde a una consulta concreta.

## Protección en el borde

[ADR 007](equipo/decisiones/007-proteccion-en-el-borde.md). Hosting en Vercel. Capas, de afuera hacia
adentro: protección automática de la plataforma; reglas de firewall y límite de frecuencia por IP en las
rutas públicas (se configuran en el panel, guía en [`docs/despliegue/vercel.md`](despliegue/vercel.md));
`maxDuration = 15` en el layout raíz y en cada `route.ts`; `statement_timeout` por rol en Postgres
(`anon` **3 s**, `authenticated` **8 s**); y los límites de los ADR 003 y 004. Las páginas HTML no se
cachean (nonce de la CSP y datos de pacientes en enlaces con token).

## Reserva en línea contra abuso

[ADR 004](equipo/decisiones/004-reserva-publica-contra-abuso.md). `book_appointment` se puede llamar
directo a la API, así que los controles que importan viven **dentro** de la función; la server action
(`src/features/booking/actions.ts`) solo filtra antes y da mensajes claros.

- **Marca del formulario:** `booking_form_stamp` firma en la base (secreto que generó la migración, fuera
  del repositorio) la hora en que se abrió la página; la reserva exige entre 3 s y 12 h. Solo frena bots
  simples.
- **Validación estricta:** la misma regla en `src/lib/domain/booking-input.ts` y en SQL (nombres, celular,
  correo, nacimiento en la zona del consultorio, hora sobre la rejilla del widget).
- **Límites:** por médico (contador en `link_rate_limit`, alcances `booking_doctor` y
  `booking_doctor_day`) y por contacto dentro del médico (consultas sobre citas existentes). Sin IP ni
  datos personales nuevos.
- **Paciente existente:** se reutiliza solo con coincidencia exacta; la reserva no modifica su ficha. El
  consentimiento se registra aparte, como evento (ver "Consentimiento de datos de salud").
- **Campo trampa:** solo en la action, responde el error genérico sin llamar a la base.
- **Textos:** `src/features/booking/booking-errors.ts`; los topes por contacto comparten un mensaje
  genérico.
- **Punto de extensión:** `src/lib/integrations/booking-guards.ts` (captcha y verificación del teléfono,
  hoy no-op; T-028 y T-029).

## Alta manual de pacientes (T-032)

Plan en [`equipo/entregas/T-032-arquitecto.md`](equipo/entregas/T-032-arquitecto.md); migración
`20261211000000_manual_patient_creation`.

- **Función:** `create_patient` es `security definer` desde T-034 (nació `invoker`). Filtra siempre por el
  médico de la sesión, así que la búsqueda de duplicados y el alta quedan en su consultorio.
- **Quién escribe en `patients` (T-034):** `authenticated` y `anon` no tienen `insert` directo. Las altas
  son solo tres funciones: `book_appointment` (reserva), `create_patient` (alta manual) y
  `load_sample_data` (ejemplos, T-036: fichas, citas, cobros y facturas en una sola transacción; ids generados
  por la base, solo datos ficticios, solo con el consultorio vacío). El `update` está limitado a nombre,
  apellido, nacimiento, correo y celular.
- **Citas, cobros y facturas (T-036):** sin `insert` directo; se crean solo por funciones `security definer`
  (reserva y carga de ejemplos). `update` por columna (citas: tipo, horario, estado, modalidad, recordatorios
  y cancelación; cobros: monto, estado, método y liquidación; facturas: ninguna). `anon` no tiene privilegios
  en las tablas clínicas.
- **Validación:** `parsePersonFields` (`src/lib/domain/booking-input.ts`) es el núcleo común con la reserva.
  En SQL, `person_input_error` y `person_name_normalize` repiten las mismas reglas (dos copias hasta T-030,
  atadas por un juego de casos compartido).
- **Duplicado probable:** misma ficha del mismo consultorio con la misma fecha de nacimiento y los mismos 10
  dígitos de celular (sin mirar el nombre). Sin confirmación no crea: devuelve las 20 coincidencias más
  recientes. El médico confirma por id y la base crea solo si todas las mostradas estaban confirmadas
  (aviso y regla usan el mismo conjunto). Es
  un aviso, no un error: gemelos o familias pueden compartir celular y fecha.
- **Candado:** el mismo `pg_advisory_xact_lock` por médico que usa la reserva.
- **Bitácora:** la del trigger de `patients` (ADR 002): `create`, origen `app`. El aviso no escribe nada.
- **Consentimiento:** el alta **no registra consentimiento**. `create_patient` no tiene parámetro para ello y
  `authenticated` no puede escribir en `privacy_consents`; la ficha nueva dice "sin consentimiento registrado".
  La fase B de T-031 lo conecta después (tarjeta Privacidad) sin cambiar el alta; sigue esperando las
  preguntas 3 y 5 del ADR 005.
- **Demo:** `createPatient` avisa duplicados contra los pacientes ficticios y nunca guarda.

## Consentimiento de datos de salud

[ADR 005](equipo/decisiones/005-consentimiento-de-datos-de-salud.md). Cada consentimiento es un **evento**
en `privacy_consents` (de solo agregar); `patients` ya no guarda el consentimiento.

- **Evento:** paciente, cita con la que llegó, `granted`/`revoked`, fecha, versión del aviso, canal
  (`online_booking`; `in_clinic` en T-031) y verificación (`unverified`; `verified` en T-029). Solo ids,
  fechas y catálogos: sin nombres, texto libre, IP ni navegador.
- **Versión del aviso:** constante `PRIVACY_NOTICE_VERSION` en `src/lib/domain/privacy.ts`; la manda la
  action (nunca el formulario) y `book_appointment` la valida contra `privacy_notice_versions`. Si no se
  acepta, responde `notice_version_invalid` y el formulario ofrece "Actualizar y reintentar". Publicar un
  aviso nuevo: migración que agrega la versión → despliegue con la constante nueva → migración que retira
  la anterior (ADR 005 §1).
- **Política:** vive solo en `privacy_consent_policy()`. Hoy `per_booking` (cada reserva registra un
  evento), **provisional** hasta que responda el dueño; cambiarla es una migración de una línea. La casilla
  del formulario se exige siempre, sea cual sea la política.
- **Estado vigente:** el evento más reciente (`currentConsent` en el dominio, `privacy_consent_needs_new`
  en SQL). Todavía no pondera canal ni verificación: lo resuelve T-031.
- **Ficha:** tarjeta **Privacidad** en `/patients/[id]` (`listConsentsForPatient` en `DataSource`) con el
  estado vigente e historial; no registra otra lectura. En demo, eventos ficticios deterministas
  (`mock/consents.ts`).
- **Bitácora:** entidad `consent` (altas y borrados; no tiene lecturas propias).
- **Conservación:** 5 años por evento (`privacy_consent_retention()`); nadie edita ni borra filas recientes.
  La purga (`purge_privacy_consents`, `pg_cron`) conserva siempre el evento vigente de un paciente que
  existe. Lo primero vence en 2031.
- **Pendiente:** revocación y consentimiento en consultorio (T-031) antes de recibir datos reales: el aviso
  ya promete la revocación.

## Zona horaria

[ADR 001](equipo/decisiones/001-zona-horaria-por-consultorio.md). Fuente de verdad:
`clinics.time_zone`, limitada por un `check` a las 12 zonas de `src/lib/domain/time-zones.ts` (deben
coincidir). La zona se deduce de la ciudad. Llega a la UI en el contexto del consultorio y en las
vistas públicas; los componentes la reciben como prop. "Sumar días" son días de calendario del
consultorio, no 24 h. Agregar una zona exige migración y cambio en `time-zones.ts`.

## Bitácora de acceso

[ADR 002](equipo/decisiones/002-bitacora-de-acceso.md). Tabla `access_log` de solo agregar.

- **Cambios:** triggers en `patients`, `appointments`, `transactions` e `invoices` registran altas,
  ediciones (solo **nombres** de columnas) y borrados, vengan de la app, de las funciones públicas o de
  una cascada.
- **Lecturas:** abrir una ficha, un detalle de cita o un recibo llama a `recordView` (una vez por
  petición); los enlaces públicos de cita y autofactura registran dentro de su función SQL. Los
  listados no cuentan. Si no se puede registrar, la página no se muestra.
- **Duplicados:** una lectura por entidad cada minuto desde la app y cada **60 minutos** desde los
  enlaces públicos (ADR 003 §5).
- **Origen** de cada línea: app, reserva en línea, enlace de cita, enlace de factura o sistema.
- **Sin** nombres, valores, IP ni navegador.
- **5 años:** nadie edita ni borra filas recientes (ni la app ni la llave de servicio). La purga
  diaria necesita `pg_cron` (ver README); lo primero vence en diciembre de 2031.
- **Pantalla:** Ajustes › Actividad, solo lectura, filtros por tipo y paciente. En demo muestra una
  bitácora ficticia y `recordView` no guarda nada.

Reglas para código nuevo: toda tabla nueva con datos del paciente agrega el trigger; toda pantalla de
detalle de un paciente llama a `recordView`. Un `loading.tsx` en `(doctor)` o en la raíz haría que la
precarga de enlaces ejecute páginas de detalle: en ese caso, `prefetch={false}` en esos enlaces.

## Encabezados de seguridad

- `next.config.ts`: HSTS (solo producción), `X-Content-Type-Options`, `X-Frame-Options`,
  `Referrer-Policy: same-origin` (los enlaces llevan token en la ruta), `Permissions-Policy` y
  `Cross-Origin-Opener-Policy`.
- `src/middleware.ts`: `Content-Security-Policy` con un nonce nuevo por petición; scripts solo con
  nonce (`'strict-dynamic'`), sin marcos ni incrustación, `connect-src` propio más el origen de
  Supabase.
- **Por qué todo es dinámico:** una página prerenderizada saldría sin nonce y el navegador bloquearía
  sus scripts. Por eso `src/app/layout.tsx` llama a `connection()`. No quitarlo mientras la CSP use
  nonce.
- **Ampliar la política** (captcha, Storage, pagos): editar `contentSecurityPolicy()` en
  `src/middleware.ts` y, si hace falta, `Permissions-Policy` en `next.config.ts`. Lo revisa `seguridad`.

## Funciones del producto

- **Agenda:** día y semana, recordatorios simulados por WhatsApp (`src/lib/domain/reminders.ts`),
  importación de calendarios `.ics` como tiempo ocupado (`src/lib/calendar/ics.ts`). Plan con
  Doctoralia: [`docs/integraciones/doctoralia.md`](integraciones/doctoralia.md).
- **Pacientes:** listado con filtros, alta manual (`/patients/new`, T-032) y ficha con carpeta de documentos. Los archivos se guardan **solo
  en el navegador** (IndexedDB, `src/features/documents/document-store.ts`) hasta T-014.
- **Finanzas:** resumen por periodo, pendientes, cierre de caja (`src/lib/domain/cash-close.ts`) y
  recibos de honorarios (`src/lib/domain/receipts.ts`).
- **Facturación:** autofactura CFDI 4.0 del paciente (`src/lib/domain/invoicing.ts`); **no se timbra**
  hasta tener un PAC (T-016).
- **Reserva en línea:** las reglas (horario y rejilla, anticipación, choques, validación, marca del
  formulario, topes por médico y por contacto, versión del aviso y registro del consentimiento) viven en
  `book_appointment`, en la base de datos (ver "Reserva en línea contra abuso" y "Consentimiento de datos
  de salud").

## Pendiente de decidir

Proveedor de timbrado (PAC), pagos y planes, WhatsApp Business, monitoreo de errores, certificación
NOM-024 y qué pasa con la bitácora al cerrar una cuenta. Estado de cada una en
[`docs/equipo/TABLERO.md`](equipo/TABLERO.md).
