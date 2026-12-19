# T-034.1 · Altas de pacientes solo por funciones · backend-supabase

**Estado:** hecha (en revisión). Sigue el plan `entregas/T-034-arquitecto.md` (secciones 1, 2 y 4).
Sin commit. **Pide revisión de `seguridad` (T-034.3):** dos funciones `security definer` sobre datos de
pacientes sin RLS de respaldo.

**Archivos cambiados:**
- `supabase/migrations/20261213000000_patient_insert_via_functions.sql` (nuevo)
- `src/features/onboarding/sample-data.ts` (pacientes por `rpc("load_sample_patients")`)
- `src/features/onboarding/sample-rows.ts` (`SAMPLE_PATIENT_MAX`; alta de las fichas nunca posterior a `now`)
- `src/lib/domain/patient-input.ts` (`probableDuplicates`: las 20 más recientes, espejo de la base)
- `src/lib/data/supabase/source.ts` (solo un comentario: ya no es la RLS la que vuelve inertes los ids ajenos)
- `vitest.db.config.mts` (alias `@` para usar `buildSampleRows` real en las pruebas db)
- Pruebas: `tests/db/sample-patients.db.test.ts` (nuevo, 35), `tests/lib/sample-rows.test.ts` (nuevo, 13),
  `tests/db/rls.db.test.ts`, `tests/db/access-log.db.test.ts`, `tests/db/manual-patient.db.test.ts`,
  `tests/domain/patient-input.test.ts`
- `docs/equipo/TABLERO.md` (T-034.1 en revisión)

## Qué hice

- **`patients`:** la política `for all` pasa a tres (`select`, `update`, `delete`, `to authenticated`, mismo
  filtro). Sin política de `insert` y `revoke insert ... from public, anon, authenticated`.
  `service_role` queda como estaba (pregunta abierta del plan para seguridad).
- **`create_patient`:** `create or replace` con la misma firma, validaciones, tope de confirmaciones y
  candado; pasa a `security definer`. Todas sus lecturas ya filtraban por `v_doctor`
  (`current_doctor_id()`): zona del consultorio (`d.id = v_doctor`), duplicados (`p.doctor_id = v_doctor`) y
  el `insert` (`doctor_id = v_doctor`). `revoke`/`grant` repetidos.
- **Tope de 20 (opción C):** aviso y regla sobre el mismo conjunto en un CTE: las 20 coincidencias más
  recientes (`order by created_at desc, id desc limit 20`). Se crea si todas las mostradas están
  confirmadas; una sola consulta (`return query ... where exists (...)` y `if found`).
- **`load_sample_patients(p_rows jsonb) returns table (sample_key, patient_id)`** (versión final, ver "Ajustes tras seguridad"): `definer`, `volatile`, `search_path = ''`,
  origen `app`. Orden: médico de la sesión (`not_allowed`), zona del consultorio, forma y tamaño (arreglo de
  1 a 200, `invalid_sample`), candado por médico, consultorio vacío (`sample_not_empty`). Luego, dentro de
  un bloque con `exception when others`, valida todas las filas (`id` y `created_at` no nulos, `created_at`
  entre hace 10 años y `now() + 5 min`, `person_input_error` con nombres normalizados, correo en minúsculas
  y celular sin espacios) e inserta con `doctor_id = v_doctor`. Cualquier fallo (tipos, ids repetidos o ya
  usados en otro consultorio, filas inválidas) sale como `invalid_sample` y no escribe nada.
- **App:** `sample-data.ts` envía solo las 7 claves de la ficha (sin `doctor_id`) por RPC; citas, cobros y
  facturas siguen por `insert` en lotes. Mensajes iguales; `sample_not_empty` usa el mismo texto que la
  comprobación previa de la action, que se queda.

## Decisiones (con razón)

1. **Recorte de `created_at` en `buildSampleRows`** (no estaba en el plan). El juego demo está en UTC y la
   zona del consultorio adelanta el reloj de 5 a 8 horas: sin recorte, algunas fichas quedan con alta en el
   futuro y `load_sample_patients` rechazaría la carga completa. `tests/lib/sample-rows.test.ts` falla sin
   el recorte (12 de 13) y pasa con él. Las fichas solo pueden retroceder, nunca quedar después de sus citas.
2. **Margen de 5 minutos** sobre `now()` en la base, por diferencia de reloj entre el servidor de la app y
   la base. Una ficha de ejemplo con alta unos minutos en el futuro no tiene efecto.
3. **Sin tabla temporal:** la validación y el `insert` leen el jsonb dos veces con `jsonb_to_recordset` (200
   filas como máximo). Evita objetos en `pg_temp` dentro de una función `definer`.
4. **Nombres y correo normalizados al guardar** (como `create_patient`); el celular se guarda como llega
   (la demo usa `+52 81 0000 0001`), validado sin espacios, así que solo puede traer dígitos, `+` y espacios.
5. **`probableDuplicates` (demo) ordena igual que la base** (desc), para que el aviso de la demo y el real
   muestren el mismo conjunto. Toca `src/lib/domain` (área de dominio): es un cambio de orden y su prueba.
6. **`person_name_normalize` y `person_input_error`** conservan `execute` para `authenticated`: ya no lo
   necesitan (las llaman funciones `definer`), pero quitarlo no aporta (son puras) y podría romper a otro
   llamador. Se puede cerrar en T-030.

## Caminos de alta revisados

| Camino | Queda | Prueba |
|---|---|---|
| `book_appointment` (reserva, anon) | igual (`definer`) | `public-booking`, `booking-guards` en verde |
| `create_patient` (alta manual) | `definer`, mismo comportamiento salvo el orden | `manual-patient` (P9 y P14 ajustadas, 5 nuevas del tope) |
| Carga de ejemplos | `load_sample_patients` + inserts | `sample-patients` (juego real de 150 + citas, cobros y facturas) |
| Demo (`mock/source.ts`) | sin cambios (solo el orden de `probableDuplicates`) | `e2e/patients.spec.ts` 8/8 |
| Inserts como dueño en pruebas (`seed.sql`, `sembrar`, `access-log` l. 483, `link-rate-limit`, `booking-guards`) | igual | en verde |
| `rls.db.test.ts` (patients) | rechazo `permission denied` también en el propio consultorio; "a nombre de otro" sigue | en verde |
| `access-log.db.test.ts` l. 157 | alta con `create_patient`; verifica `create`, origen `app`, actor | en verde |

`grep "insert into public.patients" tests/`: solo quedan inserts como dueño y los que deben fallar.

## Pruebas nuevas (db)

- `load_sample_patients`: juego real en consultorio vacío (150 fichas, 150 líneas `create`/`app`/actor A,
  sin consentimientos, luego citas/cobros/facturas por RLS); `doctor_id` ajeno en el jsonb se ignora;
  normalización; 200 filas sí; consultorio con pacientes y segundo uso (`sample_not_empty`); 18 casos
  inválidos más `null` (`invalid_sample`, sin fichas ni bitácora); id de una ficha de B (error genérico, B
  intacta); B no ve lo que cargó A; sin consultorio (`not_allowed`); anon y `service_role` rechazados;
  catálogo y permisos.
- Insert directo: políticas de `patients` = `DELETE`, `SELECT`, `UPDATE`; sin privilegio `insert` para
  anon/authenticated; el médico no inserta ni en su consultorio ni en otro; sigue leyendo, editando y
  borrando lo suyo y no lo ajeno.
- Tope: las 20 devueltas son las más recientes; con 21 y 25 coincidencias (más la de la semilla) confirmar
  las 20 mostradas crea; confirmar 20 que no son las mostradas avisa; una coincidencia nueva tras el aviso
  vuelve a avisar y aparece primero.
- Mutaciones manuales: orden ascendente en el CTE → 3 fallan; sin `p.doctor_id = v_doctor` en duplicados →
  3 fallan (P10, P11).

## Verificación

`npx tsc --noEmit` ok · `npm run lint` ok · `npm test` 709 ok · `npm run test:db` 795 ok (12 archivos) ·
`npm run build` ok · `npx playwright test e2e/patients.spec.ts` 8 ok (escritorio y 390 px).

## Migración y despliegue (para el dueño del producto)

Una sola migración nueva, después de `20261212000000_privacy_consent_trust.sql`:

1. `20261213000000_patient_insert_via_functions.sql`, **inmediatamente antes** de desplegar la app, en el
   mismo despliegue.

Con la base nueva y la app anterior solo falla "Cargar ejemplos" (con su mensaje, en el primer paso, sin
dejar nada a medias); con la app nueva y la base anterior falla igual (no existe la función). El alta
manual y la reserva funcionan en ambos órdenes.

## Pendientes y riesgos

- `insert` a `service_role` en `patients`: no se revoca (decisión de seguridad, `T-034-seguridad.md`).
- ~~Señal de "id ya existe" en la carga de ejemplos~~: desaparece, los ids los genera la base (ver abajo).
- La carga de ejemplos sigue sin ser atómica entre tablas (como hoy): si falla tras las fichas, el reintento
  da "ya tiene pacientes".
- El aviso de la UI dice "Ya hay 20 fichas" cuando hay más de 20 coincidencias (texto previo; frontend si
  se quiere "20 o más").
- qa (T-034.2): pruebas del aviso `?nueva=1` y mutaciones formales sobre la migración.

## Ajustes tras seguridad (`T-034-seguridad.md`)

En la misma migración (aún no aplicada) y en el código:

1. **Alto a · Update por columna en `patients`.** `revoke update ... from public, anon, authenticated` y
   `grant update (first_name, last_name, date_of_birth, email, phone) ... to authenticated` (patrón T-021).
   Ni la app ni las funciones dependen de otras columnas: la app no actualiza fichas, y `book_appointment` y
   `create_patient` son `definer`. Pruebas en `column-permissions.db.test.ts`: las 5 editables pasan;
   `id`, `doctor_id` y `created_at` rechazan; no se puede pasar el id de una ficha borrada a otra; anon sin
   update; catálogo exacto de columnas. `rls.db.test.ts`: anon y "pasar al otro consultorio" ahora fallan por
   permiso en `patients`.
2. **Alto b · Ids de la base en la carga de ejemplos.** `load_sample_patients` ya no lee `id`: cada fila trae
   `key` (texto de 1 a 64, única en el lote), la base genera el id y la función devuelve
   `table (sample_key text, patient_id uuid)`. `sample-data.ts` envía `key` = id inventado de
   `buildSampleRows` y reescribe `patient_id` en citas, cobros y facturas con `withPatientIds` (nuevo, puro,
   en `sample-rows.ts`); si falta una clave, no inserta esa tabla. Pruebas: el juego real se enlaza completo;
   un id con historia en la bitácora (ficha borrada) no se reutiliza ni como clave ni como `id` extra; una
   clave igual a un id de B crea una ficha nueva de A y B queda intacta.
3. **Medio 2 · Solo datos del juego demo.** Celular exactamente `+52 NN 0000 NNNN` (central ficticia, como
   `mock/seed.ts` y `generate.ts`) y correo vacío o `...@example.com` (sin subdominios); si no,
   `invalid_sample`. Pruebas con celular real en forma, correo de otro dominio y subdominio.
4. **Medio 3 · Celular acotado.** Cubierto por el patrón completo de arriba (largo fijo, espacios fijos; se
   guarda tal cual). Pruebas: sin espacios, con un espacio de más y con 500 espacios al final → `invalid_sample`.

Mutaciones manuales: sin el `revoke update` → 8 fallan; sin el patrón del celular → 4 fallan; reutilizando
un id de la entrada → 1 falla.

**Verificación tras los ajustes:** `npx tsc --noEmit` ok · `npm run lint` ok · `npm test` 717 ok ·
`npm run test:db` 817 ok · `npm run build` ok · `e2e/patients.spec.ts` 8 ok (no hay e2e de onboarding:
la carga de ejemplos solo existe con Supabase).

**Archivos tocados en los ajustes:** la migración, `sample-data.ts`, `sample-rows.ts` (`withPatientIds` y
comentario), `tests/db/sample-patients.db.test.ts`, `tests/db/column-permissions.db.test.ts`,
`tests/db/rls.db.test.ts`, `tests/lib/sample-rows.test.ts`.

**Fuera de alcance (según seguridad):** el mismo criterio para citas, cobros y facturas (tarea P2 aparte);
`current_doctor_id()` con `search_path` (T-030); texto "Ya hay 20 fichas".
