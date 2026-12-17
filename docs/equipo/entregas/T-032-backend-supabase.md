# T-032.1 · Alta manual de pacientes (base, datos y action) · backend-supabase

**Estado:** hecha (en revisión). Sigue el plan `entregas/T-032-arquitecto.md`.
**Archivos cambiados:**
- `supabase/migrations/20261211000000_manual_patient_creation.sql` (nuevo)
- `src/lib/domain/booking-input.ts` (`parsePersonFields`, `PersonField`, `PersonFieldProblem`, `PersonFields`)
- `src/lib/domain/patient-input.ts` (nuevo)
- `src/lib/data/types.ts`, `src/lib/data/repository.ts`, `src/lib/data/supabase/source.ts`, `src/lib/data/mock/source.ts`
- `src/features/patients/actions.ts` (nuevo)
- `docs/equipo/TABLERO.md` (T-032.1 en revisión)

**Qué hice:**
- Migración con `person_name_normalize`, `person_input_error` (puras, mismas reglas y orden que
  `book_appointment`) y `create_patient` **security invoker**: la RLS existente de `patients` limita
  la búsqueda de duplicados y el alta al consultorio del médico. Valida con la zona del consultorio,
  toma el candado por médico de la reserva, avisa duplicados probables (misma fecha de nacimiento y
  mismos 10 dígitos de celular; tope 20, orden `created_at, id`) y crea solo si todas las
  coincidencias están confirmadas. Sin parámetro de consentimiento; no escribe en `privacy_consents`.
  Bitácora: la del trigger existente (`create`, origen `app`). `book_appointment` no cambia.
- `parseBookingInput` usa `parsePersonFields`; su salida es la misma (las pruebas actuales pasan sin
  cambios). `patient-input.ts`: `parseNewPatientInput` (textos para el médico),
  `probableDuplicates` (espejo de la regla SQL), `createPatientErrorFields`, `MAX_DUPLICATE_CANDIDATES`.
- `createPatient` en `DataSource`, las dos fuentes y `repository.ts`; demo: avisa contra los
  pacientes ficticios y nunca guarda (`not_saved`).
- `createPatientAction` según la tabla del plan. Comentario en el punto donde la fase B de T-031
  conectaría el consentimiento en consultorio (tras `created`, antes del `redirect`); no implementado.

**Códigos de error de `create_patient`:** `not_allowed`, `invalid_name`, `invalid_phone`,
`invalid_email`, `invalid_birth_date`. La fuente Supabase convierte los `invalid_*` en
`{ status: "invalid", fields }` (`invalid_name` marca nombre y apellidos) y lanza error con solo el
código para lo demás.

**Cómo lo verifiqué:**
- `npx tsc --noEmit`, `npm run lint`, `npm run build`: sin errores.
- `npm test`: 22 archivos, 429 pruebas en verde. `npm run test:db`: 9 archivos, 536 pruebas en
  verde; la migración se aplica en el Postgres temporal de `tests/db/global-setup.ts`.
- Comprobación manual con un archivo temporal (ya borrado) sobre ese Postgres: alta normalizada sin
  consentimiento y con una sola línea de bitácora (`app`, actor A, también con otro origen puesto
  antes en la sesión); duplicado sin escritura ni bitácora; celular guardado con espacios; otra fecha
  u otro celular crean; confirmación parcial vuelve a avisar y total crea; cada código de error;
  aislamiento entre consultorios (un id de otro consultorio en `p_acknowledged` no cambia nada);
  `not_allowed` sin consultorio; `anon` sin permiso; catálogo (invoker, volátil, `search_path`,
  origen); dos altas simultáneas dan una `created` y una `duplicate`. Demo: un paciente ficticio da
  `duplicate`, confirmado da `not_saved` y el conjunto no cambia.

**Pendiente / riesgos:**
- No hay Supabase CLI en este entorno: la migración se probó en el Postgres temporal con el stub de
  Supabase, no en un Supabase local.
- Las reglas SQL quedan en dos copias (`book_appointment` y `person_input_error`) hasta T-030, como
  prevé el plan.
- El texto del modo demo ("Es una demostración: la ficha no se guardó.") lo pone el formulario: un
  archivo `"use server"` solo puede exportar funciones.

**Solicitudes a otros agentes:**
- `frontend` (T-032.2): usar `createPatientAction` y `NewPatientFormState` de
  `src/features/patients/actions.ts`; campos `firstName`, `lastName`, `birthDate`, `phone`, `email` y
  `acknowledged` (oculto, repetible).
- `qa` (T-032.3): casos P1–P17, D1–D5, M1 y X1–X7 del plan.
- `seguridad` (T-032.4): revisión del alta (función invoker con RLS, sin consentimiento, logs sin
  datos personales, `acknowledged`).

**Preguntas para el dueño del producto:** las del plan (celular obligatorio, menores, aviso por
correo). Despliegue: correr `20261211000000_manual_patient_creation.sql` después de
`20261210000000_privacy_consents.sql`, en el mismo despliegue que la app o antes, nunca después.

## Ajustes tras revisión

Hallazgo 2 de `seguridad` (T-032-seguridad.md): tope de `p_acknowledged` en la base. La migración
`20261211000000_manual_patient_creation.sql` no se ha desplegado, así que se corrigió en el mismo archivo.

- `create_patient` rechaza más de **20** ids con `too_many_acknowledged` (mismo estilo que los demás códigos),
  después de validar los datos y **antes del candado**; no escribe ficha ni bitácora. 20 = `MAX_DUPLICATE_CANDIDATES`
  (`src/lib/domain/patient-input.ts`), el mismo que usa la action y el `limit 20` de la lista de coincidencias.
- Endurecimiento extra: se quitan los `null` del arreglo. Antes, un `null` hacía que `id <> all (v_ack)` nunca
  fuera verdadero y la ficha se creaba sin confirmar las coincidencias (solo vía RPC directa, propio consultorio).
- Fuente Supabase: recorta a `MAX_DUPLICATE_CANDIDATES` tras filtrar uuid y repetidos; `too_many_acknowledged`
  se lanza con solo el código (la action lo muestra como error genérico y registra solo el código).
- Pruebas: `tests/db/manual-patient.db.test.ts` (20 ids pasan; 21 dan `too_many_acknowledged` sin escribir
  ficha ni bitácora; un `null` no salta el aviso) y `tests/lib/supabase-create-patient.test.ts` (código y recorte).
- Despliegue sin cambios: la misma migración, en el mismo despliegue que la app.
