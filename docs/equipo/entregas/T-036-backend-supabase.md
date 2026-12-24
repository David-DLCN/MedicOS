# T-036.1 · Citas, cobros y facturas con el criterio de `patients` · backend-supabase

**Estado:** hecha, pendiente de qa (T-036.3), seguridad (T-036.4) y revisor. Sin commit.
**Plan:** `T-036-arquitecto.md`, puntos 1 a 5.

## Archivos

- **Nuevo** `supabase/migrations/20261215000000_sample_data_and_record_permissions.sql`.
- `src/features/onboarding/sample-rows.ts`: `buildSampleData({ now, timeZone })` arma el objeto de
  `load_sample_data` con tipos estrictos (`SampleData`), claves de ejemplo (`pat_001`, `apt_00001`…)
  y referencias por clave. Sin ids, `doctor_id` ni `patient_id`. Se quitan `buildSampleRows`,
  `withPatientIds` y `SAMPLE_PATIENT_MAX`; entran `SAMPLE_LIMITS`, `withinSampleLimits` y
  `SAMPLE_TYPE_NAMES`.
- `src/features/onboarding/sample-data.ts`: una sola RPC. `sample_not_empty` muestra "Tu consultorio
  ya tiene datos…"; cualquier otro error, un mensaje genérico. La app no reenvía mensajes de la base.
- Pruebas: `tests/db/sample-data.db.test.ts` (nuevo, reemplaza a `sample-patients.db.test.ts`, que
  se borra), `tests/db/upgrade-20261215.db.test.ts` (nuevo), `column-permissions`, `rls`,
  `cross-references`, `access-log`, `access-origin`, `role-timeouts`,
  `tests/deploy/migrations-origin.test.ts` y `tests/lib/sample-rows.test.ts`.
- La fuente demo y la de Supabase no cambian: `DataSource` no tiene funciones de carga y la app no
  inserta ni edita citas, cobros ni facturas fuera de esta carga.

## Qué hace la migración

1. Las políticas "for all" de `appointments`, `transactions` e `invoices` pasan a `select`, `update`
   y `delete` con el mismo filtro por médico. Además, `revoke insert` a `public`, `anon` y
   `authenticated`. `service_role` queda como en T-034.
2. `update` por columna: en citas, `consultation_type_id`, `starts_at`, `ends_at`, `status`,
   `modality`, `reminder_sent_at`, `reminder_confirmed_at` y `cancelled_at`; en cobros, `amount`,
   `status`, `method` y `settled_at`; en facturas, ninguna.
3. `load_sample_data(p_data jsonb)` devuelve `(patients, appointments, transactions, invoices)`.
   Es `security definer`, con `search_path = ''`, y corre en una sola transacción. Valida todo el
   juego antes de escribir: reglas de las fichas copiadas de `load_sample_patients`, claves
   resueltas, enums, ventanas de fechas, montos, topes por arreglo y marcas del juego ficticio
   (celular `0000`, correo vacío o de `example.com`, RFC receptor `DEMO`/`DEM`, folio externo
   `DOC-NNNNNNN` o nulo). Las facturas solo se aceptan sobre cobros pagados, con a lo más una por
   cobro y un cobro por cita. Toma el mismo candado por médico que `create_patient` y responde
   `sample_not_empty` si el médico ya tiene fichas, citas, cobros o facturas. Los ids los crea la
   base. El paciente de un cobro se toma de su cita ya guardada y el de una factura, de su cobro.
   Un bloque `exception` interno relanza `invalid_sample`. La función fija el origen con
   `set_config('medicos.access_origin', 'app', true)` y lo restaura antes de la única salida.
   `execute` solo para `authenticated`.
4. `drop function public.load_sample_patients(jsonb)`.
5. `current_doctor_id()`: mismo cuerpo y firma con `search_path = ''`; se reafirman sus permisos.

## Decisiones (con razón)

- **Claves = ids del juego demo** (`pat_001`…). Son estables, legibles y menores de 64 caracteres.
  Ya no hace falta inventar UUID en la app.
- **El paciente sale de la base**, no de la entrada. Con eso no puede haber un cobro de un paciente
  distinto al de su cita, y la app no manda ningún id.
- **Tipos de consulta por nombre**: si un médico repite un nombre, se elige el activo y luego el de
  menor id, para que la elección sea determinista. Un nombre que no existe da `invalid_sample`. La
  app conserva su aviso previo de "Faltan los tipos de consulta iniciales".
- **Topes**: fichas de 1 a 200; citas hasta 2500, cobros hasta 2000 y facturas hasta 800. El juego
  actual trae 150, 1616, 1331 y 455. Están reflejados en `SAMPLE_LIMITS`. Los tres últimos arreglos
  pueden venir vacíos.
- **Ventanas**: las citas pueden empezar desde hace 1 año hasta dentro de 90 días y durar de 0 a
  12 h (sin incluir 0). Recordatorios, cobros y facturas van de hace 1 año a ahora (+5 min de
  margen de reloj). La confirmación no puede ser anterior al recordatorio. Los montos van de 0 a
  1 000 000 céntimos y la retención, de 0 al subtotal.
- **Todo lo que ya pasó se recorta a "ahora" en la app** (`past()` en `sample-rows.ts`). El juego
  está escrito en UTC y la zona del consultorio adelanta el reloj hasta 8 h, igual que ya pasaba
  con la fecha de alta de las fichas en T-034.
- **Comprobación final de conteos** dentro del bloque: si alguna fila validada no llegara a
  escribirse (referencia perdida), todo se revierte con `invalid_sample`.
- **`cross-references.db.test.ts`** prueba ahora las llaves foráneas como dueño, porque la app ya no
  inserta ni edita esas referencias. Son la última defensa si una función `definer` fallara. Se
  agrega el caso de la columna de referencia que sí es editable (`consultation_type_id`).
- **`access-log.db.test.ts`**: el alta de citas con origen `app` se prueba en
  `sample-data.db.test.ts`. La edición de facturas se prueba como dueño (origen `system`) porque la
  app ya no puede editarlas.

## Despliegue (lo aplica el dueño, a mano)

1. Commit aprobado; `npm run test:db` y `npm run test:e2e:live` en verde en CI.
2. Aplicar en DraftProject **solo** `20261215000000_sample_data_and_record_permissions.sql` (las
   13 anteriores ya están), **justo antes** de desplegar la app, en el mismo despliegue. Pegarla
   envuelta en `begin;` … `commit;` (o confirmar que la herramienta corre el archivo en una sola
   transacción) para que no quede a medias (B1 de seguridad).
3. Desplegar la app en Vercel.

Entre los pasos 2 y 3 (app vieja con base nueva), "Cargar ejemplos" falla en su primera llamada
(`load_sample_patients` ya no existe) y no escribe nada. En el orden inverso, la RPC nueva falla sin
escribir nada. El alta manual, la reserva, la cancelación, la autofactura y la lectura del panel
funcionan en los dos órdenes.

## ¿Es segura sobre datos existentes? Sí

La migración solo cambia políticas, privilegios y funciones. No agrega columnas, `NOT NULL`,
`check` ni `unique`, y no toca filas. Lo comprobé con `tests/db/upgrade-20261215.db.test.ts`, que
corre en `npm run test:db`. Esa prueba crea una base aparte en el Postgres temporal y aplica las
migraciones hasta `20261214`. Luego carga `seed.sql`: dos médicos con 4 citas (2 con
`booking_token`), 4 cobros con `invoice_token` y 2 facturas. Después aplica `20261215` y comprueba:

- que se aplica sin error;
- que el `md5` de todas las filas de las tres tablas es idéntico antes y después;
- que cada médico sigue leyendo solo lo suyo;
- que `book_appointment` y `cancel_booking` funcionan;
- que `self_invoice_context` responde con un token existente;
- que el insert directo ya se rechaza.

## Pruebas (todas en verde)

| Comando | Resultado |
|---|---|
| `npx tsc --noEmit` | sin errores |
| `npm run lint` | sin avisos |
| `npm test` | 30 archivos, **743** pruebas |
| `npm run test:db` | 15 archivos, **1006** pruebas (antes 817 en T-034 y 999 sin la de actualización) |
| `npm run build` | correcto |

- **Tiempo de la carga completa como `authenticated`** (`role-timeouts`, con el `statement_timeout`
  de 8 s del rol): la prueba entera dura **~0,6 s**. Eso incluye las 3552 filas, sus 3552 líneas de
  bitácora y un `create_patient`. La prueba exige menos de 4 s, y el juego no hubo que reducirlo.
- **R1/R2 de T-037:** `load_sample_data` entra en la lista de `migrations-origin` y en las matrices
  C1, C2 y C3 de `access-origin`. Su bitácora esperada es la ficha, la cita, el cobro y la factura,
  todas con origen `app`. Mutación rápida comprobada: sin la restauración final, R2 falla.
  Las 12 mutaciones formales quedan para qa (T-036.3).
- **No corrí** `npm run test:e2e:live`: es parte de T-036.3.

## Riesgos y pendientes

- **Tamaño de la petición**: el juego completo ocupa unos **0,97 MB** de JSON en una sola RPC. La
  carga anterior lo mandaba en lotes de 500 filas. PostgREST no impone un tope, pero conviene que qa
  lo pruebe contra la pila local. Si el proxy de Supabase lo rechazara, la salida es reducir el
  juego (menos historia), no partir la llamada, porque partirla rompería la atomicidad.
- Sigue abierta la pregunta de T-034 para el dueño: si una cuenta con ejemplos debe borrarlos
  antes de registrar datos reales.

## Revisión pedida a seguridad (T-036.4)

Hay una función `definer` nueva expuesta a `authenticated`, cambian permisos de columnas con tokens
de enlaces públicos (`booking_token`, `invoice_token`) y cambia el `search_path` de
`current_doctor_id`.

## Cambios tras seguridad (`T-036-seguridad.md`)

- **M1 (medio), en la misma migración**, que todavía no está aplicada en producción. Se quitan
  `truncate`, `references` y `trigger` en `patients`, `appointments`, `transactions` e `invoices`
  a `public`, `anon` y `authenticated`. Además, se quitan `select` y `delete` en las cuatro a
  `public` y `anon`.
  - **Antes de quitarlos confirmé que ningún camino de visitante los usa.** Toda función que `anon`
    puede ejecutar y que toca esas tablas es `security definer`: reserva, enlace de cita,
    cancelación y autofactura. Una prueba nueva lo fija en el catálogo. La app solo lee esas tablas
    desde el panel, con sesión.
  - **Prueba nueva** en `column-permissions.db.test.ts` con los privilegios de tabla esperados por
    rol:
    - `anon`: ninguno;
    - `authenticated`: solo `select` y `delete`, más el `update` por columna que ya existía;
    - `PUBLIC`: nada directo.
  - En `rls.db.test.ts`, `anon` ahora recibe "permission denied" al leer, editar o borrar esas
    cuatro tablas, en lugar de 0 filas.
  - La prueba de actualización sobre datos previos sigue en verde. Ningún cambio toca filas.
- **B1 (bajo):** agregué la transacción al paso 2 de "Despliegue".
- **B2 (bajo):** `e2e/live/sample-data.spec.ts` comprueba que el host de `MEDICOS_LIVE_API.url` sea
  `127.0.0.1`, `localhost` o `[::1]` antes de enviar nada. Si no lo es, se detiene con un error.

### Verificación tras los cambios

| Comando | Resultado |
|---|---|
| `npx tsc --noEmit` | sin errores |
| `npm run lint` | sin avisos |
| `npm test` | 31 archivos, **746** pruebas |
| `npm run test:db` | 15 archivos, **1011** pruebas |
| `npm run test:e2e:live` | **11** pasan. La carga de ejemplos manda 968 618 bytes en una sola petición: HTTP 200 en 337 ms |
| `node tests/mutations/t036.mjs` | **27/27** mutaciones detectadas |

El riesgo del tamaño de la petición queda cubierto en la pila local por la prueba en vivo de qa.
Contra el proxy de Supabase real no se puede probar sin conectarse a producción.
