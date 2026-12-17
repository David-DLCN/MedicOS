# 006 · Confianza de cada consentimiento, revocación y registro en el consultorio

**Fecha:** 2026-12-14 · **Estado:** aceptada, pendiente de implementar (T-031). Revisada por `seguridad`
(T-031.1, `entregas/T-031-seguridad.md`): aprobada con cambios R1 a R9, ya incorporados. La implementación
espera al dueño del producto. **Afecta a:** backend-supabase, dominio, frontend,
qa, seguridad. Amplía el ADR 005 (§2 estado vigente, §3 política, §8 purga, §10 alcance) y usa la bitácora
del ADR 002 sin cambiar su esquema.

> Este documento no es asesoría legal. Las reglas que dependen de una respuesta legal quedan con un valor
> **provisional y conservador** en una función de política, o como **opciones sin elegir**.

## Contexto

- `privacy_consents` (ADR 005) ya admite `event = 'revoked'`, `channel = 'in_clinic'` (con `recorded_by` no
  nulo, por `check`) y `verification = 'verified'`. Hoy solo se escriben eventos `granted` de
  `online_booking` sin verificar (y los `legacy` del backfill). No hay forma de escribir otra cosa: no hay
  política de `insert` y la única función que inserta es `book_appointment`.
- **Estado vigente hoy** = el evento más reciente (`currentConsent` en `src/lib/domain/privacy.ts` y
  `privacy_consent_needs_new` en SQL). La **purga** conserva el más reciente. Ninguno mira canal ni
  verificación. La revisión de seguridad de T-003 pidió que, al existir eventos de distinta confianza, el
  estado vigente y la purga la ponderen.
- El aviso de privacidad (`/privacidad`) dice que el consentimiento **se puede revocar en el consultorio** y
  que revocar **no borra** los registros anteriores. El panel no puede registrarlo: **bloquea recibir datos
  reales**.
- `book_appointment` lo llama cualquiera con la llave pública. Una reserva sin verificar no modifica la ficha
  de un paciente existente (ADR 004 §8) y no debe revelar nada sobre él: tampoco si revocó.
- La ficha `/patients/[id]` muestra la tarjeta **Privacidad** (`features/patients/privacy-consents-card.tsx`)
  con estado vigente e historial. Las escrituras del panel son server actions (`features/*/actions.ts`) que
  usan el cliente de Supabase con la sesión del médico; en la demo devuelven un aviso y no guardan.
- El alta manual de pacientes ya existe (T-032, `/patients/new`), pero **no registra consentimiento**: las
  fichas nuevas quedan sin consentimiento hasta la fase B.
- Siguen abiertas las preguntas 3 (¿la casilla en línea basta como consentimiento expreso para datos de
  salud?) y 5 (menores y representantes) del ADR 005.

## Opciones

**Cómo se calcula el estado vigente**

1. El evento más reciente (lo de hoy). Una reserva falsa sin verificar anula una revocación hecha en el
   consultorio. **Descartada.**
2. El evento de mayor confianza; a igual confianza, el más reciente. Una revocación en consultorio no podría
   ser anulada por nada de menor confianza (bien), pero tampoco hay forma de que una política futura deje
   que un consentimiento verificado la restablezca sin bajar la confianza de toda revocación (y entonces una
   revocación dejaría de vencer a un consentimiento en consultorio anterior). **Descartada.**
3. **Recorrido cronológico con "resistencia":** cada evento, en orden, cambia el estado solo si su
   confianza alcanza la resistencia del estado actual; una revocación siempre surte efecto y su resistencia
   la fija una función de política. **Elegida** (§3).

**Dónde vive la regla**

1. Solo en SQL y la UI lee el estado calculado. Sin riesgo de desalineación, pero la demo no tiene base y
   la tarjeta necesita marcar eventos "sin efecto". **Descartada.**
2. **En SQL (fuente de verdad) y un espejo puro en el dominio**, con las mismas funciones y un juego de casos
   compartido que qa corre en las dos (como `PRIVACY_NOTICE_VERSION`). **Elegida.**

**Cómo escribe el panel**

1. Política RLS de `insert` para `authenticated`. Dejaría escribir cualquier canal, versión, fecha o
   `recorded_by`. **Descartada.**
2. **Funciones `security definer`** que fijan canal, `recorded_by = auth.uid()`, fecha y evento, y validan
   paciente y versión. Mismo patrón que `record_view`. **Elegida.**

**Etiqueta de la revocación en la bitácora**

1. Entidad nueva `consent_revocation` en `access_log` (cambia `check` y `access_log_write`). Más esquema para
   algo que ya dice la propia fila. **Descartada por ahora.**
2. **Etiqueta neutra** "Registro de privacidad agregado" para la entidad `consent`; el detalle (aceptó o
   revocó, quién) está en `privacy_consents` y en la ficha. **Elegida.** Sin cambio de esquema.

## Decisión

### 1. Niveles de confianza: una función

```sql
-- 3 en consultorio · 2 en línea verificado · 1 en línea sin verificar · 0 legacy
public.privacy_consent_trust(p_channel text, p_verification text, p_notice_version text)
  returns smallint  -- immutable, search_path = ''
```

| Nivel | Nombre | Condición | Por qué |
|---|---|---|---|
| **3** | En consultorio | `channel = 'in_clinic'` y versión distinta de `legacy` (el `check` exige `recorded_by`) | Lo registra el médico con su sesión, frente a la persona |
| **2** | Verificado | `online_booking`, `verified` (T-029) y versión distinta de `legacy` | Prueba que quien reservó tiene el celular, no quién es |
| **1** | En línea sin verificar | `online_booking`, `unverified`, versión distinta de `legacy` | Cualquiera puede reservar con datos ajenos (ADR 005, riesgos) |
| **0** | Legacy | `online_booking`, `unverified` y `notice_version = 'legacy'` | Anterior al registro: sin versión ni canal comprobado |

- Cualquier combinación fuera de la tabla → `raise exception 'invalid_consent_trust'` (falla cerrada). Si
  algún día se agrega un canal (p. ej. WhatsApp), la migración debe ampliar esta función; una prueba
  recorre todas las combinaciones que permiten los `check` de la tabla.
- **Ninguna fila guardada puede hacer fallar esta función** (R1): la migración de la fase A agrega a
  `privacy_consents` los `check`
  `check (channel <> 'in_clinic' or notice_version <> 'legacy')`,
  `check (channel <> 'in_clinic' or verification = 'unverified')` y
  `check (notice_version <> 'legacy' or verification = 'unverified')` (este último evita que una fila
  `legacy` caiga a la vez en los niveles 0 y 2: la tabla queda sin solapes). Las filas actuales los cumplen
  (el backfill del ADR 005 §9 escribe `unverified`). Así, los
  errores de evaluación solo pueden venir de la configuración global (funciones de política), nunca del
  historial de un paciente.
- `verification` sigue significando solo la verificación automática del celular (T-029). Los eventos
  `in_clinic` se escriben con `unverified` (lo exige el `check`) y la función no lo mira; la UI no muestra
  "Sin verificar" en ellos.
- **Espejo en el dominio:** `CONSENT_TRUST = { legacy: 0, online: 1, verified: 2, inClinic: 3 } as const`,
  `type ConsentTrust = 0 | 1 | 2 | 3` y `consentTrust(event: PrivacyConsent): ConsentTrust` con `switch`
  exhaustivo (lanza ante un valor desconocido).

### 2. Reglas legales abiertas: funciones de política

Cada pregunta abierta vive en **una** función SQL sin parámetros (como `privacy_consent_policy()`), con el
valor conservador. Endurecerla = una migración de una línea con `create or replace`; relajarla, ver abajo
(R6). Ningún rol de la app ni
`service_role` las ejecuta. Un valor desconocido → `raise exception 'invalid_consent_policy'`.

| Función | Pregunta | Valores | Provisional |
|---|---|---|---|
| `privacy_consent_restore_policy() returns text` | (a) ¿Qué restablece un consentimiento después de una revocación? | `'in_clinic'` (solo uno en consultorio) · `'verified'` (también uno en línea verificado, T-029) · `'any_booking'` (también una reserva sin verificar) | **`'in_clinic'`**: una reserva en línea posterior **no** restablece una revocación |
| `privacy_consent_revocation_erases() returns boolean` | (b) ¿Revocar borra los registros anteriores? | `false` · `true` | **`false`**: append-only, como ya dice el aviso |

- `privacy_consent_restore_policy()` se traduce a la **resistencia** de una revocación: `in_clinic` → 3,
  `verified` → 2, `any_booking` → 1.
- `privacy_consent_revocation_erases()`: **solo está implementado `false`**. La función de revocación lo
  comprueba y, con cualquier otro valor, falla con `invalid_consent_policy`. Si el abogado responde que sí,
  borrar exige su propia tarea: excepción al trigger de conservación, decidir qué prueba queda de la propia
  revocación y cambiar el aviso. Así, cambiar el valor sin esa tarea no borra nada por accidente.
- **Espejo:** `PRIVACY_CONSENT_RESTORE_POLICY = "in_clinic"` en `privacy.ts`; `test:db` comprueba que
  coincide con la función SQL. `consentState` recibe la política como parámetro (pura, se prueba con los
  tres valores).
- **Dónde se validan las políticas (R1):** toda función que las use las valida **al inicio**, antes de
  cualquier salida temprana: `privacy_consent_needs_new` (también con paciente nuevo o `per_booking`),
  `privacy_consent_current`, `purge_privacy_consents` y las funciones del panel. Un valor inválido hace
  fallar todo por igual, nunca según el paciente.
- **Cambiar la política (R6):**
  - **Endurecer** (hacia `in_clinic`) puede ser retroactivo: el estado se recalcula con todo el historial y el
    resultado es más conservador. Basta la migración de una línea.
  - **Relajar** (hacia `verified` o `any_booking`) **no** es una migración de una línea: exige su propia tarea,
    con efecto **solo hacia adelante** (la función de política pasaría a devolver también una fecha de
    vigencia, y las revocaciones anteriores conservan la resistencia que tenían), y repetir la prueba de la
    invariante de la purga (§6), que hoy depende de que todas las revocaciones tengan la misma resistencia.
  - Lo mismo aplica a la opción 5B y a la regla de los 18 años (§8).

### 3. Estado vigente: recorrido con resistencia

**Orden único** (SQL y dominio, R4): la hora **truncada a milisegundos** ascendente
(`date_trunc('milliseconds', occurred_at)` en SQL; el dominio ya trabaja en milisegundos); a la misma hora,
los `granted` antes que los `revoked` (a igualdad, la revocación prevalece); luego `id`. Lo usan
`privacy_consent_current`, la purga y `sortConsents` (más reciente primero: el mismo orden invertido).
`occurred_at` guarda microsegundos, pero ninguna comparación del estado los usa: así la base y la tarjeta
ordenan igual.

**Regla.** Se recorren los eventos del paciente en ese orden, empezando sin estado (resistencia 0):

- un evento `revoked` **siempre** pasa a ser el evento que decide; su resistencia es la de
  `privacy_consent_restore_policy()` (provisional 3);
- un evento `granted` pasa a ser el que decide solo si su confianza es **mayor o igual** que la resistencia
  actual; su resistencia es su confianza;
- si no, queda en el historial **sin efecto**.

El **evento que decide** al final del recorrido da el estado: `granted` → consiente; `revoked` → revocó; sin
eventos → sin consentimiento.

Justificación:

- **Un evento posterior de menor confianza no anula a uno de mayor confianza**: una reserva sin verificar
  no restablece una revocación en consultorio, y tampoco sustituye como prueba a un consentimiento en
  consultorio (la prueba vigente sigue siendo la de mayor confianza; a igual confianza, la más reciente).
- **Revocar siempre surte efecto**, sea cual sea la confianza del consentimiento anterior. Es la dirección
  conservadora: ante la duda, se deja de tratar. Solo el consultorio revoca (nivel 3), y el esquema lo
  exige (§4, R5): una vía nueva de revocación necesita su propio ADR.
- La respuesta a la pregunta (a) cambia un solo número (la resistencia de la revocación), sin tocar el
  recorrido. Relajarlo tiene condiciones propias (§2, R6).

Ejemplos (política provisional):

| Historial (antiguo → reciente) | Decide | Estado |
|---|---|---|
| en línea · en línea | el segundo | consiente |
| consultorio · en línea | consultorio | consiente (el de en línea, sin efecto como prueba) |
| en línea · revocación | revocación | revocó |
| revocación · en línea | revocación | **revocó** (la reserva queda sin efecto) |
| revocación · consultorio | consultorio | consiente |
| legacy · en línea | en línea | consiente |

**SQL** (internas, sin `execute` para ningún rol de la app ni `service_role`):

- `public.privacy_consent_current(p_doctor uuid, p_patient uuid) returns uuid` — `stable`, `plpgsql`: el `id`
  del evento que decide, o `null` si no hay eventos. Un paciente tiene pocos eventos: el recorrido es un
  `for … loop` simple.
- `privacy_consent_needs_new` (misma firma, `create or replace`): **primero** valida
  `privacy_consent_policy()` y `privacy_consent_restore_policy()` (R1), antes de las salidas tempranas de
  paciente nuevo y `per_booking`. Con `reuse_previous`, devuelve `false` solo si el evento que decide es
  `granted` con la versión aceptada ahora; si no hay, es `revoked` o es de otra versión → `true`. Con
  `per_booking`, igual que hoy (no lee eventos).

**Dominio** (`privacy.ts`, puro):

```ts
export type ConsentStatus = "granted" | "revoked" | "none";
export type RestorePolicy = "in_clinic" | "verified" | "any_booking";
export interface ConsentState {
  status: ConsentStatus;
  /** Event that decides the status; null when there are no events. */
  deciding: PrivacyConsent | null;
  /** Granted events left without effect because a revocation resists them (shown in the history). */
  ignoredAfterRevocation: ID[];
}
export function consentState(events: readonly PrivacyConsent[], policy: RestorePolicy): ConsentState;
/** Kept for the card: deciding event when status is "granted", else null. Default policy: PRIVACY_CONSENT_RESTORE_POLICY. */
export function currentConsent(events: readonly PrivacyConsent[], policy?: RestorePolicy): PrivacyConsent | null;
```

`currentConsent` sin política usa `PRIVACY_CONSENT_RESTORE_POLICY`, nunca "el más reciente".

### 4. Revocación desde el panel

```sql
public.privacy_consent_revoke(p_patient uuid, p_notice_version text) returns uuid
-- security definer, volatile, search_path = '', set medicos.access_origin = 'app',
-- execute solo para authenticated
```

Orden de validación y efectos:

1. Políticas (R1): `privacy_consent_restore_policy()` válida y `privacy_consent_revocation_erases()`
   igual a `false`; si no → `invalid_consent_policy`.
2. `v_doctor := public.current_doctor_id()`; `auth.uid()` o `v_doctor` nulos → `not_allowed`.
3. El paciente existe **y** es de `v_doctor`, leyendo su fila con `for share` (la fila no cambia ni se borra
   mientras dura la transacción) → si no, `patient_not_found` (mismo error para "no existe" y "es de otro
   consultorio": no revela existencia).
4. `privacy_notice_accepts(p_notice_version)` → si no, `notice_version_invalid`.
5. Candado por médico, **la misma expresión** que `book_appointment`:
   `perform pg_advisory_xact_lock(hashtextextended(v_doctor::text, 0));`. Serializa con las reservas.
6. Si el estado vigente ya es `revoked` → devuelve el `id` del evento que decide, **sin insertar** (doble
   clic, dos pestañas). Si no hay consentimiento previo, **sí** registra la revocación: deja constancia de
   la oposición y, con la política provisional, impide que una reserva en línea posterior la anule.
7. `insert` con `event = 'revoked'`, `channel = 'in_clinic'`, `recorded_by = auth.uid()`,
   `verification = 'unverified'`, `appointment_id = null`, `occurred_at` por defecto. Ningún valor sale de
   parámetros salvo el paciente y la versión.

- **`notice_version`** (la columna es `not null`): la versión **vigente al revocar**, la que describe cómo se
  revoca. La manda la action desde `PRIVACY_NOTICE_VERSION` (nunca un campo del formulario) y la base la
  valida igual que en la reserva. Durante un cambio de aviso se aceptan las dos versiones (ADR 005 §1).
- **Solo el consultorio revoca, también en el esquema (R5):** la migración de la fase A agrega
  `check (event <> 'revoked' or channel = 'in_clinic')`. Cualquier canal nuevo de revocación (enlace,
  WhatsApp) requiere su propio ADR, con verificación y revisión de `seguridad`; quitar este `check` es parte
  de esa tarea.
- **Bitácora:** el trigger existente escribe `create consent` con origen **`app`** (lo fija la propia función
  con `set medicos.access_origin = 'app'`, sin depender de que no esté puesto) y `actor_user_id = auth.uid()`.
  Sin cambios en `access_log`.
  `features/activity/labels.ts`: la entidad `consent` se lee "Registro de privacidad agregado" + el sufijo de
  origen que ya existe.
- **Action:** `revokePrivacyConsent(patientId)` en `src/features/patients/actions.ts` (`"use server"`): demo →
  aviso de demo sin guardar; `isUuid`; `rpc`; errores conocidos a mensajes cortos; los inesperados al log del
  servidor sin datos del paciente; `revalidatePath` de la ficha.

### 5. Consentimiento en el consultorio

```sql
public.privacy_consent_record_in_clinic(p_patient uuid, p_notice_version text) returns uuid
-- security definer, volatile, search_path = '', set medicos.access_origin = 'app',
-- execute solo para authenticated
```

- Mismas validaciones 1 a 5 de §4 (sin la comprobación de `privacy_consent_revocation_erases()`), con la fila
  del paciente `for share` y el mismo candado. Inserta `event = 'granted'`, `channel = 'in_clinic'`,
  `recorded_by = auth.uid()`, `verification = 'unverified'`, `appointment_id = null`.
- `notice_version` = la versión que el médico mostró (constante del servidor, validada). Es la versión que
  el paciente acepta.
- Si el evento que decide ya es un `granted` en consultorio con la misma versión → devuelve su `id` sin
  insertar.
- Las columnas o pasos extra que pidan las preguntas 3 y 5 (§8) se agregan aquí y solo aquí.
- **Relación con la reserva:** `book_appointment` **no cambia** (ni firma ni errores). Sigue registrando su
  evento `online_booking` según `privacy_consent_needs_new`, que ahora mira el evento que decide (§3). Una
  reserva de un paciente con consentimiento en consultorio agrega su evento (con `per_booking`) sin cambiar
  la prueba vigente.
- **La ruta pública no revela si un paciente revocó.** Regla (R2): **ningún error, salida temprana ni rama
  de `book_appointment` depende del estado o de la confianza del historial de un paciente.** Con
  `reuse_previous`, el único efecto del estado es insertar o no un evento, y la respuesta es la misma. Toda
  función pública futura que lea `privacy_consents` (recordatorios, enlaces) pasa por revisión de
  `seguridad`. En concreto:
  - `book_appointment` responde igual (mismo token, mismos errores, mismo orden de validación) haya o no
    revocación. Con `per_booking` ni siquiera lee los eventos. Los únicos errores de consentimiento que
    puede dar vienen de la configuración global (R1), iguales para paciente nuevo y existente.
  - `booking_view`, `cancel_booking`, el `.ics` y `self_invoice_context` no leen `privacy_consents`.
  - Las funciones de estado, confianza y política no son ejecutables por `anon`; las de §4 y §5, solo por
    `authenticated` y solo sobre pacientes de su consultorio.
- Depende del **alta manual de pacientes** para quien nunca reservó en línea (T-032, ya hecha; el alta no
  registra consentimiento).

### 6. Purga según confianza

`purge_privacy_consents` (misma firma, `create or replace`) valida las políticas **al inicio** (R1: si una
es inválida, falla la purga entera, de forma visible) y borra un evento vencido (más viejo que
`privacy_consent_retention()`) solo si:

- el paciente ya no existe (como hoy; pregunta abierta del ADR 005 §8), **o**
- no es el **evento que decide** (`privacy_consent_current`) **ni** el **más reciente** del paciente.

Así nunca borra la prueba vigente de mayor confianza ni la revocación vigente, y sigue siendo cierto lo que
dice el aviso (se conserva el más reciente mientras exista el expediente). Un evento sin efecto o reemplazado
vence a los 5 años como cualquier otro.

**Invariante** (lo prueba qa con las tres políticas): purgar nunca cambia el estado (`granted`, `revoked`,
`none`) de un paciente que existe. Depende de que todas las revocaciones tengan la misma resistencia (§2,
R6). Espejo en el dominio para la prueba de propiedades:
`purgeableConsents(events, cutoff: ISODateTime, policy): ID[]` (sin reloj: recibe el corte).

### 7. Interfaz (tarjeta Privacidad de la ficha)

Cumple `docs/guia-de-diseno.md`: sin rojo (revocar **no** es un error ni un problema), sin pastillas ni
colores nuevos, acento solo en la acción principal de cada paso.

- **Estado vigente** (una línea, con `consentState`):
  - consiente: "Aceptó el aviso **{versión}** el **{fecha}** · {canal}" + "Sin verificar" solo si es en línea;
  - revocó: "Revocó el consentimiento el **{fecha}** · En consultorio";
  - sin eventos: "Sin consentimiento registrado." (atenuado, como hoy).
- **Historial:** como hoy; los eventos de `ignoredAfterRevocation` llevan debajo, en texto atenuado, "Sin
  efecto: posterior a la revocación".
- **Acciones** (botones secundarios con borde neutro, 40 px de alto, al pie de la tarjeta):
  - "Registrar revocación" si el estado no es `revoked`;
  - "Registrar consentimiento en consultorio" si el evento que decide no es uno en consultorio con la
    versión vigente (llega con la fase B, §9).
- **Confirmación** en la misma tarjeta (bloque que se abre bajo el botón, sin ventana modal), con:
  - qué va a pasar, en una línea ("Queda registrado con tu usuario y la fecha de hoy. No borra los registros
    anteriores.");
  - una casilla obligatoria ("El paciente lo pidió en persona" / "El paciente leyó el aviso **{versión}** y
    aceptó en persona"), con etiqueta ligada;
  - botón **"Confirmar"** (acción principal del bloque, color `primary`) y "Cancelar" (enlace de texto);
  - error debajo, con foco en él; éxito → la tarjeta se recarga con el estado nuevo.
- Escritorio y 390 px sin scroll horizontal. En la demo los botones se ven y la action responde con el
  aviso de demo.
- El aviso de privacidad no cambia en la fase A (ya dice cómo revocar). Si las respuestas a 3 o 5 cambian
  lo que se promete, lo ajusta `seguridad`.

### 8. Lo que depende del dueño: opciones sin elegir

**Pregunta 3 del ADR 005 (¿la casilla en línea basta como consentimiento expreso para datos de salud?)**

| Opción | Qué significa | Impacto en esquema y código |
|---|---|---|
| **3A · La casilla basta** | Todo `granted` cuenta para datos de salud | Ninguno. Lo de este ADR basta |
| **3B · Consultorio obligatorio antes del expediente** | La casilla sirve para agendar; para datos de salud hace falta un `granted` de nivel 3 vigente | Función de política `privacy_consent_health_min_trust()` (3) y función `privacy_consent_health_ok(doctor, patient)`; la usarán las RLS de lo clínico (documentos de T-014 y lo que venga) y la UI para avisar "falta consentimiento en consultorio". Sin columnas nuevas |
| **3C · Firma adjunta** | Como 3B y además una firma del paciente | **3C-1** firma en papel que guarda el consultorio: columna `paper_signature boolean not null default false` y casilla en la confirmación. **3C-2** firma digitalizada: columna `evidence_document_id uuid` que apunta a un documento de T-014 (Storage con RLS por consultorio; la imagen es dato personal) y `check` que la exige en `in_clinic` + `granted`. Depende de T-014 |
| Variante (pregunta 2 de seguridad en T-003) | Casilla separada para datos de salud | Columna `scope text check in ('booking','health')` o dos eventos por reserva; cambia el formulario y `book_appointment` (firma). Compatible con 3A o 3B. Si la revocación puede ser parcial (§10), `scope` aplica también a las revocaciones |

Requisitos de seguridad de cada opción (R9; no eligen nada):

- **3B:** si `authenticated` ejecuta `privacy_consent_health_ok`, la función **no** recibe el médico como
  parámetro (lo toma de `current_doctor_id()`); si no, queda interna. Pregunta legal: si el bloqueo aplica a
  **crear** datos clínicos o también a **leer** el expediente ya existente (la conservación del expediente
  puede ser obligatoria aunque se revoque).
- **3C-2:** la función valida que el documento sea del mismo médico y paciente; el documento no se puede
  borrar mientras exista el evento que lo cita; su lectura deja línea en la bitácora. Pregunta legal: si la
  imagen de una firma es un dato sensible.
- **Variante `scope`:** cambia la firma de `book_appointment`; se borra la anterior en la misma migración
  (como ADR 004 §7).

**Pregunta 5 del ADR 005 (menores y representantes)**

| Opción | Qué significa | Impacto en esquema y código |
|---|---|---|
| **5A · Columnas de catálogo** | Se registra si consintió el titular o un representante, y su vínculo, sin nombres | `consented_by text not null default 'unspecified' check in ('self','representative','unspecified')` y `representative_relation text check in ('parent','guardian','legal_representative')` (nulo salvo representante). Lo previo queda `unspecified` (honesto). Sirve también para quién revoca. En la reserva, una pregunta "¿La cita es para ti o para alguien a tu cargo?" cambia `book_appointment` (parámetro nuevo) |
| **5B · Menores solo en consultorio** | Para un menor, el consentimiento en línea no cuenta como prueba de datos de salud; lo da el representante en el consultorio | Columna `subject_was_minor boolean` fijada al insertar (la edad se calcula con la fecha de nacimiento en la zona del consultorio; no se recalcula si la ficha cambia). La confianza de un evento en línea de un menor baja a 0 en `privacy_consent_trust` (parámetro nuevo). Combina con 5A |
| **5C · Tabla de representantes** | Representantes como registros propios (varios por paciente) | Tabla `patient_representatives` (RLS por consultorio, datos personales nuevos que declarar en el aviso) y `representative_id uuid` en `privacy_consents`. La más completa y la más cara |
| Subpregunta | ¿El consentimiento del representante vence cuando el paciente cumple 18? | Si sí, el recorrido de §3 trata ese evento como sin efecto a partir de esa fecha (regla en la misma función, con la fecha de nacimiento) |

Requisitos de seguridad de cada opción (R9; no eligen nada):

- **5A:** valores de catálogo validados en la base (`check`); sin nombres del representante; la respuesta
  pública de la reserva no cambia según lo elegido.
- **5B:** `subject_was_minor` se fija al insertar y la confianza lo lee de la fila; nunca se recalcula.
  Cambia la resistencia de algunos eventos: tarea propia y nueva prueba de la invariante de la purga (§2, R6).
- **5C:** tabla nueva con RLS por consultorio, trigger de bitácora, permisos explícitos y cambio del aviso.
- **Regla de los 18 años:** el estado pasaría a depender del reloj; exige revisar de nuevo la invariante de la
  purga y el espejo del dominio (hoy puro: tendría que recibir la fecha de corte como parámetro).

Ninguna opción cambia el recorrido de §3 ni las funciones de §4 y §5 más allá de agregar columnas o un
parámetro con valor por defecto, salvo lo que se indica para 5B y la regla de los 18 años.

### 9. Fases y alcance

- **Fase A · Confianza y revocación:** §1 a §4, §6 y la parte de revocación de §7. No depende del alta
  manual ni de la pregunta 3. La pregunta 5 solo agregaría columnas después (lo previo quedaría
  `unspecified`). Es lo que **desbloquea recibir datos reales**.
- **Fase B · Consentimiento en consultorio:** §5 y su parte de §7. Depende del alta manual (T-032, ya hecha) y de las
  respuestas 3 y 5, que siguen abiertas.
- **Fuera:** `verified` (T-029); si un consentimiento de una versión anterior del aviso sigue valiendo tras
  publicar una nueva (hoy el estado no mira la versión, salvo `reuse_previous` en la reserva); qué pasa con
  los eventos al cerrar una cuenta (T-025).

### 10. Efectos de la revocación (pregunta abierta)

Qué deja de pasar cuando un paciente revoca es una pregunta para el dueño y su abogado (R7).

- **Provisional:** la fase A **solo registra y muestra** el estado en la ficha. No bloquea reservas, no
  bloquea la lectura del expediente y no cambia nada en la ruta pública.
- Cuando existan recordatorios (T-013) u otras salidas hacia el paciente, se decidirá si se suspenden para un
  paciente con revocación vigente. Esa consulta se hace **en el servidor**, sin cambiar nada visible en la
  ruta pública, y pasa por `seguridad` (§5, R2).
- **Pregunta:** si la revocación puede ser **parcial**, por finalidad (p. ej. recordatorios sí, datos de
  salud no). Si sí, la variante `scope` de §8 aplica también a las revocaciones.
- No se agrega un campo de motivo ni texto libre a la revocación (minimización de datos).

## Riesgos aceptados

- **Carrera de milisegundos** entre una reserva y una revocación del mismo paciente: `occurred_at` es la hora
  de inicio de la transacción. El candado por médico evita que se intercalen, pero una reserva que empezó
  antes y tomó el candado después queda fechada antes de la revocación. El resultado es el conservador
  (revocó).
- El espejo en TypeScript puede desalinearse de SQL: lo evita el juego de casos compartido que corren las
  dos pruebas.
- Endurecer `privacy_consent_restore_policy()` recalcula estados pasados en la dirección conservadora;
  relajarla exige tarea propia con efecto solo hacia adelante (§2, R6).
- **La revocación se liga a la ficha, no a la persona** (R3). La reserva reutiliza una ficha solo con
  coincidencia exacta (ADR 004 §8); si la misma persona tiene otra ficha en el consultorio, la revocación no
  se refleja en ella. Mitigación propuesta como **tarea aparte**, solo en el panel con sesión (nunca en la
  ruta pública): en la ficha, un aviso discreto cuando otra ficha del mismo consultorio con el mismo celular
  y fecha de nacimiento tiene una revocación vigente. Pregunta al dueño si la quiere antes de recibir datos
  reales.
- **En la fase A una revocación no se deshace desde el panel** (R8). No se puede borrar (append-only): se
  corrige con un consentimiento en consultorio posterior, que llega en la fase B. Si el dueño acepta lanzar
  la fase A sola, una corrección antes de la fase B solo la hace el dueño de la base con una migración que
  agrega un evento (nunca borra), registrada en una nota de entrega y sin datos del paciente en el
  repositorio. La confirmación de §7 reduce el riesgo.
- La bitácora no distingue revocación de consentimiento (etiqueta neutra); el detalle está en la ficha.

## Consecuencias

- El estado vigente deja de ser "el más reciente": se calcula con `privacy_consent_current` en SQL y
  `consentState` en el dominio, con el mismo orden y la misma regla.
- Endurecer la pregunta (a) es una migración de una línea; relajarla o cambiar (b) a `true` es una tarea
  propia (§2). Las preguntas 3 y 5 agregan funciones o columnas sin cambiar la regla, salvo 5B y la regla de
  los 18 años (§8).
- La migración de la fase A agrega cuatro `check` a `privacy_consents` (§1 y §4); las filas actuales los
  cumplen.
- `book_appointment` no cambia; `privacy_consent_needs_new` y `purge_privacy_consents` se reemplazan con la
  misma firma (conservan permisos).
- El panel gana sus dos primeras escrituras sobre `privacy_consents`, ambas por funciones `security definer`
  con `recorded_by = auth.uid()`.
- Con la fase A hecha y revisada, deja de bloquear recibir datos reales la falta de revocación (siguen
  aplicando el resto de requisitos legales).
- Este documento no es asesoría legal.
