# T-032 · Alta manual de pacientes en el panel · arquitecto

**Estado:** hecha (plan). T-032 pasa a `en curso`; la implementación empieza con T-032.1.
**Archivos cambiados:** esta nota, `docs/equipo/TABLERO.md`. Sin ADR nuevo (ver "Decisiones").
**Qué hice:** leí `AGENTS.md`, ADR 001 a 006, las notas de T-002, T-003, T-009 y T-031 (arquitecto y
seguridad), `booking-input.ts`, `phone.ts`, `patients.ts`, `types.ts`, `repository.ts`, las dos fuentes de
datos, `features/patients/`, `features/settings/actions.ts`, `features/booking/actions.ts`,
`onboarding/sample-data.ts`, las migraciones `initial_schema` (tabla y RLS de `patients`), `access_log`
(trigger) y `privacy_consents` (`book_appointment` actual), `tests/db/helpers.ts`,
`tests/db/booking-guards.db.test.ts`, `tests/domain/booking-input.test.ts` y `e2e/booking.spec.ts`.
**Cómo lo verifiqué:** lectura de código y búsquedas. No cambié código.

## Lo que ya existe y se aprovecha

- **RLS:** `patients: solo del médico` (`for all`, `using` y `with check` con `current_doctor_id()`). El
  `insert` de `authenticated` ya está permitido (lo usa la carga de datos de ejemplo), así que no hace falta
  ninguna política nueva.
- **Bitácora (ADR 002):** el trigger `patients_access_log_write` ya registra toda alta: `create patient`,
  `patient_id` = la ficha, `actor_user_id = auth.uid()`, origen `app`. La pantalla Actividad ya dice
  "Paciente creado". **No se cambia la bitácora.**
- **Validación:** `parseBookingInput` tiene las reglas de nombre, correo, celular y fecha de nacimiento; en
  SQL las repite `book_appointment` (en línea dentro de la función).
- **Tarjeta Privacidad:** sin eventos ya muestra "Sin consentimiento registrado." (ADR 006 §7 la conserva).
- **Teléfonos guardados:** la reserva guarda E.164 (`+528112345678`); los datos de ejemplo guardan
  `+52 81 0000 0001` (con espacios). La comparación de duplicados debe ir por los 10 dígitos.

## Decisiones (reversibles; no hace falta ADR)

1. **Función SQL `security invoker` con RLS, no `security definer`.** Razón: la búsqueda de duplicados y el
   `insert` corren con los permisos del médico, así que RLS impide por construcción ver o devolver fichas de
   otro consultorio aunque el `where` tuviera un error. `definer` no aportaría nada: el `insert` directo ya
   está permitido por RLS (y no se puede quitar sin romper la carga de ejemplos). La función agrega lo que el
   `insert` directo no tiene: validación en la base, candado y aviso de duplicados.
2. **Una sola regla de validación por lenguaje.** TypeScript: `booking-input.ts` exporta
   `parsePersonFields` (núcleo común) y `parseBookingInput` pasa a usarlo **sin cambiar su salida**. SQL: dos
   funciones internas nuevas (`person_name_normalize`, `person_input_error`) con las mismas reglas que
   `book_appointment`. `book_appointment` **no se toca ahora** (evita cambiar la función pública más sensible
   en esta tarea); pasar a usarlas queda en T-030, que ya abre esa función. Las dos copias SQL se atan con un
   juego de casos compartido en las pruebas (como hoy entre dominio y SQL).
3. **Duplicado probable** = misma ficha del **mismo consultorio** con la misma fecha de nacimiento y los
   mismos 10 dígitos de celular, sin mirar el nombre (justo para atrapar "Ma. Guadalupe" frente a "María
   Guadalupe"). Gemelos o familias con mismo celular y fecha dan aviso: por eso decide el médico.
4. **Confirmación por ids, no por bandera.** El segundo envío manda los ids de las fichas que el médico vio
   (`p_acknowledged`). La base vuelve a buscar y crea solo si **todas** las coincidencias actuales están en esa
   lista; si apareció otra (o cambió el celular o la fecha), vuelve a avisar. Un id ajeno o inventado no
   coincide con nada visible por RLS: no da error ni revela nada.
5. **Mismo candado que la reserva:** `pg_advisory_xact_lock(hashtextextended(doctor_id::text, 0))`. Serializa
   dos altas iguales simultáneas y un alta con una reserva en línea del mismo consultorio.
6. **`DataSource` gana `createPatient`** (a diferencia de T-031, cuyas escrituras van solo por action). Razón:
   la demo debe avisar duplicados de verdad contra los pacientes ficticios y la prueba e2e corre en demo. La
   demo **no guarda** (servidor compartido entre visitantes, mismo criterio que ADR 002 §6).
7. **Consentimiento: el alta nunca lo registra.** `create_patient` no tiene parámetro de consentimiento y no
   puede escribir en `privacy_consents` (`authenticated` no tiene `insert` ahí; se prueba). Las escrituras de
   consentimiento siguen solo en las funciones `privacy_*` (ADR 006 §5).
8. **Ruta:** `/patients/new` (las rutas del panel están en inglés; el segmento fijo gana a `[patientId]`).

## Contrato

### SQL · `supabase/migrations/20261211000000_manual_patient_creation.sql`

| Objeto | Firma | Permisos | Nota |
|---|---|---|---|
| `public.person_name_normalize(p text)` | `returns text`, `immutable`, `sql`, `search_path = ''` | `revoke all` a `public`, `anon`, `service_role`; `grant execute` a `authenticated` | NFC, espacios repetidos a uno, sin espacios al inicio ni al final: la expresión exacta de `book_appointment` |
| `public.person_input_error(p_first text, p_last text, p_date_of_birth date, p_phone text, p_email text, p_today date)` | `returns text` (código o `null`), `immutable`, `search_path = ''` | igual | Recibe nombres ya normalizados y correo en minúsculas. Mismas reglas y mismo orden que `book_appointment`: `invalid_name`, `invalid_phone`, `invalid_email`, `invalid_birth_date`. Es pura: concederla a `authenticated` no expone datos (la necesita porque `create_patient` es invoker) |
| `public.create_patient(p_first_name text, p_last_name text, p_date_of_birth date, p_phone text, p_email text, p_acknowledged uuid[] default '{}')` | `returns table (outcome text, patient_id uuid, first_name text, last_name text, created_at timestamptz)`, `plpgsql`, `volatile`, **`security invoker`**, `search_path = ''`, `set medicos.access_origin = 'app'` | `revoke all` a `public`, `anon`, `service_role`; `grant execute` a `authenticated` | Pasos abajo |

Pasos de `create_patient`:

1. `v_doctor := public.current_doctor_id()`; `null` → `raise exception 'not_allowed'`.
2. Zona del consultorio (`doctors` → `clinics`, visible por RLS); `v_today := (now() at time zone tz)::date`.
3. Normaliza: nombres con `person_name_normalize`; correo como `book_appointment` (sin espacios en los
   extremos, minúsculas). `person_input_error(...)` no nulo → `raise exception '<código>'`. Nada escrito.
4. Candado por médico (decisión 5).
5. Coincidencias: `patients` con `doctor_id = v_doctor`, `date_of_birth = p_date_of_birth` y
   `right(regexp_replace(phone, '[^0-9]', '', 'g'), 10) = right(p_phone, 10)`. Si alguna **no** está en
   `coalesce(p_acknowledged, '{}')` → devuelve una fila `outcome = 'duplicate'` por coincidencia (todas, orden
   `created_at, id`, tope 20) con `patient_id`, nombres y `created_at`. Nada escrito, ninguna línea de
   bitácora.
6. Si no → `insert into public.patients (doctor_id, first_name, last_name, date_of_birth, email, phone)` con
   lo normalizado (celular E.164 tal como llega validado) → **una** fila `outcome = 'created'`. El trigger
   escribe `create patient`, origen `app`, actor `auth.uid()`.

Errores (mensaje): `not_allowed`, `invalid_name`, `invalid_phone`, `invalid_email`, `invalid_birth_date`.
Cabecera de la migración: qué agrega, que `book_appointment` no cambia, que no hay datos personales nuevos ni
cambio de bitácora, y despliegue.

**Despliegue:** solo agrega funciones; no cambia ninguna firma existente. Va **en el mismo despliegue** que
el código; también es seguro aplicar la migración antes que la app (nunca la app antes: el botón fallaría con
error genérico).

### TypeScript

`src/lib/domain/booking-input.ts` (cambio pequeño, lo hace **backend-supabase**; la salida de
`parseBookingInput` debe quedar idéntica, la vigilan las pruebas actuales sin editarlas):

```ts
export type PersonField = "firstName" | "lastName" | "birthDate" | "phone" | "email";
export type PersonFieldProblem = "missing" | "invalid";
export interface PersonFields { firstName: string; lastName: string; birthDate: ISODate; phone: string /* E.164 */; email: string /* "" o minúsculas */ }
/** Núcleo común de la reserva y del alta manual: normaliza y valida, sin textos. */
export function parsePersonFields(raw: Record<string, string>, todayIso: ISODate):
  | { ok: true; value: PersonFields }
  | { ok: false; problems: Partial<Record<PersonField, PersonFieldProblem>> };
```

`parseBookingInput` llama a `parsePersonFields` y traduce los problemas a sus textos actuales; el
consentimiento, el horario y la marca se quedan donde están.

`src/lib/domain/patient-input.ts` (nuevo, **backend-supabase**):

```ts
export type NewPatientInput = PersonFields;
export const MAX_DUPLICATE_CANDIDATES = 20;
/** Textos para el médico ("Escribe el nombre.", "Usa solo letras en los apellidos.", "Revisa la fecha de nacimiento."…). */
export function parseNewPatientInput(raw: Record<string, string>, todayIso: ISODate):
  | { ok: true; value: NewPatientInput }
  | { ok: false; fields: Partial<Record<PersonField, string>> };
/** Espejo de la regla SQL: misma fecha y mismos 10 dígitos (phoneDigits). Orden createdAt, id; tope 20. */
export function probableDuplicates(patients: readonly Patient[], input: Pick<NewPatientInput, "phone" | "birthDate">): Patient[];
```

`src/lib/data/types.ts`:

```ts
export interface DuplicateCandidate { id: ID; firstName: string; lastName: string; createdAt: ISODateTime }
export type CreatePatientResult =
  | { status: "created"; patientId: ID }
  | { status: "duplicate"; candidates: DuplicateCandidate[] }
  | { status: "invalid"; fields: Partial<Record<PersonField, string>> } // la base rechazó (p. ej. fecha de mañana en la zona del consultorio)
  | { status: "not_saved" }; // demo: válido y confirmado, pero no se guarda

// en DataSource:
/** Alta manual (T-032). Valida otra vez, avisa duplicados probables del consultorio y crea. Nunca registra consentimiento. */
createPatient(input: NewPatientInput, acknowledged: readonly ID[]): Promise<CreatePatientResult>;
```

- `supabase/source.ts`: filtra `acknowledged` con `isUuid` (descarta lo demás), `rpc("create_patient", …)`,
  mapea filas; `invalid_*` → `invalid` con el texto del campo; `not_allowed` y lo desconocido → `throw new
  Error(<código>)` (sin datos del paciente).
- `mock/source.ts`: `probableDuplicates(data().patients, input)`; coincidencias no confirmadas →
  `duplicate`; si no → `not_saved`. No modifica el conjunto ficticio.
- `repository.ts`: `export const createPatient = (input, acknowledged) => source.createPatient(input, acknowledged);`
  (sin `cache`).

`src/features/patients/actions.ts` (nuevo, `"use server"`; T-031.4 agregará después `revokePrivacyConsent` al
mismo archivo):

```ts
export interface NewPatientFormState {
  error?: string;
  fields?: Partial<Record<PersonField, string>>;
  /** Lo escrito, para no perderlo al avisar (React 19 reinicia el formulario tras la action). */
  values?: Partial<Record<PersonField, string>>;
  duplicates?: DuplicateCandidate[];
  demo?: boolean;
}
export async function createPatientAction(_: NewPatientFormState, form: FormData): Promise<NewPatientFormState>;
```

Campos: `firstName`, `lastName`, `birthDate`, `phone`, `email` (opcional) y `acknowledged` (repetible,
oculto; se toman como máximo 20 cadenas de hasta 64 caracteres). `todayIso` = día UTC de `getNow()` (como la
reserva; la base decide con la zona del consultorio). Resultados:

| Resultado | Respuesta |
|---|---|
| `parseNewPatientInput` falla | `{ error: "Revisa los datos marcados.", fields, values }`, sin llamar a la fuente |
| `duplicate` | `{ duplicates, values }` |
| `invalid` | `{ error: "Revisa los datos marcados.", fields, values }` |
| `created` | `revalidatePath("/patients")` y `redirect("/patients/<id>?nueva=1")` |
| `not_saved` | `{ demo: true, values }`, texto: "Es una demostración: la ficha no se guardó." |
| excepción | `{ error: "No pudimos crear la ficha. Inténtalo de nuevo.", values }`; al log solo el código |

## Interfaz (frontend)

- `/patients`: botón **"Nuevo paciente"** en `PageHeader` (`actions`), acción principal de la pantalla
  (acento), icono `UserPlus`.
- `/patients/new` (`src/app/(doctor)/patients/new/page.tsx`) con `src/features/patients/new-patient-form.tsx`:
  nombre, apellidos, fecha de nacimiento, celular (`PhoneInput`), correo opcional; errores por campo como en
  la reserva; valores conservados con `state.values`. Una línea fija antes del botón: "La ficha se crea **sin
  consentimiento de privacidad registrado**."
- **Aviso de duplicado** (paleta aqua de avisos, no `danger`: no es un error), en el mismo formulario: "Ya hay
  {n} ficha(s) con este celular y fecha de nacimiento." y la lista (nombre enlazado a la ficha, "creada el
  {fecha}" en la zona del consultorio). Acciones: **"Crear de todos modos"** (acción principal; reenvía con
  los `acknowledged` ocultos) y "Revisar datos" (texto). Foco en el aviso al aparecer.
- Ficha con `?nueva=1`: aviso aqua breve arriba: "Ficha creada. **Sin consentimiento de privacidad
  registrado.**" La tarjeta Privacidad **no cambia** (ADR 006 §7 es de T-031).
- `/patients/new` no muestra datos de una ficha concreta: no llama a `recordView`. La lista de coincidencias
  es como el listado (ADR 002 §3: los listados no cuentan como lectura).
- Escritorio y 390 px sin scroll horizontal; guía de diseño.

## Punto de conexión con la fase B de T-031 (no se implementa ahora)

- **Dónde:** la tarjeta Privacidad de la ficha (`features/patients/privacy-consents-card.tsx`), botón
  "Registrar consentimiento en consultorio" (T-031.9, ADR 006 §7) → `recordInClinicConsent` →
  `privacy_consent_record_in_clinic`. La ficha nueva llega ahí por el `redirect` del alta. **El alta no
  necesita ningún cambio para la fase B.**
- **Si el dueño pide registrarlo al crear la ficha:** una casilla en `new-patient-form.tsx` y, en
  `createPatientAction`, tras `status: "created"` y antes del `redirect`, una llamada aparte a la misma lógica
  de `recordInClinicConsent`. Si falla, la ficha queda creada y "sin consentimiento" (falla segura: nunca un
  consentimiento falso). **Nunca** se agrega un parámetro de consentimiento a `create_patient`.
- backend-supabase deja en `createPatientAction`, en ese punto, un comentario de una línea que lo indique.

## Subtareas, orden y dependencias

```
T-032.1 backend-supabase ─┬─> T-032.2 frontend ─┐
                          └─> T-032.3 qa ───────┴─> (e2e de T-032.3 tras T-032.2) ─> T-032.4 seguridad ─> revisor ─> commit ─> T-032.5 arquitecto
```

| ID | Dueño | Qué | Terminado cuando |
|---|---|---|---|
| T-032.1 | backend-supabase | Migración (contrato SQL), `parsePersonFields` en `booking-input.ts`, `patient-input.ts`, `types.ts`, las dos fuentes, `repository.ts`, `features/patients/actions.ts` | `tsc`, `lint`, `build` en verde; `npm test` y `npm run test:db` actuales en verde **sin editar** las pruebas de `parseBookingInput`; migración aplicada en Supabase local; nota de entrega con la lista de códigos de error |
| T-032.2 | frontend | Botón, `/patients/new`, formulario, aviso de duplicado, aviso `?nueva=1` en la ficha | `tsc`, `lint`, `build`; revisado en escritorio y 390 px en demo (formulario, errores, aviso de duplicado con un paciente ficticio, mensaje de demo); guía de diseño |
| T-032.3 | qa | Casos de abajo; mover las listas de casos de `booking-guards.db.test.ts` a `tests/fixtures/person-input-cases.ts` y usarlas en las dos pruebas | Todo en verde local y en CI; mutaciones listadas rompen al menos una prueba |
| T-032.4 | seguridad | Revisión: invoker + RLS, sin fugas entre consultorios, bitácora, sin consentimiento escrito, logs sin datos personales, `acknowledged`, textos de consentimiento | Nota con aprobado o hallazgos |
| T-032.5 | arquitecto | `README.md` (migración nueva), `docs/arquitectura.md` (alta manual), ADR 005 §contexto/ADR 006 (T-032 hecha) | Después del commit |

T-032.2 y la parte unitaria/SQL de T-032.3 pueden ir en paralelo tras T-032.1 (no comparten archivos).

## Casos de prueba (qa)

Archivos: `tests/db/manual-patient.db.test.ts` (nuevo), `tests/fixtures/person-input-cases.ts` (nuevo),
`tests/db/booking-guards.db.test.ts` y `tests/domain/booking-input.test.ts` (usar el fixture),
`tests/domain/patient-input.test.ts`, `tests/domain/mock-create-patient.test.ts`,
`tests/lib/patients-actions.test.ts`, `e2e/patients.spec.ts`.

### Base de datos (`test:db`)

| # | Caso | Esperado |
|---|---|---|
| P1 | Alta válida como A (nombres con espacios de más, correo con mayúsculas) | Una fila `created`; ficha de A con nombres normalizados, E.164, correo en minúsculas; **ninguna** fila en `privacy_consents` para ella |
| P2 | Bitácora del alta, también con `medicos.access_origin` puesto antes a otro valor en la sesión | Exactamente una línea `create`/`patient`, `entity_id` = `patient_id` = la ficha, origen `app`, actor A, sin `changed_fields` |
| P3 | Juego compartido de nombres, celulares y correos válidos e inválidos | Mismo código que `book_appointment` para cada caso; los válidos se crean; los inválidos no escriben ni ficha ni bitácora |
| P4 | Fecha de nacimiento: hoy en la zona del consultorio, mañana, 120 años exactos, 120 años + 1 día, `null` | Acepta, rechaza, acepta, rechaza, rechaza (`invalid_birth_date`) |
| P5 | Mismo celular y fecha que una ficha de A, otro nombre | Filas `duplicate` con id, nombres y fecha de esa ficha; nada escrito; ninguna línea de bitácora |
| P6 | La ficha existente tiene el celular con espacios (`+52 81 …`, como los datos de ejemplo) | También es `duplicate` |
| P7 | Mismo celular con otra fecha; misma fecha con otro celular | `created` en los dos |
| P8 | Segundo envío con `p_acknowledged` = el id avisado | `created`; quedan dos fichas |
| P9 | Dos coincidencias, se confirma solo una; luego las dos | `duplicate` con las dos; luego `created` |
| P10 | B tiene una ficha con el mismo celular y fecha; A da de alta | `created` sin coincidencias; el id de B en `p_acknowledged` de A no da error ni cambia nada; con una coincidencia propia sin confirmar, A sigue viendo `duplicate` solo con la suya |
| P11 | Ninguna respuesta de A contiene ids de otro consultorio (comprobado como dueño) | Siempre ⊆ fichas de A |
| P12 | C (sin consultorio); `anon`; `service_role` | `not_allowed`; `permission denied` (42501); `permission denied`; nada escrito |
| P13 | `person_input_error` y `person_name_normalize` con el juego compartido | Mismo resultado que `book_appointment`; `anon` sin `execute` |
| P14 | Catálogo | `create_patient` con `prosecdef = false`, `volatile`, `search_path=''` y `medicos.access_origin=app` en `proconfig`; `book_appointment` sigue con 11 parámetros |
| P15 | Concurrencia (`concurrently`): dos altas iguales a la vez sin confirmar (limpiar al final) | Una `created` y una `duplicate` |
| P16 | Reserva en línea posterior con mismo celular, fecha y nombre exactos que la ficha creada a mano | Reutiliza esa ficha (no crea otra) y agrega su evento `online_booking` (ADR 005) |
| P17 | `authenticated` intenta `insert` directo en `privacy_consents` | Sigue sin permiso (el alta no abre esa puerta) |

### Dominio, demo y action

| # | Caso | Esperado |
|---|---|---|
| D1 | `parseNewPatientInput` con el juego compartido | Marca los mismos campos que `parseBookingInput`, con los textos para el médico |
| D2 | `parseBookingInput` | Las pruebas actuales pasan sin cambiar sus expectativas |
| D3 | Normalización: `81 1234 5678`, `(81) 1234-5678`, `+52 81…`; correo con espacios y mayúsculas | E.164; correo limpio |
| D4 | Sin `consent`, `slug`, `typeId`, `startsAt` ni `stamp` | No hay error por ellos |
| D5 | `probableDuplicates`: celular con espacios frente a E.164, otra fecha, orden y tope de 20 | Como la regla SQL |
| M1 | Demo: datos de un paciente ficticio; luego con su id confirmado; luego datos nuevos | `duplicate` con él; `not_saved`; `not_saved`; `listPatients` no cambia |
| X1 | Action con datos inválidos | `fields` y `values`; la fuente no se llama |
| X2 | Action con `duplicate` | `duplicates` y `values` |
| X3 | Action con `created` | `revalidatePath("/patients")` y `redirect("/patients/<id>?nueva=1")` |
| X4 | Action en demo | `demo: true` |
| X5 | `acknowledged` con más de 20 valores o cadenas largas | Se recorta a 20 y se descartan las de más de 64 caracteres |
| X6 | Excepción de la fuente | Mensaje genérico; `console.error` sin nombre, celular ni correo |
| X7 | Fuente Supabase: cada código `invalid_*` de la base | Texto en el campo correcto |

### Punta a punta (demo, `e2e/patients.spec.ts`)

| # | Caso | Esperado |
|---|---|---|
| E1 | Pacientes → "Nuevo paciente" → enviar vacío → datos de un paciente ficticio (tomados del conjunto demo, no copiados a mano) → aviso con su nombre → "Crear de todos modos" | Errores por campo; aviso; los datos siguen escritos; mensaje de demo |
| E2 | Lo mismo a 390 px | Sin scroll horizontal; sin violaciones de CSP (fixture actual) |

Mutaciones (cada una debe romper al menos una prueba): `definer` sin el filtro `doctor_id` (P10, P11),
comparar el celular sin quitar espacios (P6), aceptar con confirmación parcial (P9), quitar el candado (P15),
quitar `set medicos.access_origin` (P2), una regla de nombre distinta a la de `book_appointment` (P3).

## Riesgos

- **Dos copias SQL de las reglas** hasta T-030 (`book_appointment` y `person_input_error`). Mitigado con el
  juego de casos compartido (P3, P13).
- **El `insert` directo sigue abierto por RLS** (lo usa la carga de ejemplos): un cliente propio del médico
  podría saltarse la validación, solo en su propio consultorio. Aceptado; cerrar exige mover la carga de
  ejemplos a una función (tarea aparte si seguridad lo pide).
- **Ficha, no persona (ADR 006 R3):** el alta manual puede crear una segunda ficha de quien ya reservó en
  línea con otro celular. El aviso lo reduce, no lo elimina.
- **Archivo compartido con T-031.4:** `features/patients/actions.ts` lo crea T-032.1; T-031.4 lo amplía. Si
  T-031 fase A se implementa a la vez, en serie.

## Preguntas para el dueño del producto

1. **¿El celular es obligatorio en el alta manual?** Pidió la misma validación que la reserva, donde lo es;
   algunos pacientes (adultos mayores) no tienen. **Provisional: obligatorio.** Hacerlo opcional cambia la
   regla de duplicados (solo con celular).
2. **Menores:** una ficha de un menor suele llevar el celular del padre o la madre; hoy se trata igual que la
   de un adulto. Se resolverá con la pregunta 5 de T-003 (ADR 006 §8); el alta no registra nada de
   representantes.
3. **¿Avisar también por correo y fecha de nacimiento?** **Provisional: no**, solo celular y fecha, como
   pidió.
