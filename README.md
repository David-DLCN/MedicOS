# MedicOS

Agenda, finanzas y facturación para médicos independientes del norte de México.

> **Estado:** prototipo. Panel del médico (Panel, Citas, Pacientes, Finanzas, Ajustes) y lado del
> paciente (directorio, página del médico, reserva en línea, enlace de cita, autofactura). **No hay
> datos reales de pacientes**, ni pagos, ni timbrado CFDI, ni envío de WhatsApp. El aviso de
> privacidad es un borrador.

- Reglas de diseño: [`docs/guia-de-diseno.md`](docs/guia-de-diseno.md) (obligatorias).
- Reglas para agentes de código: [`AGENTS.md`](AGENTS.md).
- Arquitectura en detalle: [`docs/arquitectura.md`](docs/arquitectura.md).

## Dos modos

| | Demo | En vivo (Supabase) |
|---|---|---|
| Se activa | Sin variables de Supabase | Con `NEXT_PUBLIC_SUPABASE_URL` y una clave pública |
| Datos | Ficticios y deterministas, con un "hoy" fijo | Los del médico, en PostgreSQL con RLS |
| Acceso | Abierto, sin cuentas | Inicio de sesión; cada médico ve **solo** su consultorio |
| Hora | `UTC` (la demo siempre se ve igual) | Zona IANA del consultorio |

El modo se decide al arrancar en `src/lib/supabase/env.ts` (`isSupabaseConfigured`) y
`src/lib/config.ts` (`IS_LIVE`). Las pantallas no cambian entre modos: los datos llegan por la misma
fachada (ver abajo).

## Arquitectura

```
src/
  app/
    (doctor)/        Panel del médico: dashboard, appointments, patients, finance, settings
    (public)/        Lado del paciente: "/" (directorio), medicos/[slug], cita/[token], privacidad
    facturar/[token] Autofactura del paciente (sin cuenta)
    receipts/[transactionId]  Recibo imprimible
    login, onboarding, restablecer, auth/callback   Cuentas (solo en vivo)
    api/health       Diagnóstico de la configuración (sin valores secretos)
  features/          Presentación por módulo: cargadores, formularios y server actions
  components/ui/     Primitivas reutilizables (Card, Button, Table, Field…)
  lib/
    domain/          Reglas del negocio puras: fechas, disponibilidad, métricas, facturación, bitácora
    data/            repository.ts → DataSource (mock/ o supabase/)
    format.ts        Dinero, fechas y números con Intl (la zona se pasa siempre)
  middleware.ts      Sesión de Supabase y Content-Security-Policy
supabase/migrations/ Esquema, RLS y funciones SQL
tests/               Unitarias (tests/domain, tests/calendar, tests/lib) y de base de datos (tests/db)
```

- **Datos:** la UI lee **solo** de `src/lib/data/repository.ts`, que elige `mock/source.ts` o
  `supabase/source.ts`. Las dos implementan `DataSource` (`src/lib/data/types.ts`): toda función
  nueva va en las dos.
- **Dominio puro:** ninguna cifra se escribe en un componente; se calcula en `src/lib/domain`.
  Dinero en centavos; instantes en ISO UTC.
- **Zona horaria por consultorio** ([ADR 001](docs/equipo/decisiones/001-zona-horaria-por-consultorio.md)):
  `clinics.time_zone` (12 zonas IANA de México), deducida de la ciudad. Toda función de
  `src/lib/domain/dates.ts` y `src/lib/format.ts` recibe la zona como último argumento.
- **Bitácora de acceso** ([ADR 002](docs/equipo/decisiones/002-bitacora-de-acceso.md)): registra quién
  abrió una ficha, cita o recibo y toda alta, edición o borrado de pacientes, citas, cobros y facturas,
  también desde los enlaces públicos. Guarda ids y nombres de columnas, **nunca valores ni IP**. Se
  conserva **5 años**, nadie la edita ni la borra, y el médico la ve en **Ajustes › Actividad**.
- **Encabezados de seguridad:** `next.config.ts` (HSTS, `nosniff`, `Referrer-Policy`,
  `Permissions-Policy`…) y `src/middleware.ts` (CSP con un nonce por petición). Por el nonce, el layout
  raíz llama a `connection()` y **todas las páginas son dinámicas**. Para permitir un servicio externo
  nuevo, la política se amplía en `src/middleware.ts` (pídelo a `seguridad`).
- **Reserva en línea contra abuso** ([ADR 004](docs/equipo/decisiones/004-reserva-publica-contra-abuso.md)):
  marca del formulario firmada por la base, validación estricta y topes por médico y por contacto dentro
  de `book_appointment`, más un campo trampa en la action; sin IP ni cuentas de terceros.
- **Consentimiento de datos de salud** ([ADR 005](docs/equipo/decisiones/005-consentimiento-de-datos-de-salud.md)):
  cada consentimiento es un evento de solo agregar en `privacy_consents` (fecha, versión del aviso, canal,
  verificación y cita), visible en la ficha del paciente. La política vive en `privacy_consent_policy()`:
  hoy `per_booking`, **provisional** hasta que decida el dueño del producto.

Más detalle en [`docs/arquitectura.md`](docs/arquitectura.md).

## Base de datos

Migraciones en [`supabase/migrations/`](supabase/migrations), en este orden:

| Migración | Qué hace |
|---|---|
| `20261115000000_initial_schema` | Consultorios, médicos, consultas, pacientes, citas, cobros y facturas; RLS por `doctor_id` y llaves compuestas `(doctor_id, id)` |
| `20261124000000_calendar_events` | Eventos importados de calendarios `.ics` como tiempo ocupado |
| `20261201000000_online_booking` | Página pública del médico y reserva en línea con funciones `security definer` (los visitantes no leen tablas) |
| `20261205000000_clinic_time_zone` | `check` de zonas permitidas y zona en las funciones públicas y en `create_my_practice` |
| `20261206000000_restrict_doctor_clinic_updates` | Permisos por columna en `doctors` y `clinics`; sin altas ni borrados directos |
| `20261207000000_access_log` | Bitácora de acceso de solo agregar, triggers, `record_view` y purga a 5 años |
| `20261208000000_link_rate_limit` | Límite por enlace en `booking_view`, `self_invoice_context` y `cancel_booking` ([ADR 003](docs/equipo/decisiones/003-limites-de-frecuencia.md)); ventana de duplicados de los enlaces en la bitácora a 60 min |
| `20261209000000_booking_abuse_guards` | Reserva en línea contra abuso ([ADR 004](docs/equipo/decisiones/004-reserva-publica-contra-abuso.md)): marca del formulario, validación estricta, rejilla de horarios y topes por médico y por contacto; `book_appointment` pasa a 10 parámetros |
| `20261210000000_privacy_consents` | Consentimiento como eventos ([ADR 005](docs/equipo/decisiones/005-consentimiento-de-datos-de-salud.md)): `privacy_notice_versions`, `privacy_consents` de solo agregar con RLS, política `per_booking` (provisional), entidad `consent` en la bitácora, eventos `legacy` desde `patients.privacy_consent_at` (columna borrada), purga a 5 años; `book_appointment` pasa a 11 parámetros |
| `20261211000000_manual_patient_creation` | Alta manual de pacientes (T-032): `create_patient` con `security invoker` y la RLS de `patients`, validación compartida y aviso de duplicado probable; no registra consentimiento. Solo agrega funciones |
| `20261212000000_privacy_consent_trust` | Confianza de cada consentimiento, estado vigente, revocación desde el panel y purga según confianza ([ADR 006](docs/equipo/decisiones/006-confianza-y-revocacion-del-consentimiento.md), T-031 fase A) |
| `20261213000000_patient_insert_via_functions` | Altas de `patients` solo por función (T-034): sin `insert` directo para `authenticated`/`anon`; `create_patient` pasa a `security definer`; `load_sample_patients` para los datos de ejemplo; `update` de `patients` solo en nombre, apellido, nacimiento, correo y celular |
| `20261214000000_role_statement_timeouts` | Tiempo máximo por consulta por rol ([ADR 007](docs/equipo/decisiones/007-proteccion-en-el-borde.md)): `anon` **3 s**, `authenticated` **8 s**; no toca `service_role` ni `postgres` |
| `20261215000000_sample_data_and_record_permissions` | Citas, cobros y facturas sin `insert` directo y con `update` por columna (T-036); `anon` sin privilegios en las tablas clínicas; `load_sample_data` carga los ejemplos de todas las tablas en una transacción (reemplaza a `load_sample_patients`); `current_doctor_id()` con `search_path` vacío |

- **RLS en todas las tablas.** El médico solo edita las columnas que la app escribe; una columna nueva
  exige ampliar el `grant` en una migración nueva.
- **Cómo aplicarlas:** en Supabase › SQL Editor, cada archivo en orden. `access_log` debe aplicarse
  **antes o junto con** el despliegue que la usa: sin ella, fichas, citas y recibos fallan a propósito.
  `link_rate_limit` va **después** de `access_log` y en el **mismo despliegue** que el código de T-026
  (cambia lo que devuelven las funciones de los enlaces públicos). `booking_abuse_guards` va en el
  **mismo despliegue** que el código de T-002 (cambia la firma de `book_appointment`). Igual
  `privacy_consents` con el código de T-003 (11 parámetros y versión del aviso). `manual_patient_creation` va **después** de `privacy_consents`, en el **mismo despliegue** que el código de T-032 o **antes**, nunca después: sin ella, el botón de alta manual falla con error genérico. `patient_insert_via_functions` va **antes** de desplegar la app, en el mismo despliegue que el código de T-034: sin ella, "Cargar ejemplos" falla. `role_statement_timeouts` va **antes del primer despliegue público**; es independiente del código y de las demás (no cambia firmas): se aplica en cualquier momento después de `20261213000000`.
- **`pg_cron`:** actívalo en Database › Extensions y programa las purgas con los comandos de las notas de
  [T-009](docs/equipo/entregas/T-009-backend-supabase.md) (bitácora) y
  [T-003](docs/equipo/entregas/T-003-backend-supabase.md) (consentimientos). No hay prisa: nada vence
  antes de 2031.

Primer uso en vivo: crear el proyecto en [supabase.com](https://supabase.com), aplicar las
migraciones, configurar en Authentication › URL Configuration la *Site URL* y las *Redirect URLs*
(local y dominio), y definir las variables de entorno. Usa **solo** la clave pública, nunca la de
servicio. Al entrar, el médico crea su consultorio y puede cargar datos de ejemplo.

## Desarrollo

Requisitos: Node.js 20 o superior (la CI usa 22) y **npm 11**: el lockfile se generó con npm 11 y
npm 10 falla al resolver sus dependencias.

```bash
npm ci
npm run dev             # http://localhost:3000 (demo si no hay variables)
npm test                # unitarias (Vitest), sin base de datos
npm run test:coverage   # cobertura de src/lib/domain
npm run test:db         # RLS y migraciones contra un Postgres 16 temporal
npm run test:e2e        # punta a punta con Playwright (compila y usa la demo; falla ante violaciones de CSP).
                        # La primera vez: npx playwright install chromium
npm run test:e2e:live   # reserva EN VIVO contra una pila local desechable (ver abajo)
npx tsc --noEmit        # tipos
npm run lint            # ESLint
npm run build           # build de producción
```

`npm run test:db` busca `initdb` y `pg_ctl` en `PG_BIN`, luego en `/usr/lib/postgresql/<versión>/bin`
y en las carpetas `bin` habituales. Crea una base temporal, carga un stub de Supabase, aplica todas
las migraciones y siembra dos consultorios ficticios. Si no encuentra Postgres, omite las pruebas con
un aviso; con `MEDICOS_REQUIRE_DB=1` falla. Los archivos corren **en serie** (comparten una base).

`npm run test:e2e:live` levanta un Postgres temporal, PostgREST (descargado una vez y verificado por
sha256) y un proxy local, compila la app en modo en vivo contra ellos y corre `e2e/live/`. Requiere
Linux x64, Node 22.18 o superior, Postgres 16, `curl`, `xz`, el Chromium de Playwright y los puertos
3200 y 54321 libres. No usa llaves reales y se niega a correr si hay archivos `.env*` (salvo el de
ejemplo) o variables de Supabase que apunten fuera del equipo. **Reescribe `.next`**: después, corre
`npm run build` antes de `npm start`.

**Variables de entorno** (ver `.env.example`; nunca valores en el repositorio):

| Variable | Para qué |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Proyecto de Supabase (activa el modo en vivo) |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` o `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Clave **pública** |
| `NEXT_PUBLIC_SITE_URL` | Dirección pública: enlaces canónicos, sitemap; sin ella no se indexa |
| `MEDICOS_REQUIRE_DB` | Pruebas: `1` hace fallar `test:db` si no hay Postgres |
| `PG_BIN` | Pruebas: carpeta `bin` de Postgres |
| `MEDICOS_MIGRATIONS_DIR` | Pruebas: correr `test:db` contra otra carpeta de migraciones |

## Integración continua

[`.github/workflows/ci.yml`](.github/workflows/ci.yml), en cada push a `main` y en cada pull request:
npm 11 y `npm ci`, tipos, lint, `npm test`, `npm run test:db` (con `MEDICOS_REQUIRE_DB=1`, Postgres 16
de la imagen), build y Playwright (demo). Un job aparte, `en-vivo`, corre `npm run test:e2e:live`.

## Equipo de agentes

El trabajo se reparte entre agentes especialistas: protocolo en
[`docs/equipo/README.md`](docs/equipo/README.md), tareas en
[`docs/equipo/TABLERO.md`](docs/equipo/TABLERO.md) y decisiones en
[`docs/equipo/decisiones/`](docs/equipo/decisiones).
