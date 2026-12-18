# T-031.5 · Tarjeta Privacidad: estado vigente y revocación · frontend

**Estado:** hecha, sin commit. **Archivos:** `src/features/patients/privacy-consents-card.tsx`,
`revoke-consent-form.tsx` (nuevo, cliente), `consent-labels.ts` (`CONSENT_TRUST_LABEL`),
`src/app/(doctor)/patients/[patientId]/page.tsx` (pasa `patientId`).

- Estado con `consentState(events, PRIVACY_CONSENT_RESTORE_POLICY)`: "Consintió…" / "Revocó…" / "Sin consentimiento".
  Confianza en palabras: En consultorio, En línea verificado, En línea sin verificar, Previo al registro de avisos.
  "Sin verificar" solo aparece en eventos en línea.
- Historial: los ids de `ignoredAfterRevocation` llevan "Sin efecto: posterior a la revocación".
- "Registrar revocación" (secundario, no rojo): muestra texto breve (se registra, no se borra, no se deshace desde
  el panel) y casilla obligatoria `confirmed`; `useActionState` con `revokePrivacyConsent`. Oculto si el estado es
  revocó. Éxito con `role="status"`; error con `role="alert"`.
- `labels.ts`: ya existe "Consentimiento registrado" para `create consent`; no lo cambié.
- `?nueva=1` sigue con `currentConsent(consents)`.

**Nota para backend:** en demo la action devuelve el mensaje de demo en `error`, así que se muestra como alerta;
si se quiere como aviso informativo, añadir `demo?: boolean` a `ConsentActionState`.

**Verificado:** `tsc`, `lint`, `npm test` (677), `build`. Ficha demo `pat_003` (revocó, con reserva posterior):
sin scroll horizontal a 1280 y 390 px; el botón aparece en `pat_001` y no en `pat_003`.
