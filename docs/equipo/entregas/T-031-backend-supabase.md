# T-031 · Consentimiento: confianza y revocación (fase A) · backend-supabase

## T-031.3 y T-031.4

**Estado:** hecha, sin commit. Fase A autorizada por escrito por el dueño (2026-12-18).
**Archivos cambiados:**
- `supabase/migrations/20261212000000_privacy_consent_trust.sql` (nueva)
- `src/features/patients/actions.ts` (agrega `ConsentActionState` y `revokePrivacyConsent`; `createPatientAction` sin tocar)
- `src/lib/data/mock/consents.ts`, `src/lib/data/mock/activity.ts`
- Pruebas: `tests/db/privacy-consent-trust.db.test.ts` (nueva, prueba rápida de backend), ajustes mínimos en
  `tests/db/privacy-consents.db.test.ts`, `tests/domain/mock-consents.test.ts`, `tests/domain/mock-activity.test.ts`

**Qué hice:**
- Migración según el contrato de `T-031-arquitecto.md`: 4 `check`, `privacy_consent_trust`, las dos políticas
  (`'in_clinic'`, `false`), `privacy_consent_current`, `privacy_consent_needs_new` y `purge_privacy_consents`
  reemplazadas con la misma firma, y `privacy_consent_revoke` (`security definer`, `search_path = ''`, origen
  `app`, solo `authenticated`). Funciones internas sin `execute` para ningún rol de la app ni `service_role`.
  `book_appointment` no cambia.
- Action `revokePrivacyConsent`: campos `patientId` (uuid) y `confirmed` (casilla, valor `on`), ambos validados en
  el servidor; la versión la pone la action. Demo: mensaje sin guardar y sin llamar a la base. Al log solo el
  código. `revalidatePath("/patients/{id}")`. `DataSource` sin cambios.
- Demo: una revocación en consultorio (determinista) antes de la última reserva en línea del paciente con la
  reserva más reciente; su línea `create consent` con origen `app` en la bitácora.

**Cómo lo verifiqué:** `npm run test:db` (588), `npm test` (677) y `npm run lint` en verde. `npx tsc --noEmit` y
`npm run build` fallan solo porque `@playwright/test` no está instalado en este entorno (ya pasaba antes del
cambio; sin errores en `src/` ni `tests/`).

**Decisiones reversibles:**
- `privacy_consent_trust` exige `unverified` también en `in_clinic` (el ADR dice que no lo mira; A1 pide error).
  Así falla cerrado; los `check` impiden esa fila de todos modos.
- La purga valida también `revocation_erases = false`: si algún día borra, la purga se revisa en esa tarea.
- Un id mal formado recibe el mismo mensaje que un paciente desconocido, sin llamar a la base.
- La prueba existente de `reuse_previous` con revocación ahora la siembra en consultorio (el `check` nuevo
  prohíbe una revocación en línea).

**Despliegue (lo corre el dueño):** después de `20261211000000_manual_patient_creation.sql`, aplicar
`20261212000000_privacy_consent_trust.sql`. No cambia firmas existentes: puede ir antes que la app.

**Preguntas para el dueño:** las legales (a), (b), (d), (e) y (f) siguen abiertas; las políticas son provisionales.

**Pendiente:** qa (A1–A27, A23 de la action), frontend (botón, confirmación con `confirmed`), revisión de
`seguridad`: **sí se pide** (escritura nueva sobre el consentimiento).
