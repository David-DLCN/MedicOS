# T-031 fase A · Confianza y revocación del consentimiento · líder técnico

**Estado:** hecha (fase A: T-031.2 a T-031.7). La fase B (T-031.8 a T-031.11) sigue esperando las
preguntas 3 y 5 de T-003.
**Autorización:** el dueño del producto autorizó **por escrito el 2026-12-18** hacer la fase A sin esperar
las preguntas 3 y 5 de T-003 (pregunta (h) del plan / pregunta 6 de `T-031-arquitecto.md`).

**Qué se hizo:** el arquitecto confirmó el plan tras T-032 con tres ajustes (nombre de la migración,
`revokePrivacyConsent` en el `actions.ts` existente, el aviso `?nueva=1` sigue con `currentConsent`).
Luego dominio (T-031.2) y backend-supabase (T-031.3, T-031.4) en paralelo, frontend (T-031.5), qa
(T-031.6), seguridad (T-031.7, aprobada) y revisor (aprobado). Notas: `T-031-dominio.md`,
`T-031-backend-supabase.md`, `T-031-frontend.md`, `T-031-qa.md`, `T-031-seguridad.md`.

**Mi cambio:** qa encontró que en la demo la revocación respondía "No encontramos a este paciente." porque
los ids ficticios (`pat_001`) no son uuid y la action los validaba antes de mirar el modo demo. Moví la
comprobación de demo al principio (sigue pidiendo la casilla). Las dos pruebas que lo cubrían pasan.

**Cómo lo verifiqué:** `npx tsc --noEmit`, `npm run lint`, `npm test` (696), `npm run test:db` (755),
`npm run build` y `npx playwright test e2e --trace off` (40, escritorio y 390 px), en verde. qa aplicó
siete mutaciones a una copia de la migración y cada una rompió al menos una prueba.

**Migración y despliegue:** `20261212000000_privacy_consent_trust.sql`, después de
`20261211000000_manual_patient_creation.sql`. No cambia la firma de ninguna función pública: puede
desplegarse antes que la app.

**Decisiones (reversibles):**
- El mensaje de demo de la revocación va en `error`, como en Ajustes (convención existente).
- Se mantuvo la etiqueta de actividad "Consentimiento registrado" (ya cubría `create consent`) en lugar de
  agregar otra.
- De backend, aceptadas por seguridad por conservadoras: la confianza exige `unverified` también en
  consultorio; la purga valida también la política de borrar; un id mal formado recibe el mismo mensaje que
  un paciente desconocido.
- Observaciones no bloqueantes del revisor y de seguridad → T-035 (P2). La vulnerabilidad de `postcss`
  dentro de `next` ya está en T-030.

**Preguntas para el dueño (con su abogado; no es asesoría legal).** Políticas provisionales y
conservadoras, activas mientras no responda:
- (a) ¿Una reserva en línea posterior restablece una revocación? Provisional: **no**, solo uno nuevo en el
  consultorio (`privacy_consent_restore_policy()` = `in_clinic`).
- (b) Menores y representantes: ¿quién revoca o consiente y se registra quién? Provisional: no se registra.
- (d) ¿Qué deja de pasar al revocar? ¿Se puede revocar solo una finalidad? Provisional: solo se registra y
  se muestra.
- (e) Hasta la fase B una revocación no se deshace desde el panel; mientras tanto, corrección por migración
  del dueño de la base que agrega un evento (ver `T-031-arquitecto.md`).
- (f) ¿Aviso en el panel cuando otra ficha de la misma persona tiene una revocación vigente?
- Revocar no borra nada (`privacy_consent_revocation_erases()` = `false`).
- Siguen abiertas las preguntas 3 y 5 de T-003 (bloquean la fase B).

**Pendiente:** fase B (T-031.8 a T-031.11), T-031.12 (docs del arquitecto tras este commit), T-035.

**Integración:** commit `df49ac5` en `main` (avance rápido), CI en verde. GitHub rechazó borrar la rama
remota `claude/backend-supabase-t031a` desde esta sesión: queda para borrarla a mano.
