# T-034 · Cerrar el alta directa de pacientes · arquitecto

**Estado:** plan listo. **Archivos cambiados:** esta nota y `TABLERO.md` (T-034 en curso, T-034.1 a T-034.5).
Sin código ni commit. Sin ADR nuevo: el cambio amplía ADR 002 (quién escribe en `patients`) y la decisión
reversible de T-032; se refleja en `README.md`/`docs/` tras el commit.

## 1. Alta solo por funciones (hallazgo 3)

**Dato clave:** `create_patient` es `security invoker` e inserta con la política `for all`. Si se quita el
`insert` por RLS sin más, el alta manual se rompe. Por eso la migración también la pasa a **`security definer`**.

**Decisión D1.** Migración `supabase/migrations/20261213000000_patient_insert_via_functions.sql`:
1. `drop policy "patients: solo del médico"` y crear tres políticas `to authenticated` con el mismo
   `using`/`with check` (`doctor_id = public.current_doctor_id()`): `for select`, `for update`, `for delete`.
   Sin política de `insert`. Además `revoke insert on public.patients from anon, authenticated` (defensa en
   profundidad; `service_role` queda como está, nadie de la app lo usa para pacientes).
2. `create or replace function public.create_patient(...)` misma firma, **`security definer`**, mismo cuerpo
   salvo el punto 2 de abajo. Ya filtra todo por `v_doctor` (fichas, médico, consultorio); seguridad debe
   confirmar que no queda ninguna lectura que dependiera de la RLS. Los permisos se conservan con `replace`,
   pero se repiten `revoke`/`grant` explícitos.
3. Nueva `public.load_sample_patients(p_rows jsonb) returns integer`, `security definer`, `volatile`,
   `search_path = ''`, `set medicos.access_origin = 'app'`; `execute` solo `authenticated`.
   - Solo **pacientes** (recomendado): es la única tabla que se cierra; citas, cobros y facturas siguen por
     `insert` con RLS como hoy. Menos superficie `definer` y menos validación. (Opción B, todo en una función,
     daría atomicidad pero cuatro tablas sin RLS de respaldo; no vale la pena para datos de ejemplo.)
   - Reglas: `current_doctor_id()` no nulo (si no, `not_allowed`); mismo candado por médico que
     `create_patient`; **solo si el consultorio no tiene pacientes** (`sample_not_empty`), lo que la hace de un
     solo uso y no sirve para saltarse `create_patient`; `jsonb_typeof = 'array'` y entre 1 y **200** filas
     (`SAMPLE_PATIENT_MAX`; la demo tiene 150).
   - Filas con `jsonb_to_recordset` y lista cerrada de columnas: `id uuid, first_name, last_name,
     date_of_birth date, email, phone, created_at timestamptz`. `doctor_id` **no** se lee del jsonb: siempre
     `v_doctor`. Validación mínima: `person_input_error` sobre nombre normalizado y celular sin espacios
     (la demo usa `+52 81 0000 0001`; se guarda tal cual), `created_at` entre hace 10 años y `now()`.
     Cualquier fila mala → excepción `invalid_sample` (sin detalle) y no se escribe nada. Los ids siguen
     viniendo de `buildSampleRows` (las citas los referencian); un choque de id da el mismo error genérico.
   - Bitácora (ADR 002): el trigger existente escribe una línea `create` por ficha, origen `app`, actor
     `auth.uid()` (sigue siendo el del médico dentro de `definer`). Igual que hoy.
4. Comentario de cabecera con el orden de despliegue (sección 4).

**App (backend-supabase):** `sample-rows.ts` sin cambios de forma (o exporta `SAMPLE_PATIENT_MAX`);
`sample-data.ts` envía la tabla `patients` con `rpc("load_sample_patients", { p_rows })` y el resto por
`insert` en lotes como hoy; mensajes de error iguales. La comprobación `count > 0` de la action se queda
(mensaje amable); la de la base manda.

**Todos los caminos que insertan pacientes y cómo quedan**

| Camino | Rol | Queda |
|---|---|---|
| `book_appointment` (reserva) | `definer` (anon) | Igual |
| `create_patient` (alta manual) | pasa a `definer` | Igual; `manual-patient.db.test.ts` debe seguir en verde |
| Carga de ejemplos | era `insert` authenticated | `load_sample_patients` |
| Demo (`mock/source.ts`) | memoria | Igual |
| `tests/db/seed.sql`; `pool.query` en `access-log` (l. 483) y `link-rate-limit` (l. 429); `sembrar` de `manual-patient`; `sembrarCitasEnLinea` de `booking-guards`; `crearCitaCancelable` de `link-rate-limit` | dueño (`reset role`) | Igual |
| `rls.db.test.ts` `tenantTables` (patients) | authenticated | `patients` sale del caso "crea filas propias": esperar rechazo también en su consultorio; el caso "a nombre de otro" sigue |
| `access-log.db.test.ts` l. 157 | authenticated | Alta con `create_patient(...)`; verifica `create`/`patient`/origen `app` |
| e2e | demo, sin base | Igual |

backend-supabase confirma con `grep -n "insert into public.patients" tests/` y `npm run test:db` que no hay más.

## 2. Tope de 20 confirmaciones

Problema: con más de 20 coincidencias la base muestra 20 pero exige confirmar todas, y no acepta más de 20 ids.
- A. Subir el tope (100): mueve el muro, no lo quita.
- B. Bandera "confirmo todas": una casilla que lo salta todo; peor control.
- **C (recomendada).** Aviso y regla sobre **el mismo conjunto acotado**: las 20 coincidencias **más
  recientes** (`order by created_at desc, id desc limit 20`, en un CTE). Se crea si todas las mostradas están
  confirmadas. Al ordenar de la más nueva a la más vieja, una coincidencia creada entre el aviso y la
  confirmación entra en el conjunto y vuelve a avisar (sin carrera). Las más antiguas fuera de las 20 se dan
  por vistas: con 20 fichas iguales el aviso ya cumplió. `too_many_acknowledged` se queda.
- Pruebas nuevas (db): 21 y 25 coincidencias se crean tras confirmar las 20 mostradas; confirmar 20 que no son
  las mostradas avisa; una coincidencia nueva tras el aviso vuelve a avisar. Revisar si D1–D5 o el aviso de
  la UI suponen orden ascendente.

## 3. Prueba del aviso `?nueva=1`

El aviso ya usa `currentConsent` y `e2e/privacy-consent.spec.ts` cubre "revocado" y "consintió". Faltan (qa):
- e2e (demo, escritorio y 390 px): paciente **sin eventos** → "Ficha creada." con "Sin consentimiento…";
  paciente con consentimiento de **confianza baja** (heredado o en línea sin verificar) → sin esa frase; sin
  `?nueva=1` → no hay `status` "Ficha creada.". Pacientes elegidos por `consentState`, no a mano.
- unit (`tests/domain`): `currentConsent` nulo para `none` y para revocado con reservas posteriores sin
  efecto; no nulo para `granted` con cualquier confianza (si falta alguno).
- db: `create_patient` no escribe en `privacy_consents` (ficha real nace en `none`), si no existe ya.
- Afirmar el texto en un solo lugar: T-035 lo cambiará para el caso revocado.

## 4. Despliegue

Migración **inmediatamente antes** que la app, en el mismo despliegue. Con la app vieja y la base nueva, solo
"Cargar ejemplos" falla, con su mensaje, en el primer lote (`patients` va primero): nada a medias. Con la app
nueva y la base vieja falla igual (no existe la función). El alta manual y la reserva funcionan en ambos
órdenes. Si para entonces hay médicos reales, partir en dos migraciones (primero funciones, después políticas).

## Subtareas y orden

T-034.1 backend-supabase (migración, `sample-data.ts`, ajustar `rls` y `access-log`, pruebas db de
`load_sample_patients` y del tope) → T-034.2 qa (pruebas de la sección 3, mutaciones sobre la migración) →
T-034.3 seguridad (D1: `definer` sin RLS de respaldo) → T-034.4 revisor → T-034.5 arquitecto (docs).

## Riesgos

- `definer` sin RLS de respaldo: un filtro olvidado expone otro consultorio. Se mitiga con pruebas entre
  consultorios en las dos funciones.
- La carga de ejemplos sigue sin ser atómica entre tablas (como hoy); si falla tras los pacientes, el
  reintento choca con "ya tiene pacientes". Aceptado; opción B si molesta.

## Preguntas abiertas

Ninguna para el dueño. Para seguridad: ¿revocar también `insert` a `service_role` en `patients`?
