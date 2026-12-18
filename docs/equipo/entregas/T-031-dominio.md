# T-031.2 · Dominio de confianza y revocación (fase A)

**Estado:** hecha, sin commit. Rama `claude/backend-supabase-t031a`.

## Archivos

- `src/lib/domain/privacy.ts` (modificado)
- `tests/domain/privacy.test.ts` (ampliado; 4 pruebas viejas ajustadas, ver abajo)
- `tests/fixtures/consent-state-cases.json` (nuevo, juego compartido para qa)

## Qué hice

Contrato del ADR 006 y de `T-031-arquitecto.md`: `CONSENT_TRUST`, `ConsentTrust`, `RestorePolicy`,
`PRIVACY_CONSENT_RESTORE_POLICY = "in_clinic"`, `ConsentStatus`, `ConsentState`, `consentTrust`,
`consentState(events, policy)`, `currentConsent(events, policy?)`, `purgeableConsents(events, cutoff, policy)` y
`sortConsents` con el orden de R4.

- Hora truncada a milisegundos **cortando el texto de la fracción** (no redondeando) antes de `Date.parse`;
  acepta 1 a 9 decimales. Fecha inválida lanza `invalid_consent_time` (falla cerrada).
- Orden cronológico: hora (ms), `granted` antes que `revoked`, `id`. `sortConsents` es el inverso.
- `consentTrust` solo se evalúa en eventos `granted` dentro del recorrido (como se espera en SQL); lanza
  `invalid_consent_trust`. La política se valida al inicio de `consentState` y `purgeableConsents`, también sin
  eventos (`invalid_consent_policy`, R1).
- `purgeableConsents`: vencido (hora < corte, en ms), no es el que decide ni el más reciente. El caso "paciente
  borrado" no se modela: lo decide quien llama.
- Comentarios que señalan que la regla es espejo de `privacy_consent_current` / `privacy_consent_trust` en
  `20261212000000_privacy_consent_trust.sql`.

## Decisiones reversibles

- `ignoredAfterRevocation` incluye un `granted` sin efecto solo si en ese punto del recorrido decide una
  revocación (así el texto "posterior a la revocación" es cierto). Queda listado aunque después un
  consentimiento en consultorio restablezca el estado. Reversible: es solo la lista que muestra la tarjeta.
- Fecha inválida lanza en lugar de ordenar por `id` como antes (el mapeador siempre entrega ISO válido).

## Cambios de comportamiento visibles (aviso a frontend / backend-supabase)

- Firmas: `currentConsent(events)` sigue válida sin cambios (`page.tsx` compila). `sortConsents` mantiene la
  firma pero cambia el desempate: a igual milisegundo, `revoked` aparece antes que `granted`.
- `currentConsent` ya no es "el más reciente": con política `in_clinic`, una reserva en línea posterior a una
  revocación no restablece el consentimiento. La tarjeta (`privacy-consents-card.tsx`) aún usa `currentConsent`;
  `frontend` debe pasar a `consentState` para mostrar "Revocó…" y marcar `ignoredAfterRevocation` (T-031.4).
- `src/lib/data/mock/consents.ts` (A24) no se tocó.
- Pruebas viejas ajustadas por el nuevo orden/regla: desempate de `sortConsents` (2), desempate de
  `currentConsent` por `id` (ahora prevalece la revocación) y dos casos "granted tras revocación" que usaban un
  consentimiento en línea (ahora usan uno en consultorio).

## Verificación

- `npm test`: 675 pruebas en verde (incluye el juego compartido en las tres políticas y la propiedad A19: 3000
  historiales con generador determinista mulberry32, semilla fija, empates frecuentes).
- `npm run lint`: sin avisos.
- `npx tsc --noEmit`: sin errores salvo los ya existentes de `e2e/` y `playwright.config.ts` (falta
  `@playwright/test` en este entorno; no relacionado).

## Pendiente

- `qa`: reusar `tests/fixtures/consent-state-cases.json` en `test:db` (A2, A3, A4, A18, A20, A26). Campos:
  `state_cases[]` y `purge_cases[]` con `events` (`id`, `event`, `channel`, `verification`, `notice_version`,
  `occurred_at`), `expected.<política>.{status, deciding}` y `expected_purgeable.<política>` (ids); los
  `purge_cases` traen `cutoff`. Un paciente por caso; el vencimiento es `occurred_at < cutoff`. Los casos A26
  traen microsegundos en `occurred_at`. Verificar también que
  `PRIVACY_CONSENT_RESTORE_POLICY` coincida con la función SQL.
- `frontend` (T-031.4): migrar la tarjeta a `consentState`.
