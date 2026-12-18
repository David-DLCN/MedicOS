# T-031 · Consentimiento en consultorio y revocación desde el panel · arquitecto

**Estado:** hecha (diseño). La implementación **espera al dueño del producto** (preguntas abajo) y, para la
fase B, al alta manual de pacientes (T-032). T-031 sigue `pendiente`.
**Archivos cambiados:** `docs/equipo/decisiones/006-confianza-y-revocacion-del-consentimiento.md` (propuesta;
tras T-031.1, aceptada pendiente de implementar),
`docs/equipo/TABLERO.md`, esta nota.
**Qué hice:** leí ADR 002 y 005, las notas `T-003-*` (sobre todo `T-003-seguridad.md` parte 2), la migración
`20261210000000_privacy_consents.sql`, `src/lib/domain/privacy.ts`, `src/lib/data/types.ts`,
`src/lib/data/mock/consents.ts`, la ficha `/patients/[patientId]`, la tarjeta Privacidad y
`features/settings/actions.ts` (patrón de server action). Escribí el ADR 006: niveles de confianza, estado
vigente por recorrido con resistencia, revocación y registro en consultorio por funciones `security definer`,
purga según confianza, reglas legales abiertas como funciones de política y las opciones de las preguntas 3
y 5 sin elegir. Dividí el trabajo en dos fases.
**Cómo lo verifiqué:** lectura de código y búsquedas (`privacy_consent`, `current_doctor_id`, `access_origin`,
etiquetas de actividad). No cambié código.

## Resumen del diseño (detalle en el ADR 006)

- **Confianza** (`privacy_consent_trust(channel, verification, notice_version) → smallint`): 3 en consultorio,
  2 en línea verificado (T-029), 1 en línea sin verificar, 0 `legacy`; otra combinación falla. Espejo
  `consentTrust` / `CONSENT_TRUST`.
- **Estado vigente** (`privacy_consent_current(doctor, patient) → uuid` del evento que decide; espejo
  `consentState(events, policy)`): recorrido cronológico; una revocación siempre surte efecto; un `granted`
  solo cambia el estado si su confianza es ≥ la resistencia actual (la de un `granted` es su confianza; la de
  una revocación la fija la política). Orden: hora truncada a milisegundos, a igual hora la revocación
  después, luego `id`.
- **Políticas** (una función cada una, valor conservador, falla cerrada):
  `privacy_consent_restore_policy()` = `'in_clinic'` (una reserva en línea no restablece una revocación) y
  `privacy_consent_revocation_erases()` = `false` (solo `false` está implementado).
- **Escrituras del panel:** `privacy_consent_revoke(p_patient, p_notice_version) → uuid` y
  `privacy_consent_record_in_clinic(p_patient, p_notice_version) → uuid`, `security definer`, solo
  `authenticated`, `recorded_by = auth.uid()`, canal `in_clinic`, versión vigente validada, candado por médico,
  idempotentes. Bitácora: `create consent` con origen `app`, sin cambio de esquema.
- **Reserva pública:** `book_appointment` no cambia; `privacy_consent_needs_new` mira el evento que decide.
  Ninguna respuesta pública depende de si el paciente revocó.
- **Purga:** conserva siempre el evento que decide y el más reciente de cada paciente que existe.

## Contrato

### SQL · fase A · migración nueva `<fecha>_privacy_consent_trust.sql`

| Objeto | Firma | Permisos | Nota |
|---|---|---|---|
| `check` nuevos en `privacy_consents` (R1, R5 y nivel sin solapes) | `check (channel <> 'in_clinic' or notice_version <> 'legacy')`, `check (channel <> 'in_clinic' or verification = 'unverified')`, `check (notice_version <> 'legacy' or verification = 'unverified')`, `check (event <> 'revoked' or channel = 'in_clinic')` | — | Las filas actuales los cumplen; quitar el de R5 exige ADR propio |
| `public.privacy_consent_trust(p_channel text, p_verification text, p_notice_version text)` | `returns smallint`, `immutable`, `search_path = ''` | sin `execute` para `public`, `anon`, `authenticated`, `service_role` | ADR 006 §1; error `invalid_consent_trust` |
| `public.privacy_consent_restore_policy()` | `returns text`, `stable` → `'in_clinic'` | igual | `'in_clinic' \| 'verified' \| 'any_booking'` |
| `public.privacy_consent_revocation_erases()` | `returns boolean`, `stable` → `false` | igual | Solo `false` implementado |
| `public.privacy_consent_current(p_doctor uuid, p_patient uuid)` | `returns uuid`, `stable`, `plpgsql` | igual | Recorrido de ADR 006 §3, orden por `date_trunc('milliseconds', occurred_at)`, evento, `id`; valida la política al inicio → `invalid_consent_policy` |
| `public.privacy_consent_needs_new(...)` | misma firma, `create or replace` | sin cambio | Valida **las dos** políticas al inicio, antes de paciente nuevo y `per_booking` (R1); `reuse_previous` usa el evento que decide |
| `public.privacy_consent_revoke(p_patient uuid, p_notice_version text)` | `returns uuid`, `security definer`, `volatile`, `search_path = ''`, `set medicos.access_origin = 'app'` | `revoke all` a todos; `grant execute` a `authenticated` | Fila del paciente `for share`; candado `pg_advisory_xact_lock(hashtextextended(v_doctor::text, 0))` (igual que `book_appointment`). Errores: `invalid_consent_policy`, `not_allowed`, `patient_not_found`, `notice_version_invalid` |
| `public.purge_privacy_consents(p_limit integer default 10000)` | misma firma, `create or replace` | sin cambio (`service_role`) | ADR 006 §6; valida las políticas al inicio; mismo orden que `privacy_consent_current` |

Comentario de cabecera: qué cambia, cómo cambiar cada política, que `book_appointment` no cambia, sin datos
personales nuevos.

### SQL · fase B · migración nueva `<fecha>_privacy_consent_in_clinic.sql`

| Objeto | Firma | Permisos | Nota |
|---|---|---|---|
| `public.privacy_consent_record_in_clinic(p_patient uuid, p_notice_version text)` | `returns uuid`, `security definer`, `volatile`, `search_path = ''`, `set medicos.access_origin = 'app'` | `execute` solo `authenticated` | ADR 006 §5 (mismas validaciones, `for share` y candado que la revocación); más lo que pidan las respuestas 3 y 5, con los requisitos de seguridad de ADR 006 §8 (R9) |
| Columnas de 3C / 5A / 5B / 5C | según la opción elegida | — | Solo si el dueño elige una opción que las pide |

### TypeScript

`src/lib/domain/privacy.ts` (**dominio**):

```ts
export const CONSENT_TRUST = { legacy: 0, online: 1, verified: 2, inClinic: 3 } as const;
export type ConsentTrust = (typeof CONSENT_TRUST)[keyof typeof CONSENT_TRUST];
export type RestorePolicy = "in_clinic" | "verified" | "any_booking";
/** Mirror of privacy_consent_restore_policy() in SQL (checked by test:db). */
export const PRIVACY_CONSENT_RESTORE_POLICY: RestorePolicy = "in_clinic";
export type ConsentStatus = "granted" | "revoked" | "none";
export interface ConsentState {
  status: ConsentStatus;
  deciding: PrivacyConsent | null;
  ignoredAfterRevocation: ID[];
}
export function consentTrust(event: PrivacyConsent): ConsentTrust;
export function consentState(events: readonly PrivacyConsent[], policy: RestorePolicy): ConsentState;
export function currentConsent(events: readonly PrivacyConsent[], policy?: RestorePolicy): PrivacyConsent | null;
export function purgeableConsents(events: readonly PrivacyConsent[], cutoff: ISODateTime, policy: RestorePolicy): ID[];
```

`sortConsents`: hora en milisegundos; a igual hora, `revoked` antes que `granted` (orden "más reciente
primero"), luego `id`. Es el orden de SQL invertido (R4). `currentConsent` sin política usa
`PRIVACY_CONSENT_RESTORE_POLICY`.

`src/features/patients/actions.ts` (**backend-supabase**, nuevo, `"use server"`):

```ts
export interface ConsentActionState { ok?: boolean; error?: string }
export async function revokePrivacyConsent(_: ConsentActionState, form: FormData): Promise<ConsentActionState>;      // fase A
export async function recordInClinicConsent(_: ConsentActionState, form: FormData): Promise<ConsentActionState>;     // fase B
```

Campos del formulario: `patientId` y la casilla de confirmación (obligatoria también en el servidor). La
versión **no** viaja en el formulario: la action manda `PRIVACY_NOTICE_VERSION`. Demo → mensaje de demo sin
guardar. Mensajes: `patient_not_found` → "No encontramos a este paciente."; `notice_version_invalid` → "El
aviso de privacidad se actualizó. Recarga la página."; el resto → "No pudimos registrarlo. Inténtalo de
nuevo." (al log del servidor solo el código, sin ids de paciente).

`DataSource` **no cambia** (las escrituras van por server actions, como en Ajustes).

## Flujo de datos

```
Ficha /patients/[id]
  listConsentsForPatient → consentState(events, PRIVACY_CONSENT_RESTORE_POLICY) → tarjeta Privacidad
  "Registrar revocación" → confirmación (casilla) → revokePrivacyConsent (action)
     → rpc privacy_consent_revoke(patientId, PRIVACY_NOTICE_VERSION)
        política b → sesión y consultorio → paciente del médico → versión → candado → ¿ya revocó? → insert
        └ trigger → access_log (create consent, origen app, actor = auth.uid())
     → revalidatePath → tarjeta con "Revocó…"

POST bookAppointment (sin cambios en la app)
  book_appointment → privacy_consent_needs_new (mira el evento que decide) → insert online_booking
  (con revocación vigente y política provisional: el evento queda "sin efecto"; la respuesta es la misma)
```

## Subtareas, orden y bloqueos

```
Fase A (desbloquea datos reales)
T-031.1 seguridad (revisa ADR 006) ─┬─> T-031.2 dominio ──────────┐
                                    └─> T-031.3 backend (SQL A) ──┼─> T-031.4 backend (action, demo) ─> T-031.5 frontend ─┐
                                        T-031.3 ──────────────────┴─> T-031.6 qa (fase A) ──────────────────────────────────┴─> T-031.7 seguridad → revisor → commit A
Fase B (consultorio)
respuestas 3 y 5 + T-032 + commit A ─> T-031.8 backend (SQL B y action) ─> T-031.9 frontend ─> T-031.10 qa ─> T-031.11 seguridad → revisor → commit B
T-031.12 arquitecto (docs) después de cada commit
```

| ID | Dueño | Qué | Depende de | Bloqueado por |
|---|---|---|---|---|
| T-031.1 | seguridad | Revisar el ADR 006 (requisito de T-003). **Hecha:** aprobada con cambios R1 a R9, incorporados; el ADR pasa a "aceptada, pendiente de implementar" | — | — |
| T-031.2 | dominio | `privacy.ts`: confianza, `consentState`, `currentConsent` sobre él, `purgeableConsents`, orden con desempate, `PRIVACY_CONSENT_RESTORE_POLICY` | T-031.1 | Autorización del dueño para la fase A |
| T-031.3 | backend-supabase | Migración fase A (contrato de arriba) | T-031.1 | Autorización del dueño para la fase A |
| T-031.4 | backend-supabase | `features/patients/actions.ts` (`revokePrivacyConsent`), `mock/consents.ts` con un caso ficticio de revocación seguida de reserva en línea, etiqueta neutra en `mock/activity.ts` | T-031.2, T-031.3 | — |
| T-031.5 | frontend | Tarjeta Privacidad: estado con `consentState`, "Sin efecto: posterior a la revocación", "Sin verificar" solo en línea, botón y confirmación de revocación; `features/activity/labels.ts` ("Registro de privacidad agregado") | T-031.2, T-031.4 | — |
| T-031.6 | qa | Pruebas de la fase A (lista abajo, casos A1–A27) | T-031.3 (SQL); T-031.2, T-031.4 (unitarias) | — |
| T-031.7 | seguridad | Revisión de la fase A | T-031.2 a T-031.6 | — |
| T-032 | backend-supabase | Alta manual de pacientes en el panel (necesita su propio plan) | — | — |
| T-031.8 | backend-supabase | Migración fase B (`privacy_consent_record_in_clinic` + columnas de la opción elegida) y `recordInClinicConsent` | commit A, T-032 | **Preguntas 3 y 5** |
| T-031.9 | frontend | Botón y confirmación "Registrar consentimiento en consultorio" (+ firma o representante según la opción) | T-031.8 | Preguntas 3 y 5 |
| T-031.10 | qa | Pruebas de la fase B (casos B1–B9) | T-031.8 (T-031.9 para la UI) | Preguntas 3 y 5 |
| T-031.11 | seguridad | Revisión de la fase B; ajustar el aviso si las respuestas lo piden | T-031.8 a T-031.10 | Preguntas 3 y 5 |
| T-031.12 | arquitecto | ADR 006 a "aceptada", ADR 005 (riesgos resueltos), `docs/arquitectura.md`, `README.md` (migraciones) | cada commit | — |

- T-031.2 y T-031.3 en paralelo (no comparten archivos). **Un commit por fase.**
- La fase A no cambia la firma de ninguna función pública: se puede desplegar la migración antes que la app.

## Lista de pruebas para qa

Archivos: `tests/db/privacy-consents.db.test.ts` (ampliar) o `tests/db/privacy-consent-trust.db.test.ts`
(nuevo), `tests/db/rls.db.test.ts`, `tests/domain/privacy.test.ts`, `tests/fixtures/consent-state-cases.json`
(nuevo: el juego de casos compartido), `tests/domain/mock-consents.test.ts`, `tests/lib/patients-actions.test.ts`
(nuevo).

### Fase A

| # | Caso | Esperado |
|---|---|---|
| A1 | Confianza: cada combinación permitida por los `check` (`online_booking`/`in_clinic` × `unverified`/`verified` × versión normal/`legacy`) | 3, 2, 1, 0 según ADR 006 §1; las combinaciones que los `check` prohíben (`in_clinic` + `legacy`, `in_clinic` + `verified`, `legacy` + `verified`) → `invalid_consent_trust` si se evalúan sin fila |
| A2 | Estado vigente, juego compartido (SQL y dominio dan lo mismo): sin eventos; solo `legacy`; en línea → en línea; consultorio → en línea; en línea → revocación; revocación → en línea; revocación → consultorio; revocación → verificado; legacy → revocación → en línea; dos revocaciones seguidas | Tabla de ejemplos del ADR 006 §3 |
| A3 | Mismo juego con `verified` y `any_booking` (dueño hace `create or replace` dentro de la transacción) | Revocación → verificado: consiente con `verified`; revocación → en línea: consiente con `any_booking` |
| A4 | Empate de `occurred_at` entre `granted` y `revoked` | Revocó (SQL y dominio) |
| A5 | Política de restablecer con valor desconocido (R1) | `invalid_consent_policy` en `privacy_consent_current`, en la revocación, en la purga (falla entera) y en **toda** reserva: mismo error para paciente nuevo y existente, con `per_booking` y con `reuse_previous`; nada escrito |
| A6 | `PRIVACY_CONSENT_RESTORE_POLICY` de TypeScript | Igual a `privacy_consent_restore_policy()` |
| A7 | Revocar paciente propio con consentimiento | Un evento `revoked`, `in_clinic`, `recorded_by` = usuario, `unverified`, versión vigente, sin cita; `access_log` con `create consent`, origen `app`, actor = usuario |
| A8 | Revocar dos veces | Segunda llamada devuelve el mismo id; un solo evento |
| A9 | Revocar paciente sin eventos | Un evento `revoked`; estado revocó |
| A10 | Revocar paciente de otro consultorio / id inexistente | `patient_not_found` en los dos; nada escrito; ninguna línea en `access_log` |
| A11 | Revocar con versión `null`, `legacy`, retirada, texto libre | `notice_version_invalid`; nada escrito |
| A12 | `authenticated` sin consultorio | `not_allowed` |
| A13 | `privacy_consent_revocation_erases()` distinto de `false` (dueño) | `invalid_consent_policy`; nada escrito |
| A14 | **Revocación seguida de reserva en línea** del mismo paciente (`per_booking`) | La reserva responde igual que sin revocación (token, sin error); agrega su evento; estado sigue revocó; la tarjeta lo marca "sin efecto" |
| A15 | **Ruta pública sin fugas:** mismo intento de reserva para un paciente revocado y uno sin revocar (mismos datos salvo el paciente) | Mismo tipo de respuesta y mismos errores en cada paso de validación; `booking_view` y `cancel_booking` devuelven lo mismo que antes; ninguna función pública lee el estado (catálogo: dependencias de las funciones públicas) |
| A16 | `reuse_previous` con evento que decide `granted` de la versión vigente pero un `granted` en línea más reciente de otra versión | Sin evento nuevo (mira el que decide) |
| A17 | `reuse_previous` con revocación vigente | Evento nuevo; estado sigue revocó |
| A18 | **Purga:** vencidos que son el evento que decide (consultorio antiguo seguido de en línea reciente); revocación vigente vencida; el más reciente vencido; vencido sin efecto; vencido reemplazado; paciente borrado; reciente | Borra solo sin efecto, reemplazado y del paciente borrado; conserva el que decide, la revocación vigente, el más reciente y el reciente |
| A19 | **Invariante de la purga** (propiedades, en el dominio): historiales al azar, corte al azar, las tres políticas | `consentState` igual antes y después de quitar `purgeableConsents` |
| A20 | Purga en SQL con el mismo juego de casos, con las tres políticas (`create or replace` dentro de la transacción, como A3) | Mismos ids que `purgeableConsents` con cada política |
| A21 | Permisos: `anon` y `authenticated` sin `execute` en confianza, políticas y `privacy_consent_current`; `anon` y `service_role` sin `execute` en `privacy_consent_revoke`; sigue sin haber `insert` directo para ningún rol | `permission denied` |
| A22 | Catálogo: funciones nuevas `security definer` donde toca, `search_path = ''`; `book_appointment` con la misma firma de 11 parámetros | Como se indica |
| A23 | Action `revokePrivacyConsent`: demo, id inválido, casilla sin marcar, cada error de la base | Mensajes del contrato; sin llamar a la base en demo, id inválido o casilla sin marcar; el log no lleva ids |
| A24 | Demo: `mock/consents.ts` determinista con un paciente ficticio revocado y una reserva posterior | Estado revocó; el evento posterior en `ignoredAfterRevocation` |
| A25 | `check` nuevos (R1, R5), como dueño: `in_clinic` con versión `legacy`; `in_clinic` con `verified`; `legacy` con `verified`; `revoked` con `online_booking` | Los cuatro violan su `check`; las filas existentes (backfill, reservas) los cumplen |
| A26 | Mismo milisegundo (R4): dos eventos con `occurred_at` distinto dentro del mismo milisegundo (un `granted` y un `revoked`, en los dos órdenes de microsegundos) | SQL y dominio dan el mismo evento que decide (revocó) y el mismo orden de `sortConsents` |
| A27 | Bitácora de la revocación con `medicos.access_origin` ya puesto a otro valor en la sesión | La línea sale con origen `app` |

Mutación (al menos): un `granted` en línea que anule una revocación con la política provisional; la purga
que borre el evento que decide; la revocación sin comprobar el consultorio del paciente; el desempate al
revés; validar la política de restablecer después de la salida de paciente nuevo; ordenar sin truncar a
milisegundos; **quitar el `check` de R5**. Cada una debe romper una prueba.

### Fase B

| # | Caso | Esperado |
|---|---|---|
| B1 | Registrar en consultorio | `granted`, `in_clinic`, `recorded_by` = usuario, versión vigente; bitácora origen `app` |
| B2 | En consultorio tras una revocación | Consiente (provisional) |
| B3 | En consultorio dos veces con la misma versión | Un solo evento |
| B4 | Paciente de otro consultorio, inexistente, versión inválida, sin consultorio | Mismos errores que A10–A12 |
| B5 | En consultorio y después reserva en línea | Prueba vigente sigue siendo la de consultorio |
| B6 | Columnas de la opción elegida en 3 y 5 (`check`, valores por defecto, lo previo como `unspecified`) | Según la opción |
| B7 | Si 3B: función de salud con cada estado | Solo un `granted` de nivel 3 vigente da `true` |
| B8 | Permisos de la función nueva | Como A21 |
| B9 | Action `recordInClinicConsent` | Como A23 |

## Pendiente / riesgos

- **Implementación sin empezar:** espera la autorización del dueño (fase A) y las respuestas 3 y 5 (fase B).
- **Corregir una revocación por error** no es posible desde el panel hasta la fase B (no se borra nada).
  Procedimiento mientras tanto (R8), si el dueño acepta lanzar la fase A sola: lo hace **solo el dueño de la
  base**, a petición del médico, con una migración que **agrega** un evento (nunca borra ni edita), registrada
  en una nota de entrega con fecha y motivo genérico, **sin datos del paciente** en el repositorio (ni nombre
  ni id en el texto del commit o de la nota).
- **Ficha, no persona (R3):** la revocación no se refleja en otra ficha de la misma persona. Mitigación
  propuesta como tarea aparte (aviso solo en el panel); pregunta 9.
- **Política:** endurecerla es retroactivo y conservador; relajarla es tarea propia, solo hacia adelante (R6).
- **Efectos de la revocación** (ADR 006 §10): provisional, solo se registra y se muestra.
- **Carrera de milisegundos** reserva/revocación: resultado conservador (ADR 006, riesgos).
- **T-032 (alta manual)** no tiene plan: hace falta antes de la fase B.

## Solicitudes a otros agentes

- `seguridad`: T-031.1, revisar el ADR 006 **antes** de implementar (requisito de T-003).
- `dominio`: T-031.2. `backend-supabase`: T-031.3, T-031.4, T-031.8. `frontend`: T-031.5, T-031.9.
  `qa`: T-031.6, T-031.10.
- `revisor`: que ninguna respuesta pública dependa del estado del consentimiento; que la regla de §3 sea la
  misma en SQL y en el dominio; que ninguna escritura del panel tome `recorded_by`, canal o fecha de un
  parámetro.

## Preguntas para el dueño del producto (para revisar con su abogado; no es asesoría legal)

De T-031 (cada una con su valor provisional, que queda activo mientras no responda):

1. **Restablecer tras una revocación:** si un paciente revocó en el consultorio y después alguien reserva
   en línea con sus datos, ¿esa reserva restablece el consentimiento? Opciones: solo uno nuevo en el
   consultorio / también uno en línea verificado (T-029) / cualquier reserva. **Provisional: solo en el
   consultorio** (`privacy_consent_restore_policy()` = `'in_clinic'`).
2. **Menores y representantes en la revocación y el consentimiento en consultorio:** ¿quién puede revocar o
   consentir por un menor u otra persona, y debe quedar registrado quién fue? Opciones 5A, 5B y 5C del ADR
   006 §8. **Provisional:** no se registra quién (lo previo quedará `unspecified` si luego se agrega la
   columna); el médico registra lo que el paciente o su representante le pide en persona.
3. **¿Revocar borra los registros anteriores?** **Provisional: no** (`privacy_consent_revocation_erases()` =
   `false`; el aviso ya lo dice).

Siguen abiertas del ADR 005:

4. **Pregunta 3:** ¿la casilla en línea basta como consentimiento expreso para datos de salud, o se recaba en
   el consultorio (y con firma)? Opciones 3A, 3B, 3C (y la casilla separada) del ADR 006 §8.
5. **Pregunta 5:** menores y representantes (misma decisión que la pregunta 2 de arriba).

Para el líder técnico y el dueño:

6. **¿Se adelanta la fase A** (confianza y revocación) sin esperar las preguntas 3 y 5? No depende de ellas
   ni del alta manual, y es lo que hoy bloquea recibir datos reales.

De la revisión de seguridad (T-031.1, `entregas/T-031-seguridad.md`):

7. **Efectos de la revocación:** ¿qué deja de pasar cuando un paciente revoca (recordatorios, nuevas
   reservas, uso del expediente)? ¿Puede revocar solo algunas finalidades? **Provisional:** solo se registra
   y se muestra en la ficha; nada se bloquea (ADR 006 §10).
8. **Fase A irreversible desde el panel:** ¿acepta lanzar la fase A sabiendo que, hasta la fase B, una
   revocación no se puede corregir ni deshacer desde el panel (solo con el procedimiento de arriba)?
9. **Fichas duplicadas:** ¿quiere, antes de recibir datos reales, un aviso en la ficha (solo en el panel)
   cuando otra ficha del mismo consultorio con el mismo celular y fecha de nacimiento tiene una revocación
   vigente? Sería una tarea aparte.
10. **Si se elige 3B:** ¿el consentimiento en consultorio condiciona solo **crear** datos clínicos, o también
    **leer** el expediente ya existente?

## T-031.1 incorporada (revisión de seguridad del diseño)

**Estado:** hecha. Sin commit. **Archivos cambiados:** ADR 006, esta nota, `docs/equipo/TABLERO.md`.
Apliqué R1 a R9 y los cambios menores de `entregas/T-031-seguridad.md`:

- **R1:** políticas validadas al inicio en `privacy_consent_needs_new` (antes de paciente nuevo y
  `per_booking`), `privacy_consent_current`, la purga y las funciones del panel; dos `check` nuevos para
  `in_clinic` (sin `legacy`, solo `unverified`). Caso A5 reescrito, A25 nuevo. Revisión final: un
  tercer `check` de confianza, `legacy` solo con `unverified`, para que la tabla de niveles no tenga solapes;
  A20 corre con las tres políticas.
- **R2:** regla escrita en ADR 006 §5 y revisión de `seguridad` para toda función pública futura que lea
  `privacy_consents`.
- **R3:** riesgo aceptado (ficha, no persona) y pregunta 9.
- **R4:** orden por hora truncada a milisegundos, evento, `id`, en SQL y dominio. Caso A26.
- **R5:** `check (event <> 'revoked' or channel = 'in_clinic')`; canal nuevo de revocación = ADR propio. En
  A25 y en las mutaciones.
- **R6:** endurecer puede ser retroactivo; relajar, tarea propia hacia adelante con nueva prueba de la
  invariante (también 5B y 18 años).
- **R7:** ADR 006 §10 y pregunta 7. **R8:** procedimiento de corrección y pregunta 8. **R9:** requisitos de
  seguridad en ADR 006 §8 y pregunta 10.
- **Menores:** `for share` sobre la fila del paciente; `set medicos.access_origin = 'app'` en la función (caso
  A27); expresión exacta del candado; `currentConsent` sin política usa `PRIVACY_CONSENT_RESTORE_POLICY`.
- ADR 006 a "aceptada, pendiente de implementar".

## Confirmación tras T-032 (fase A autorizada)

El dueño del producto autorizó por escrito, el 2026-12-18, hacer la fase A (T-031.2 a T-031.7) sin esperar
las preguntas 3 y 5 (pregunta 6 de esta nota, (h) del plan). Revisé T-032 (commit 299a2de, notas `T-032-*`,
`20261211000000_manual_patient_creation.sql`): solo agrega `person_name_normalize`, `person_input_error` y
`create_patient`; no toca `privacy_consents`, `privacy_consent_needs_new`, `book_appointment`,
`purge_privacy_consents`, la tarjeta Privacidad, `mock/consents.ts` ni `privacy.ts`. El contrato sigue
vigente con estos ajustes:

1. **Migración:** `supabase/migrations/20261212000000_privacy_consent_trust.sql`.
2. **`src/features/patients/actions.ts` ya existe** (T-032, `createPatientAction`): `revokePrivacyConsent` y
   `ConsentActionState` se **agregan** a ese archivo; no se toca `createPatientAction` ni su comentario de la
   fase B. `tests/lib/patients-actions.test.ts` también existe: A23 lo **amplía**.
3. **Aviso `?nueva=1`** (`patients/[patientId]/page.tsx`) sigue usando `currentConsent(consents)`, que con la
   fase A devuelve el evento que decide **solo si el estado es `granted`** y `null` si es `revoked` o `none`
   (ADR 006 §3). Así el aviso y la tarjeta leen el mismo dato. Nunca usar ahí `consentState(...).deciding`
   (no es nulo tras una revocación). Prueba en T-031.6: ficha con revocación vigente → el aviso dice "Sin
   consentimiento…"; con consentimiento vigente → no (cubre lo pendiente de T-032/T-034).
