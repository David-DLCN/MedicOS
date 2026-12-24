# T-036 · Seguimiento de T-034 · líder técnico

**Estado:** hecha.
**Archivos del líder:** `README.md` (fila de la migración nueva), `docs/arquitectura.md` (quién escribe en citas,
cobros y facturas), `docs/equipo/TABLERO.md` y esta nota. Hice yo el cambio de docs que el plan dejaba en T-036.6,
para que `main` no quede con texto que contradiga la base (bajo 1 del revisor).

## Qué cambia

- **Citas, cobros y facturas:** sin `insert` directo; se crean solo por funciones `security definer` (reserva y
  carga de ejemplos), con ids generados por la base. `update` por columna; las facturas no tienen columnas editables.
  `anon` no tiene privilegios en `patients`, `appointments`, `transactions` ni `invoices` (hallazgo medio de seguridad).
- **Carga de ejemplos atómica:** `load_sample_data(jsonb)` crea fichas, citas, cobros y facturas en una transacción.
  Si algo falla no queda nada escrito y el reintento funciona. Se elimina `load_sample_patients`.
- `current_doctor_id()` con `search_path = ''`.
- Con 20 coincidencias (el tope), el aviso de duplicados dice "al menos 20" y que se muestran las más recientes.
- Mutaciones formales: 27 variantes (M1–M12) sobre 20261213 y 20261215, todas detectadas
  (`node tests/mutations/t036.mjs`, fuera de `npm test`).
- Pruebas nuevas: `sample-data.db`, `upgrade-20261215.db` (aplicar sobre datos existentes), privilegios por rol,
  texto del tope y `e2e/live/sample-data.spec.ts` en la pila local.

## Verificación (revisor)

`tsc`, `lint`, `npm test` (746), `npm run test:db` (1011), `npm run build`, `npm run test:e2e:live` (11/11). Todo local,
nada contra producción.

## Migración y despliegue

`supabase/migrations/20261215000000_sample_data_and_record_permissions.sql`, después de `20261214000000`.

- **Segura sobre datos existentes:** solo cambia políticas, privilegios y funciones; no agrega columnas ni
  restricciones y no toca filas. `upgrade-20261215.db.test.ts` lo comprueba en cada CI (mismo md5 antes y después).
- **Orden:** con CI en verde, el dueño aplica **solo** esta migración en DraftProject, **dentro de `begin; … commit;`**,
  e **inmediatamente después** despliega la app. Mientras convivan versiones distintas, en cualquier orden, solo falla
  "Cargar ejemplos" y sin escribir nada; alta manual, reserva y panel siguen funcionando.
- **Después de desplegar:** probar "Cargar ejemplos" una vez en una cuenta vacía. La carga va en una sola llamada de
  ~0,97 MB; pasó en la pila local, pero la puerta de enlace de Supabase en la nube no se probó. Si fallara, se reduce el
  juego de ejemplos (no se parte la llamada).

## Decisiones (reversibles)

- Insert por función y no por columna: la app no inserta directo en esas tablas.
- Facturas sin columnas editables (un CFDI no se modifica); `delete` se mantiene, como en `patients`.
- Se elimina `load_sample_patients` en vez de conservarla: conservarla permitiría justo el estado a medias.
- El texto del tope no cambia la API; usa `MAX_DUPLICATE_CANDIDATES`.
- Se quitan a `anon` todos los privilegios de las tablas clínicas: todos sus caminos son funciones `definer`.

## Preguntas para el dueño

1. ¿Cuándo aplica la migración en producción? Debe ir justo antes de la app nueva, en el mismo despliegue.
2. Legal (con su abogado): plazo de conservación de CFDI y cobros, y si se debe impedir borrar facturas reales.
3. Sigue abierta (T-034): ¿una cuenta con ejemplos debe borrarlos antes de registrar pacientes reales?

## Pendiente

- Probar "Cargar ejemplos" en producción tras desplegar (dueño).
- Facturas de ejemplo: dejarlas fuera del timbrado y la cancelación cuando llegue el PAC.
