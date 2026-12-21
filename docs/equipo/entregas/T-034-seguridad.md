# T-034.3 · Altas de pacientes solo por funciones · seguridad

**Estado:** hecha. **Veredicto final: aprobada** (tras la re-revisión; ver "Re-revisión" al final). La
primera pasada fue "aprobada con cambios": un alto y dos medios, ya aplicados por backend-supabase.
**Archivos cambiados:** esta nota y `docs/equipo/TABLERO.md` (T-034.3). No toqué código. Sin commit.

> Este documento no es asesoría legal. Lo que depende de interpretar la LFPDPPP o la NOM-004 queda como
> pregunta para el dueño del producto y su abogado.

**Qué revisé:** `T-034-arquitecto.md`, `T-034-backend-supabase.md`, `T-034-qa.md`; la migración
`20261213000000_patient_insert_via_functions.sql` frente a `20261211000000_manual_patient_creation.sql`,
`access_log` y `privacy_consents`; `sample-data.ts`, `sample-rows.ts`, `source.ts`, `patient-input.ts` y las
pruebas db nuevas o ajustadas.
**Cómo lo verifiqué:** lectura de SQL y código; `npm run test:db` 796 en verde; pruebas de comprobación
locales (no agregadas al repositorio) para los puntos 1 y 2 de abajo.

## Lo que cumple

- **Consultorio de la sesión:** en las dos funciones `definer` toda lectura y escritura filtra por
  `current_doctor_id()` (zona del consultorio, duplicados, consultorio vacío, `insert`). `doctor_id` nunca se
  lee de la entrada. Los ids confirmados solo se comparan con fichas propias.
- **`search_path = ''`** y nombres calificados en las dos; `medicos.access_origin = 'app'`.
- **`execute`:** `revoke all` a `public`, `anon` y `service_role`; solo `authenticated`. Probado.
- **`patients` sin `insert`:** tres políticas con el mismo filtro y sin el privilegio para `anon` y
  `authenticated`. Probado en el propio consultorio y en otro.
- **Errores:** códigos fijos; `invalid_sample` no dice qué fila ni por qué; `sample_not_empty` solo habla del
  propio consultorio. La app no reenvía mensajes de la base.
- **Bitácora (ADR 002):** el trigger existente escribe `create` por ficha, origen `app`, actor el médico,
  también dentro de `definer`. Ninguna función escribe consentimientos (ADR 005 y 006).
- **Candado y consultorio vacío** dentro del mismo candado por médico: sin carrera con la reserva ni con el
  alta manual.
- **Tope de 20 (opción C):** aviso y regla sobre el mismo conjunto acotado, solo del propio consultorio; no
  devuelve nada de otro consultorio ni sirve para crear sin confirmar lo mostrado. Una coincidencia nueva tras
  el aviso vuelve a avisar.

## Cambios pedidos

### 1. Alto · Un id de ficha no debe poder reutilizarse

La bitácora y los consentimientos guardan el id de la ficha y sobreviven a su borrado (por diseño). Hoy un id
ya usado puede volver a asignarse a otra ficha del mismo consultorio, y esa ficha hereda la historia ajena
(eventos de consentimiento y líneas de bitácora). Pasa por dos caminos:

- **a. `update` de columnas que no se editan.** `authenticated` puede cambiar cualquier columna de su ficha,
  incluidas `id`, `doctor_id` (la política lo acota) y `created_at`. Arreglo, en esta migración y con el mismo
  patrón que `doctors` y `clinics` (T-021): `revoke update on public.patients from anon, authenticated` y
  `grant update (first_name, last_name, date_of_birth, email, phone) to authenticated`. La app no actualiza
  fichas hoy, así que no rompe nada. Prueba en `column-permissions.db.test.ts`: las protegidas rechazan, las
  editables pasan.
- **b. Ids elegidos en la carga de ejemplos.** Arreglo recomendado: que la base genere los ids
  (`gen_random_uuid()`) y la función devuelva la correspondencia entre la clave de cada fila de entrada y el id
  nuevo; `sample-data.ts` reescribe `patient_id` en citas, cobros y facturas con esa correspondencia. Esto
  también quita la señal genérica de "id ya existe" que reportó backend (deja de ser un riesgo aceptado).
  Alternativa mínima aceptable: rechazar con `invalid_sample` cualquier id que ya aparezca en la bitácora o en
  los consentimientos del propio consultorio.

Pruebas: un id con historia en bitácora o consentimientos no puede volver a una ficha por ninguno de los dos
caminos.

### 2. Medio · La carga de ejemplos solo debe aceptar datos ficticios

Hoy acepta cualquier ficha válida en un consultorio vacío, sin aviso de duplicados y con fecha de alta
retroactiva de hasta 10 años, y se puede repetir vaciando el consultorio: funciona como importación masiva.
Arreglo: exigir las marcas del juego demo en cada fila (celular con la central ficticia `0000`, como en
`mock/seed.ts`, y correo vacío o del dominio reservado de ejemplo); si no, `invalid_sample`. Prueba con una
fila de celular o correo reales en forma.

### 3. Medio · Celular de la carga de ejemplos sin largo acotado

Se valida sin espacios pero se guarda tal cual, así que admite cualquier cantidad de espacios. Arreglo: validar
la forma con espacios opcionales entre dígitos (o un largo máximo de 20) o guardar el celular sin espacios.
Si el punto 2 valida el celular con un patrón completo, este queda cubierto.

## Decisión técnica reversible: `insert` en `patients` para `service_role`

**No se revoca.** Razones: la app no usa esa llave (la ruta de salud la marca como prohibida); quien la tenga
conserva `select`, `update` y `delete` sobre todo y puede saltarse la RLS, así que quitar solo `insert` no
contiene nada y da una falsa sensación de cierre; y cerraría el único camino de soporte o importación
administrada que no corre como dueño. Se revisa si aparece una herramienta de administración o en T-030.

## Fuera de alcance (tarea nueva sugerida, P2)

Citas, cobros y facturas siguen con `insert` y `update` de todas las columnas por RLS, ids elegidos incluidos;
los consentimientos referencian el id de la cita. Aplicar el mismo criterio del punto 1 (columnas editables y
ids de la base) antes de recibir datos reales.

## Bajos (sin bloqueo)

- `current_doctor_id()` usa `search_path = public`; pasarlo a `''` en T-030.
- El aviso de la UI dice "Ya hay 20 fichas" con más de 20 coincidencias (frontend, texto).

## Preguntas para el dueño del producto

- ¿Una cuenta que cargó ejemplos debe borrarlos antes de registrar pacientes reales? Hoy conviven, sin marca
  que los distinga más allá del celular y el correo ficticios.

## Re-revisión de los ajustes (veredicto final: aprobada)

Revisé la sección "Ajustes tras seguridad" de `T-034-backend-supabase.md`, la migración, `sample-data.ts`,
`sample-rows.ts` (`withPatientIds`) y las pruebas nuevas. `npm run test:db` 817 en verde; repetí localmente
las dos comprobaciones de la primera pasada y ahora fallan como deben.

- **Alto 1a, cerrado.** `update` por columna en `patients` (solo nombre, apellidos, nacimiento, correo y
  celular); `id`, `doctor_id` y `created_at` rechazan. Pruebas en `column-permissions.db.test.ts`.
- **Alto 1b, cerrado.** `load_sample_patients` ya no acepta ids: la base los genera y devuelve la
  correspondencia por clave (texto de 1 a 64, única en el lote). La app solo enlaza citas, cobros y facturas
  con esa correspondencia y no inserta una tabla si falta alguna clave. Desaparece también la señal de
  "id ya existe".
- **Medio 2, cerrado.** Solo celular de la central ficticia y correo vacío o del dominio reservado de
  ejemplo; cualquier otra fila da `invalid_sample`.
- **Medio 3, cerrado.** El patrón completo del celular fija forma y largo.

**Nada nuevo.** La clave de la fila solo vuelve al mismo llamador; el filtro por médico, `search_path`, los
permisos de `execute`, los errores genéricos y la bitácora siguen igual que en la primera pasada. Siguen
pendientes, fuera de alcance: el mismo criterio para citas, cobros y facturas (tarea P2) y los bajos.
