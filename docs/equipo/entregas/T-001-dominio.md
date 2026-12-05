# T-001.2 · API de fechas con zona explícita · dominio

**Estado:** hecha (T-001.2 en revisión). T-001.3 y T-001.4 desbloqueadas.
**Archivos cambiados:** `src/lib/domain/time-zones.ts` (nuevo), `dates.ts`, `availability.ts`,
`metrics.ts`, `finance.ts`, `cash-close.ts`, `patients.ts`, `types.ts`, `booking.ts`,
`src/lib/format.ts`, `src/lib/calendar/ics.ts`, `src/lib/config.ts` (sin `timeZone` ni
`utcOffsetMinutes`), `tests/domain/booking.test.ts` (solo `it.fails` → `it`), `TABLERO.md` (fila T-001.2).
**Qué hice:** implementé el plan del arquitecto con `Intl` y la zona como último argumento obligatorio.
Ningún archivo de dominio ni `format.ts` lee `APP_CONFIG` para la zona. Corregí el bug de
`normalizeSchedule` (ver abajo).

## Firmas finales

`time-zones.ts`: `CLINIC_TIME_ZONES` (12 zonas, `as const`), `ClinicTimeZone`, `TimeZone` (= clínica | `"UTC"`),
`DEFAULT_TIME_ZONE`, `DEMO_TIME_ZONE`, `isClinicTimeZone`, `timeZoneForCity`, `timeZoneLabel`
y una extra: `intlTimeZone(tz)` (cae a `America/Denver` si `Intl` rechaza Ciudad Juárez).

`dates.ts`: `wallClock`, `offsetMinutes`, `fromWallClock`, `startOfDay`, `addDays`, `startOfWeek`,
`startOfMonth`, `addMonths`, `isSameDay`, `toISODate`, `parseISODate`, `atClockTime`, `localHour`,
`localWeekday`, `ageOn` (todas con `timeZone` al final), `isWithin` sin cambios. Tal cual el plan.

Dominio (estilo: zona al final si la función recibe argumentos sueltos; dentro de `input` si ya recibía objeto):

```ts
monthToDateRanges(now, timeZone)
overviewMetrics({ now, timeZone, patients, appointments, transactions })
monthlySeries({ now, timeZone, appointments, transactions }, months?)
appointmentsOnDay(appointments, day, timeZone)
operationalAlerts({ now, timeZone, appointments, transactions })
periodRanges(period, now, timeZone)
cashClose(day, transactions, appointments, timeZone)
summarizePatients({ now, timeZone, patients, appointments, transactions })
availableDays({ ...opciones, timeZone })  // AvailableDay gana isoDate; nextAvailable igual
formatDate(value, format, timeZone)       // format ya no tiene valor por defecto
formatTime(value, timeZone)
parseIcs(text, { from, to, timeZone, maxEvents? })  // reemplaza utcOffsetMinutes
Clinic.timeZone, PublicDoctor.clinic.timeZone, BookingView.clinic.timeZone: TimeZone
```

Sin cambio de firma: `financeSummary`, `pendingPayments`, `revenueByMethod`, `statusBreakdown`, etc.

## Decisiones menores (apartes del plan)

- `availableDays` recorre minutos de reloj (`atClockTime` por horario) en lugar de sumar pasos en ms:
  así un día con cambio de hora conserva los mismos horarios de reloj.
- `addDays` conserva los segundos y milisegundos del instante (antes sumaba 24 h exactas, por eso
  `addDays(now, -90)` sigue dando el mismo resultado en UTC).
- `monthToDateRanges`: el mes anterior sigue midiéndose con el mismo tiempo transcurrido en ms; en
  zonas con verano puede diferir hasta una hora del reloj. Sin impacto práctico.
- `timeZoneForCity`: estado por defecto + excepciones (Juárez; Reynosa, Matamoros, Nuevo Laredo, Río
  Bravo en TAMPS; Piedras Negras y Acuña en COAH; Bahía de Banderas en NAY). Pendiente de comprobar
  contra `zone1970.tab` como pide el ADR (no tuve acceso a la fuente aquí): conviene que `qa` o el
  arquitecto lo confirmen. Las zonas `Ojinaga` no tienen ciudad en el catálogo.
- `normalizeSchedule`: ahora compara cada rango con el último **conservado** (la semántica es
  descartar, no fusionar; así lo exige la prueba "elimina un rango que empieza antes de que termine
  el anterior"). Caso `09-18, 10-11, 17-19` → solo `09-18`. `it.fails` pasó a `it`.

## Cómo lo verifiqué

- `npx tsc --noEmit`: 0 errores en `src/lib/domain`, `format.ts`, `calendar/ics.ts` y `config.ts`.
- `npx eslint src/lib`: limpio.
- `npm test`: 113 pruebas en verde (incluida la de `normalizeSchedule`).
- Script temporal (borrado, no queda en el repo) con Vitest: todos los casos de la tabla del plan
  (Tijuana 8/9 mar y 1/2 nov de 2026, 02:30 inexistente → 10:30Z, 01:30 repetida → 08:30Z, Juárez,
  Monterrey, Chihuahua, Hermosillo en enero y julio, `timeZoneForCity`), `availableDays` en domingo de
  cambio de hora igual a domingo normal (primavera y otoño), `parseIcs` con hora flotante y día completo
  en Tijuana, y 3000 instantes aleatorios en `"UTC"` contra el `dates.ts` anterior: idénticos.

## Archivos con errores de `tsc` fuera de mi área (esperados)

- `src/lib/data/`: `mock/seed.ts`, `mock/directory.ts`, `mock/source.ts`, `supabase/mappers.ts`.
- `src/features/**/actions.ts` y `sample-rows.ts`: `booking/actions.ts`, `calendar-import/actions.ts`,
  `onboarding/sample-rows.ts`.
- `src/features/**` (frontend): `appointments/{agenda-toolbar,appointment-list,busy-event,reminder-card,week-view}.tsx`,
  `appointments/get-appointments-data.ts`, `booking/booking-widget.tsx`, `calendar-import/calendar-import.tsx`,
  `dashboard/{get-dashboard-data.ts,recent-transactions.tsx,upcoming-appointments.tsx}`,
  `documents/patient-documents.tsx`, `finance/{get-finance-data.ts,pending-payments.tsx,transactions-table.tsx}`,
  `patients/{get-patients-data.ts,patient-cards.tsx,patient-table.tsx}`.
- `src/app/`: `(doctor)/{layout,dashboard,appointments,appointments/[appointmentId],patients/[patientId],finance,finance/close,settings/consultations,settings/integrations}`,
  `(public)/{page,medicos/[slug],medicos/[slug]/agendar,cita/[token]}`, `facturar/[token]`, `receipts/[transactionId]`.

## Pendiente / riesgos

- Rendimiento: `fromWallClock` hace 2 consultas a `Intl` por llamada (4 en días de cambio); el widget
  de 30 días con ~20 horarios queda en unos cientos de llamadas. Sin problema medido.

## Solicitudes a otros agentes

- `backend-supabase` (T-001.3): `toClinic` valida con `isClinicTimeZone` (si falla, `DEFAULT_TIME_ZONE` y
  aviso); `getPublicDoctor`, `getBooking` y `getSelfInvoiceView` ponen la zona (`SelfInvoiceView.timeZone`
  en `data/types.ts`); mock con `DEMO_TIME_ZONE` en `Clinic`, `PublicDoctor.clinic` y `BookingView.clinic`;
  `parseIcs` con `timeZone` del consultorio; `sample-rows.ts` con `fromWallClock` y la zona como entrada;
  onboarding y Ajustes guardan `timeZoneForCity(city)`.
- `frontend` (T-001.4): pasar `timeZone` (prop de texto) a todo `formatDate`/`formatTime` y a las funciones
  de dominio de arriba; `availableDays` y `nextAvailable` piden `timeZone`; `AvailableDay.isoDate` ya
  existe (úsese en lugar de `toISODate` donde convenga); `booking-widget` puede usar `timeZoneLabel`.
- `qa` (T-001.5): los casos del plan ya están comprobados con un script temporal; pasarlos a
  `tests/domain/dates.test.ts`, `availability.test.ts`, `time-zones.test.ts`.

**Preguntas para el dueño del producto:** ninguna nueva.

## Correcciones (T-001.2, pedidas por `qa`)

- `availableDays` deduplica por instante dentro de cada día (conjunto `seen`): en el domingo de primavera
  02:00 y 03:00 de reloj dan el mismo instante y solo se conserva uno. Se eligió deduplicar (y no saltar
  horas de reloj inexistentes) porque no requiere detectar la hora inexistente; en días normales y en UTC
  no hay instantes repetidos, así que nada cambia. Firma sin cambios.
- `STATE_ZONES.ZAC` ahora es `America/Mexico_City` (zone1970.tab).
- Pruebas `it.fails` correspondientes pasadas a `it`; `npm test` 280/280, eslint limpio.
