# T-003.5 · frontend · ficha, actividad y formulario

**Cambios**
- `src/features/patients/privacy-consents-card.tsx` (nuevo) y `consent-labels.ts` (nuevo): tarjeta "Privacidad"
  bajo Contacto. Estado vigente con `currentConsent` (versión y fecha en negrita, canal y verificación; sin acento ni
  `danger`), o "Sin consentimiento registrado." atenuado. Historial más reciente primero: 5 últimos y
  `<details>` "Ver todos (n)" (40 px de alto). Fechas con `formatDate` y la zona del consultorio.
- `src/app/(doctor)/patients/[patientId]/page.tsx`: `listConsentsForPatient` en el `Promise.all`; sin `recordView` nuevo.
- `src/features/activity/labels.ts`: entidad `consent`; `create` + `consent` se lee "Consentimiento registrado por
  reserva en línea". `privacy_consent_at` se queda para líneas viejas. No enlaza a detalle.
- `src/features/booking/booking-form.tsx`: texto de la casilla propuesto por seguridad (desmarcada, obligatoria, mismo
  enlace; "datos de salud" en negrita) y "Actualizar y reintentar" también con `notice_version_invalid`.

**Verificación:** `tsc`, `lint` y `build` en verde. Demo en modo escritorio (1280) y 390 px: sin scroll horizontal;
la ficha `pat_046` muestra 8 consentimientos (5 + "Ver todos (8)").

**Notas:** el estado vigente y el historial repiten la primera línea cuando hay un solo evento; es aceptable.
Sin solicitudes a otros agentes. Pendiente (seguridad): no hay forma de registrar revocación desde el panel (T-031).
