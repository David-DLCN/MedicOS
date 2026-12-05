# T-001.4 · Páginas, componentes y cargadores con `timeZone` · frontend

**Estado:** en revisión.
**Archivos cambiados:**
- Cargadores: `features/{dashboard/get-dashboard-data,appointments/get-appointments-data,finance/get-finance-data,patients/get-patients-data}`; todos devuelven `timeZone` (de `context.clinic.timeZone`).
- Componentes: `appointments/{agenda-toolbar,appointment-list,busy-event,reminder-card,week-view}`, `booking/booking-widget`, `calendar-import/calendar-import`, `dashboard/{recent-transactions,upcoming-appointments}`, `documents/patient-documents`, `finance/{pending-payments,transactions-table}`, `patients/{patient-cards,patient-table}`, `settings/profile-form`.
- Páginas: `(doctor)/{layout,dashboard,appointments,appointments/[appointmentId],patients,patients/[patientId],finance,finance/close,settings/consultations,settings/integrations}`, `receipts/[transactionId]`, `facturar/[token]`, `(public)/{page,medicos/[slug],medicos/[slug]/agendar,cita/[token]}`.

**Qué hice:** la zona llega como prop `timeZone` (texto) desde el contexto del consultorio o los datos públicos (`doctor.clinic`, `booking.clinic`, `view.timeZone`) hasta cada `formatDate`/`formatTime`/función de dominio. Ningún componente lee una zona global. El widget usa `AvailableDay.isoDate` como key.
- Aviso al paciente (decisión 2): "Horarios en hora de <ciudad>" bajo el paso 2 del widget; "Horario en hora de <ciudad>" bajo la fecha en `cita/[token]` y en `agendar`. Texto `text-xs text-muted`, sin colores nuevos.
- Perfil (decisión 1): campo "Zona horaria" en solo lectura (`LockedValue`) con pista "Se asigna según tu ciudad".
- `formatDate` sin formato antes era "medium": se pasa explícito.
- `agendar` usa la zona del consultorio para `today` del formulario (fecha de nacimiento máxima).

**Verificación:** `npx tsc --noEmit` sin errores en `src/` (quedan errores solo en `tests/domain/availability.test.ts`, de qa/T-001.5: `timeZone: string`). `npm run lint` limpio. `npm run build` pasa. Playwright (build + start) en 1280 y 390 px: dashboard, citas (día y semana), finanzas, cierre de caja, pacientes, perfil, página pública del médico y reserva: HTTP 200, sin scroll horizontal, sin errores de página; el aviso aparece en la página del médico y en `agendar`. Demo con `DEMO_TIME_ZONE = "UTC"`: los horarios son los mismos que antes; el aviso dice "hora UTC". No probé `cita/[token]` ni `facturar` en navegador (solo compilan).

**Pendiente / riesgos:** en la demo el aviso dice "Horarios en hora UTC", poco natural; se arregla si dominio/backend cambian `DEMO_TIME_ZONE` a una zona real (Monterrey), lo que cambiaría los horarios de la demo. `getPracticeContext` se llama varias veces por petición: depende del `cache()` de T-001.3.

**Solicitudes:** qa (T-001.5): corregir tipos en `tests/domain/availability.test.ts`; revisar visualmente `cita/[token]` y `facturar/[token]` con tokens reales.

**Preguntas para el dueño del producto:** ¿la demo debe mostrar "hora de Monterrey" en vez de UTC?

**Ajuste (aviso de zona):** el aviso ya no se muestra cuando la zona es `"UTC"` (demo). Componente único `src/components/ui/time-zone-note.tsx` (`TimeZoneNote`), usado en el widget (paso 2), `agendar` y `cita/[token]`. Verificado: tsc/lint/build limpios; Playwright en 390 y 1280 px, página del médico y `agendar` sin aviso y sin scroll horizontal. `cita/[token]` solo compila.
