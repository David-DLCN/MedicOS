# T-003.2 · Tipos y reglas puras del consentimiento · dominio

**Estado:** en revisión.
**Archivos:** `src/lib/domain/privacy.ts` (nuevo), `src/lib/domain/activity.ts`, `tests/domain/privacy.test.ts` (nuevo; qa lo completa en T-003.6).

## Qué hice

- `privacy.ts` con el contrato exacto del plan: `PRIVACY_NOTICE_VERSION = "2026-12"`, `LEGACY_NOTICE_VERSION`,
  `PRIVACY_CONSENT_RETENTION_YEARS = 5`, tipos `ConsentEvent`, `ConsentChannel`, `ConsentVerification`,
  `PrivacyConsent` (usa `ID`/`ISODateTime` de `domain/types.ts`), `sortConsents`, `currentConsent`, `noticeVersionLabel`.
- `activity.ts`: `ActivityEntity` gana `"consent"`; `ViewableEntity = "patient" | "appointment" | "transaction"`.

## Decisiones

- `noticeVersionLabel("YYYY-MM-n")` -> `"mes de AAAA (revisión n)"` (p. ej. `2026-12-2` -> "diciembre de 2026 (revisión 2)").
  Mes fuera de 01-12 o formato desconocido -> el texto tal cual.
- `sortConsents` no muta la entrada; empate de fecha (o fecha no interpretable) se desempata por `id` desc, comparado como texto (UUID).

## Verificación

- `npx tsc --noEmit`: un solo error, esperado: `src/features/activity/labels.ts(28)` falta `consent` en
  `Record<ActivityEntity, ...>`. **Lo arregla T-003.5 (frontend).** `mock/activity.ts` no rompe hoy; T-003.3 agrega ahí las líneas `create consent`.
- `npm run lint`: verde. `npx vitest run tests/domain/privacy.test.ts`: 5 pruebas en verde.

## Para otros

- frontend (T-003.5): agregar la entidad `consent` en `features/activity/labels.ts` y usar `noticeVersionLabel`/`currentConsent`.
- seguridad (T-003.4): ya puede importar `PRIVACY_NOTICE_VERSION`, `PRIVACY_CONSENT_RETENTION_YEARS`, `noticeVersionLabel`.
- Ninguna firma existente cambió salvo el tipo `ViewableEntity` (mismos tres valores que antes).
