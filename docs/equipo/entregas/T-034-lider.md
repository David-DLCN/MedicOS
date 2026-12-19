# T-034 · Toda alta de pacientes por función · líder técnico

**Estado:** hecha
**Archivos cambiados (líder):** comentario de `e2e/privacy-consent.spec.ts` (bajo 3 del revisor),
`docs/equipo/TABLERO.md` (T-034 hecha, T-036 nueva) y esta nota.

**Qué hice:** coordiné el plan (arquitecto), la implementación (backend-supabase), las pruebas (qa), la
revisión de seguridad (aprobada con cambios: un alto y dos medios, aplicados y cerrados en una re-revisión),
la revisión final (aprobada con cuatro bajos) y las docs (arquitecto, T-034.5).

**Qué cambia:**
- `patients` ya no acepta `insert` directo de `authenticated` ni `anon`. Las altas pasan solo por
  `book_appointment` (reserva), `create_patient` (alta manual, ahora `security definer` con filtro explícito
  por el médico de la sesión) y `load_sample_patients` (datos de ejemplo).
- `update` de `patients` solo en nombre, apellidos, fecha de nacimiento, correo y celular.
- "Cargar ejemplos" manda las fichas a `load_sample_patients`: la base genera los ids, solo acepta el juego
  ficticio y solo con el consultorio vacío. Citas, cobros y facturas siguen por insert con RLS.
- Tope de duplicados: el aviso y la regla usan las mismas 20 coincidencias más recientes (base y fuente demo).
- Pruebas: aviso `?nueva=1` en los estados de la fase A de T-031 (e2e escritorio y 390 px, unitarias de
  `currentConsent`), `sample-patients.db.test.ts`, permisos por columna y casos del tope.

**Cómo lo verifiqué (revisor):** `npx tsc --noEmit`, `npm run lint`, `npm test` (717), `npm run test:db` (817),
`npm run build` y `playwright` de `patients` y `privacy-consent` (26, escritorio y 390 px), todo en verde.

**Decisiones (reversibles):**
- Tope de 20: el conjunto acotado y ordenado del más reciente al más antiguo es el mismo para el aviso y la
  regla. Así siempre hay salida, y una coincidencia nueva entre el aviso y la confirmación vuelve a avisar.
- `create_patient` pasa a `definer`: sin política de insert, un `invoker` ya no podría insertar.
- La carga de ejemplos solo mueve pacientes a una función. Es el cambio más chico que cierra el hallazgo.
- Ids generados por la base y update por columna: lo pidió seguridad para que una ficha no herede historia ajena.
- `service_role` conserva `insert`: lo decidió seguridad. La app no usa esa llave y quitarle solo el insert
  no contiene nada. Se revisa si aparece una herramienta de administración.
- `buildSampleRows` limita la fecha de alta a "ahora", porque con la zona del consultorio quedaban fechas futuras.

**Migración:** `20261213000000_patient_insert_via_functions.sql`, después de
`20261212000000_privacy_consent_trust.sql`. Va **en el mismo despliegue que la app, justo antes**. En el
orden contrario, mientras dura la diferencia, solo falla "Cargar ejemplos" (muestra su mensaje y no deja datos
a medias). El alta manual y la reserva funcionan en los dos órdenes.

**Pendiente (T-036, P2, antes de datos reales):**
- mismo criterio (columnas editables, ids de la base) en citas, cobros y facturas;
- carga de ejemplos atómica entre tablas;
- `current_doctor_id()` con `search_path` vacío;
- texto "Ya hay 20 fichas" cuando hay más de 20 coincidencias;
- mutaciones formales sobre la migración.

**Preguntas para el dueño del producto:**
1. ¿Una cuenta que cargó ejemplos debe borrarlos antes de registrar pacientes reales? Hoy no se exige.
2. Siguen abiertas las de T-032 (celular obligatorio, menores, aviso de privacidad y conservación); no se
   decidieron aquí.
