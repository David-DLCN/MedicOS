# T-001 · Zona horaria IANA por consultorio · arquitecto

**Estado:** hecha (plan). T-001 queda `en curso`.
**Archivos cambiados:** `docs/equipo/decisiones/001-zona-horaria-por-consultorio.md`,
`docs/equipo/TABLERO.md`, esta nota.
**Qué hice:** revisé `config.ts`, `dates.ts`, `format.ts`, `availability.ts`, `ics.ts`,
`sample-rows.ts`, las fuentes de datos y las tres migraciones. Escribí el ADR 001 y dividí la tarea en
T-001.1 a T-001.5.
**Cómo lo verifiqué:** lectura de código y búsquedas (`domain/dates`, `timeZone`, `utcOffsetMinutes`,
`formatDate|formatTime`). No hay código cambiado.

## Lo que encontré

- **SQL: correcto.** `book_appointment` ya usa `p_starts_at at time zone d.time_zone` (zona IANA de
  `clinics.time_zone`, default `'America/Monterrey'`). No hay ningún desfase fijo en SQL. Faltan:
  validación de la columna, devolver la zona en las funciones públicas y fijarla al crear el consultorio.
- **TypeScript: incorrecto en horario de verano** en cuatro lugares: `dates.ts` (desfase fijo, `addDays`
  de 24 h), `availability.ts` (`inicio del día + minutos`), `ics.ts` (horas "flotantes" con desfase fijo)
  y `onboarding/sample-rows.ts` (desfase fijo).
- `metrics.ts`, `finance.ts`, `cash-close.ts` y `patients.ts` usan `dates.ts` y también necesitan la zona.
- Las páginas públicas mezclan médicos de varios consultorios en una petición: la zona no puede ser global.

## API nueva (contrato para todos)

`src/lib/domain/time-zones.ts` (nuevo):

```ts
export const CLINIC_TIME_ZONES: readonly { id: string; city: string; rule: string }[]; // 12 zonas del ADR
export type ClinicTimeZone = (typeof CLINIC_TIME_ZONES)[number]["id"];   // unión de literales
export type TimeZone = ClinicTimeZone | "UTC";
export const DEFAULT_TIME_ZONE: ClinicTimeZone;   // "America/Monterrey"
export const DEMO_TIME_ZONE: "UTC";
export function isClinicTimeZone(value: unknown): value is ClinicTimeZone;
export function timeZoneForCity(city: string): ClinicTimeZone; // "Tijuana, B.C." → "America/Tijuana"; desconocida → DEFAULT
export function timeZoneLabel(timeZone: TimeZone): string;     // "hora de Tijuana"
```

`src/lib/domain/dates.ts` (puro, sin `APP_CONFIG`; la zona siempre al final y obligatoria):

```ts
export interface WallClock { year: number; month: number; day: number; hour: number; minute: number; second: number; weekday: number }
export function wallClock(date: Date, timeZone: TimeZone): WallClock;
export function offsetMinutes(date: Date, timeZone: TimeZone): number;
export function fromWallClock(wall: { year: number; month: number; day: number; hour?: number; minute?: number }, timeZone: TimeZone): Date;
export function startOfDay(date: Date, timeZone: TimeZone): Date;
export function addDays(date: Date, days: number, timeZone: TimeZone): Date;       // días de calendario, misma hora de reloj
export function startOfWeek(date: Date, timeZone: TimeZone): Date;                 // lunes
export function startOfMonth(date: Date, timeZone: TimeZone): Date;
export function addMonths(date: Date, months: number, timeZone: TimeZone): Date;   // como hoy: día 1 del mes resultante
export function isSameDay(a: Date, b: Date, timeZone: TimeZone): boolean;
export function isWithin(value: string | null, from: Date, to: Date): boolean;     // sin cambios
export function toISODate(date: Date, timeZone: TimeZone): ISODate;
export function parseISODate(value: string | undefined | null, timeZone: TimeZone): Date | null;
export function atClockTime(day: ISODate, minutesOfDay: number, timeZone: TimeZone): Date; // 1440 = inicio del día siguiente
export function localHour(date: Date, timeZone: TimeZone): number;
export function localWeekday(date: Date, timeZone: TimeZone): number;
export function ageOn(dateOfBirth: ISODate, on: Date, timeZone: TimeZone): number;
```

Reglas: `Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", ... }).formatToParts`, en caché
por zona. Hora inexistente (salto de primavera) → se mueve hacia adelante; hora repetida (otoño) →
primer instante. Si `Intl` rechaza `America/Ciudad_Juarez` (navegador viejo) → `America/Denver`.

`src/lib/format.ts`: `formatDate(value, format: DateFormat, timeZone: TimeZone)` y
`formatTime(value, timeZone: TimeZone)`; formateadores en caché por `zona|formato`. El formato pasa a
ser obligatorio para que toda llamada vieja falle al compilar. `formatCalendarDate` y los formatos
numéricos no cambian.

Tipos: `Clinic.timeZone: TimeZone`; `PublicDoctor.clinic.timeZone`; `BookingView.clinic.timeZone`;
`SelfInvoiceView.timeZone`. `DataSource` no gana funciones nuevas: solo cambian las formas.

## Flujo de datos

`clinics.time_zone` → mapper (`isClinicTimeZone`, si falla `DEFAULT_TIME_ZONE` y aviso en el log) →
`Clinic.timeZone` / `PublicDoctor.clinic.timeZone` / `BookingView.clinic.timeZone` → página (servidor)
→ cargadores de `features/**/get-*-data.ts` y funciones del dominio → componentes como prop
`timeZone` (también los de cliente: es un texto) → `format.ts`. Demo: `mockSource` devuelve
`DEMO_TIME_ZONE` ("UTC") en todo; nada visible cambia.

Al escribir: onboarding y Ajustes calculan `timeZoneForCity(city)` en el servidor y lo guardan con la
ciudad; el `check` de la base de datos es la última barrera.

## Subtareas, orden y paralelo

```
T-001.1 (backend, SQL) ─────────────┐
T-001.2 (dominio) ──┬──> T-001.3 (backend, datos) ──┬──> T-001.5 (qa) → seguridad → revisor → 1 commit
                    └──> T-001.4 (frontend) ────────┘
```

T-001.1 y T-001.2 en paralelo (no comparten archivos). T-001.3 y T-001.4 en paralelo después de
T-001.2 (archivos disjuntos). Mientras tanto `tsc` falla fuera de los archivos de cada uno: es lo
esperado; el verde completo se exige al cerrar T-001.3 + T-001.4. **Un solo commit** para todo T-001.

### T-001.1 · backend-supabase · migración

Archivo: `supabase/migrations/20261205000000_clinic_time_zone.sql` (nuevo).

1. Bloque `do`: falla con mensaje claro si alguna zona de la lista no está en `pg_timezone_names`
   (Postgres con tzdata < 2022g no conoce `America/Ciudad_Juarez`).
2. Corrección de consultorios existentes por ciudad (solo si el dueño confirma que hay datos reales;
   misma tabla del ADR, solo las ciudades del catálogo que no son Monterrey).
3. `alter table public.clinics add constraint clinics_time_zone_allowed check (time_zone in (...12 zonas...))`.
4. `create or replace function public.public_doctor`: agregar `'timeZone', c.time_zone` al objeto `clinic`.
5. `create or replace function public.booking_view`: igual.
6. `public.self_invoice_context`: `drop` + `create` con la columna `clinic_time_zone text` (cambia el
   tipo de retorno); repetir `revoke`/`grant`.
7. `public.create_my_practice`: `drop` de la firma de 6 argumentos + `create` con
   `p_time_zone text default 'America/Monterrey'` que se guarda en `clinics.time_zone`; repetir permisos.
8. No hay tablas nuevas, así que no hay RLS nueva. No se cambian las reglas de `book_appointment`.

**Terminado:** la migración corre limpia sobre las tres anteriores en Supabase local; `update clinics
set time_zone = 'Europe/Madrid'` falla por el `check`; `public_doctor` y `booking_view` devuelven
`clinic.timeZone`; nota `entregas/T-001-backend-supabase.md`.

### T-001.2 · dominio · API de fechas

Archivos:
- `src/lib/domain/time-zones.ts` (nuevo)
- `src/lib/domain/dates.ts` (reescritura con la API de arriba)
- `src/lib/domain/availability.ts`: opción `timeZone`; recorrer días con `addDays(..., tz)` y armar
  horarios con `atClockTime(isoDate, minutos, tz)`; `AvailableDay` gana `isoDate`.
- `src/lib/domain/metrics.ts`, `finance.ts`, `cash-close.ts`, `patients.ts`: recibir `timeZone` y
  pasarlo a `dates.ts` (último argumento o dentro del objeto de opciones existente; un estilo por función).
- `src/lib/domain/types.ts` (`Clinic.timeZone`) y `src/lib/domain/booking.ts`
  (`PublicDoctor.clinic.timeZone`, `BookingView.clinic.timeZone`).
- `src/lib/format.ts` (zona explícita).
- `src/lib/calendar/ics.ts`: opción `timeZone` en lugar de `utcOffsetMinutes`; horas flotantes y de día
  completo con `fromWallClock`; fin de evento de día completo con `addDays(inicio, 1, tz)`.
- `src/lib/config.ts`: quitar `timeZone` y `utcOffsetMinutes` (y su comentario).

**Terminado:** ningún archivo de `src/lib/domain` ni `format.ts` importa `APP_CONFIG` para fechas;
`tsc` sin errores dentro de estos archivos (los de fuera los arreglan T-001.3 y T-001.4); con
`"UTC"` todas las funciones dan exactamente lo mismo que hoy; comprobación manual con `node` de los
casos de verano de T-001.5; firmas finales anotadas en `entregas/T-001-dominio.md` para qa.

### T-001.3 · backend-supabase · datos y server actions

Archivos:
- `src/lib/data/types.ts` (`SelfInvoiceView.timeZone`)
- `src/lib/data/supabase/mappers.ts` (`toClinic` lee y valida `time_zone`)
- `src/lib/data/supabase/source.ts` (`getPublicDoctor`, `getBooking`, `getSelfInvoiceView` pasan la zona)
- `src/lib/data/mock/seed.ts`, `mock/directory.ts`, `mock/source.ts` (`DEMO_TIME_ZONE`)
- `src/lib/data/repository.ts`: envolver `getPracticeContext` con `cache()` de React (las páginas y los
  cargadores lo piden varias veces por petición)
- `src/features/booking/actions.ts` (rama demo: zona de `doctor.clinic.timeZone`)
- `src/features/calendar-import/actions.ts` (zona del consultorio a `parseIcs`)
- `src/features/onboarding/actions.ts` (`p_time_zone: timeZoneForCity(city)`)
- `src/features/onboarding/sample-rows.ts` (convertir con `fromWallClock` en la zona del consultorio;
  necesita la zona como entrada)
- `src/features/settings/actions.ts` (`updateProfile` guarda `time_zone` junto con `city`)

**Terminado:** demo y vivo compilan en estos archivos; en vivo, cambiar la ciudad a "Tijuana, B.C."
guarda `America/Tijuana`; la reserva demo acepta los mismos horarios que antes; nota
`entregas/T-001-backend-supabase.md`.

### T-001.4 · frontend · pantallas

Archivos (los que `tsc` marque; esta es la lista por búsqueda):
- Panel: `src/app/(doctor)/layout.tsx`, `dashboard/page.tsx`, `appointments/page.tsx`,
  `appointments/[appointmentId]/page.tsx`, `patients/page.tsx`, `patients/[patientId]/page.tsx`,
  `finance/page.tsx`, `finance/close/page.tsx`, `settings/consultations/page.tsx`,
  `settings/integrations/page.tsx`, `settings/profile/page.tsx`, `src/app/receipts/[transactionId]/page.tsx`
- Público: `src/app/(public)/page.tsx`, `(public)/medicos/[slug]/page.tsx`,
  `(public)/medicos/[slug]/agendar/page.tsx`, `(public)/cita/[token]/page.tsx`, `src/app/facturar/[token]/page.tsx`
- Componentes y cargadores: `src/features/appointments/{agenda-toolbar,appointment-list,busy-event,reminder-card,week-view,agenda-summary}.tsx`,
  `appointments/get-appointments-data.ts`, `booking/booking-widget.tsx`, `calendar-import/calendar-import.tsx`,
  `dashboard/{get-dashboard-data.ts,recent-transactions.tsx,upcoming-appointments.tsx}`,
  `documents/patient-documents.tsx`, `finance/{get-finance-data.ts,pending-payments.tsx,transactions-table.tsx}`,
  `patients/{patient-cards,patient-table}.tsx`, `settings/profile-form.tsx`
- `booking-widget.tsx`: prop `timeZone`; texto breve bajo el paso 2, "Horarios en hora de Tijuana"
  (`timeZoneLabel`), según la respuesta del dueño.
- `profile-form.tsx`: mostrar la zona deducida junto a la ciudad, solo lectura (sin selector).

**Terminado:** `npx tsc --noEmit`, `npm run lint` y `npm run build` en verde con T-001.3; la demo se ve
igual que antes en escritorio y a 390 px (comparar agenda, panel, finanzas, página pública y reserva);
ningún componente lee una zona global; nota `entregas/T-001-frontend.md`.

### T-001.5 · qa · pruebas (después de T-004)

Archivo sugerido: `tests/domain/dates.test.ts`, `tests/domain/availability.test.ts`,
`tests/domain/time-zones.test.ts`. Casos mínimos (2026: verano de EE. UU. del 8 de marzo al 1 de noviembre):

| Zona | Caso | Esperado |
|---|---|---|
| Tijuana | `startOfDay` 2026-03-08 / 2026-03-09 | `08:00Z` / `07:00Z` (día de 23 h) |
| Tijuana | `atClockTime("2026-03-08", 9:00)` | `16:00Z` |
| Tijuana | `atClockTime("2026-03-08", 2:30)` (no existe) | `10:30Z` (03:30 local) |
| Tijuana | `startOfDay` 2026-11-01 / 2026-11-02 | `07:00Z` / `08:00Z` (día de 25 h) |
| Tijuana | `atClockTime("2026-11-01", 1:30)` (repetida) | `08:30Z` (primer instante) |
| Juárez | `atClockTime("2026-03-08", 9:00)` | `15:00Z` |
| Monterrey / Chihuahua | 09:00 en enero y julio | `15:00Z` ambas |
| Hermosillo | 09:00 en enero y julio | `16:00Z` ambas |
| UTC | todas las funciones | iguales al comportamiento anterior |

Más: `availableDays` en un domingo de cambio de horario con horario 09:00–14:00 da los mismos horarios
de reloj que un domingo normal; `timeZoneForCity` con "Matamoros, COAH" vs "Matamoros, TAMPS" y
"Ciudad Juárez, CHIH" vs "Chihuahua, CHIH"; `parseIcs` con hora flotante en Tijuana en verano.
Si T-005 ya existe: `book_appointment` en un consultorio de Tijuana acepta 09:00 PDT y rechaza 08:00.

## Pendiente / riesgos

- **Cambio amplio de firmas** (~45 archivos): el árbol no compila entre T-001.2 y el cierre de
  T-001.3/T-001.4. No hacer commits parciales.
- **tzdata vieja:** Postgres sin `America/Ciudad_Juarez` → la migración falla a propósito (paso 1).
  Navegadores de antes de fines de 2022 podrían tener reglas viejas de Chihuahua (−7 con verano) y
  mostrar horarios corridos una hora en el widget; la base de datos rechaza la reserva con
  `outside_hours`, así que no se guarda nada mal. Si fuera un problema real, calcular los horarios en
  el servidor y mandar al cliente solo la lista.
- `book_appointment` compara `p_date_of_birth > current_date` en la zona del servidor (UTC). Diferencia
  de horas, sin impacto práctico; fuera de alcance.
- La política de `update` de `clinics` no tiene `with check` explícito; el `check` nuevo protege la
  columna, pero `seguridad` debe revisarlo.
- `addDays` cambia de significado (días de calendario, no 24 h). En zonas sin verano da lo mismo.

## Solicitudes a otros agentes

- `seguridad`: revisar T-001.1 (funciones `security definer` que se recrean, permisos, `check`) y que
  `timeZone` en las respuestas públicas no expone nada sensible.
- `revisor`: revisar T-001 completo en un solo cambio.

## Preguntas para el dueño del producto

1. **¿La zona se deduce de la ciudad sin preguntar al médico** (recomendado), o quieres un selector
   para que el médico la cambie?
2. **¿Mostramos "Horarios en hora de Tijuana" al paciente** en la reserva y en su enlace de cita?
   Recomendado: sí, para pacientes que reservan desde otra zona (por ejemplo, desde San Diego o El Paso).
3. **¿Hay consultorios reales en Supabase hoy?** Si los hay, la migración corrige su zona según la
   ciudad; si no, ese paso se omite.
