# T-009 · Bitácora de acceso a pacientes y expedientes · arquitecto

**Estado:** hecha (plan). T-009 queda `en curso`.
**Archivos cambiados:** `docs/equipo/decisiones/002-bitacora-de-acceso.md`, `docs/equipo/TABLERO.md`,
esta nota.
**Qué hice:** revisé las 5 migraciones, `repository.ts`, `types.ts`, ambas fuentes de datos, las
páginas de detalle (paciente, cita, recibo), las públicas (`/cita/[token]`, `.ics`, `/facturar/[token]`),
las server actions que escriben y el arnés de `test:db`. Escribí el ADR 002 y dividí la tarea en
T-009.1 a T-009.7.
**Cómo lo verifiqué:** lectura de código y búsquedas (`.insert|update|delete|rpc(`, `getPatient(`,
`getBooking(`, `prefetch`). No cambié código.

## Lo que encontré

- **Escrituras hoy:** `book_appointment` y `cancel_booking` (definer, `anon`), carga de ejemplos
  (`onboarding/sample-data.ts`, `insert` en lote) y cascadas. No hay formularios de alta todavía: los
  triggers cubren lo de hoy y lo que venga.
- **`getPatient` se llama dos veces por petición** en la ficha y en el detalle de cita
  (`generateMetadata` + página); `getTransaction`, dos en el recibo. Por eso la lectura se registra
  con una llamada explícita y memoizada, no dentro de los `get*`.
- **`booking_view` y `self_invoice_context` son `stable`**: PostgREST las corre en solo lectura y un
  `insert` dentro fallaría. Deben pasar a `volatile`.
- **Permisos por defecto de Supabase** (los imita el stub): tabla y funciones nuevas nacen con
  permisos para `anon`/`authenticated`. Hay que revocar explícitamente.
- No hay `loading.tsx` en `(doctor)` ni `prefetch` explícito: el prefetch de `<Link>` no debería
  ejecutar la página de detalle (hay que comprobarlo, ver casos de qa). No hay `error.tsx` en
  `(doctor)`: si `recordView` falla, se ve el error genérico de Next.

## Contrato (para todos)

`src/lib/domain/activity.ts` (nuevo, dominio):

```ts
export type ActivityAction = "view" | "create" | "update" | "delete";
export type ActivityEntity = "patient" | "appointment" | "transaction" | "invoice";
export type ActivityOrigin = "app" | "public_booking" | "booking_link" | "invoice_link" | "system";
export type ViewableEntity = Exclude<ActivityEntity, "invoice">;
export type ActivityKind = "all" | "views" | "changes";

export interface ActivityEntry {
  id: string;                 // entero creciente como texto; es el cursor
  occurredAt: string;         // ISO UTC
  action: ActivityAction;
  entity: ActivityEntity;
  entityId: ID;
  patientId: ID | null;
  origin: ActivityOrigin;
  byCurrentUser: boolean;     // actor_user_id === usuario de la sesión
  changedFields: string[];    // nombres de columna (snake_case); [] salvo en "update"
  patientName: string | null; // resuelto al leer; null si el paciente ya no existe
}
export interface ActivityQuery { kind: ActivityKind; patientId?: ID; before?: string; limit: number }
export interface ActivityPage { entries: ActivityEntry[]; nextCursor: string | null }

export const ACCESS_LOG_RETENTION_YEARS = 5;
export const ACTIVITY_PAGE_SIZE = 50;
/** Filtro y paginación puros (los usa la fuente demo; misma semántica que la consulta SQL). */
export function queryActivity(entries: readonly ActivityEntry[], query: ActivityQuery): ActivityPage;
export function compareActivityIds(a: string, b: string): number; // numérico, no lexicográfico
```

Semántica de `queryActivity` (y de la consulta en Supabase): orden `id` descendente; `kind: "views"`
→ `action = "view"`, `"changes"` → las otras tres; `patientId` → igualdad; `before` → `id < before`;
devuelve `limit` líneas y `nextCursor` = id de la última si hay más, si no `null`.

`src/lib/data/types.ts` (`DataSource`) y `repository.ts`:

```ts
listActivity(query: ActivityQuery): Promise<ActivityPage>;
recordView(entity: ViewableEntity, id: ID): Promise<void>;
// repository.ts
export const listActivity = (query: ActivityQuery) => source.listActivity(query);
export const recordView = cache((entity: ViewableEntity, id: ID) => source.recordView(entity, id));
```

SQL (nombres y errores): tabla `public.access_log`; funciones `public.record_view(text, uuid)`,
`public.access_log_write()` (trigger), `public.access_log_retention()`, `public.purge_access_log(integer)`;
valor de sesión `medicos.access_origin`; errores `access_log_append_only`, `access_log_retention`.

## Flujo de datos

- **Cambio:** server action / función pública → `insert|update|delete` en `patients|appointments|
  transactions|invoices` → trigger `access_log_write` (misma transacción) → `access_log`.
- **Lectura en la app:** página de detalle → `getX(id)` → si existe, `await recordView(entidad, id)` →
  `supabaseSource.recordView` → `rpc("record_view")` → comprueba consultorio → `access_log`.
- **Lectura por enlace:** página pública → `getBooking` / `getSelfInvoiceView` → `booking_view` /
  `self_invoice_context` (ahora `volatile`) → lee y registra en la misma transacción.
- **Pantalla:** `/settings/activity?tipo=&paciente=&antes=` → `parseActivityParams` → `listActivity`
  → `supabaseSource`: `select` en `access_log` (RLS) + nombres desde `patients` (RLS) + usuario de la
  sesión para `byCurrentUser` → lista agrupada por día en la zona del consultorio.

## Subtareas, orden y paralelo

```
T-009.1 (backend, migración) ──┐
T-009.2 (dominio, tipos) ──────┼─> T-009.3 (backend, datos) ──> T-009.4 (frontend) ──┐
                               └─────────────> T-009.5 (qa) ─────────────────────────┴─> T-009.6 (seguridad) → revisor → 1 commit → T-009.7 (arquitecto, docs)
```

- T-009.1 y T-009.2 en paralelo (archivos disjuntos).
- T-009.3 después de las dos. T-009.4 puede empezar con T-009.2 (tipos) y cerrar con T-009.3.
- T-009.5: las pruebas de base de datos pueden empezar en cuanto esté T-009.1; las de dominio, con
  T-009.2. Las pruebas corren **en serie** (`fileParallelism: false`).
- **Un solo commit** para T-009.1 a T-009.6 (la migración cambia funciones públicas que usa la app).
- No tocar `next.config.ts` ni `src/middleware.ts` (T-007 en curso).

### T-009.1 · backend-supabase · migración

Archivo: `supabase/migrations/20261207000000_access_log.sql` (nuevo; si T-023 llega antes, fecha
posterior a la suya).

1. Tabla `public.access_log` con las columnas del ADR 002 (sección 1), `check` de `action`, `entity`,
   `origin`, y `check (action = 'update' or changed_fields is null)`.
2. Índices: `(doctor_id, id desc)`, `(doctor_id, patient_id, id desc)`, `(entity_id, occurred_at desc)`,
   `brin (occurred_at)`.
3. RLS activada; política única `for select to authenticated using (doctor_id = public.current_doctor_id())`.
4. `revoke all on public.access_log from public, anon, authenticated`; `grant select ... to authenticated`;
   `revoke truncate ... from service_role`. Revocar también el uso de la secuencia de identidad.
5. `access_log_retention()` (`immutable`, `interval '5 years'`).
6. Triggers de protección en `access_log`: `before update` (siempre `access_log_append_only`),
   `before delete for each row when (old.occurred_at >= now() - public.access_log_retention())`
   (`access_log_retention`), `before truncate for each statement` (`access_log_append_only`).
7. `access_log_write()` (`security definer`, `search_path = ''`) + triggers
   `after insert or update or delete for each row` en `patients`, `appointments`, `transactions`,
   `invoices` (en `update`, `when (old is distinct from new)`). `patient_id` = `id` en `patients`, la
   columna `patient_id` en las demás. `changed_fields` = llaves cuyo valor difiere entre
   `to_jsonb(old)` y `to_jsonb(new)`, ordenadas; vacío → no escribe. Origen: `medicos.access_origin`
   si está fijado; si no, `app` con `auth.uid()` y `system` sin él.
8. `record_view(p_entity text, p_id uuid)` (`security definer`, `volatile`): `p_entity` en
   `patient|appointment|transaction`, si no `invalid_entity`; sin consultorio o fila ajena/inexistente
   → no escribe y termina sin error; ventana de duplicados de **1 minuto** (misma entidad, mismo
   usuario, `origin = 'app'`).
9. Ayudante interno `access_log_public_view(doctor, entity, id, patient, origin)` con ventana de
   **10 minutos**; sin `execute` para nadie de la app.
10. `book_appointment`: agregar al inicio `perform set_config('medicos.access_origin', 'public_booking', true)`.
    Nada más cambia (mismas validaciones y candado). `cancel_booking`: igual con `booking_link`.
    `create or replace` con la misma firma.
11. `booking_view` → `plpgsql volatile` que fija el origen `booking_link`, lee igual que hoy y, si
    encontró la cita, registra `view` de `appointment`. `self_invoice_context` → `plpgsql volatile`
    con `return query`, mismo tipo de retorno (incluida `clinic_time_zone`), registra `view` de
    `transaction` con origen `invoice_link` solo si devolvió fila. `create or replace` en ambas.
12. `purge_access_log(p_limit integer default 10000) returns integer` (`security definer`): borra por
    lotes (`id in (select id ... where occurred_at < now() - retention order by id limit p_limit)`).
13. Programar la purga solo si `pg_cron` ya está activo (bloque `do`, trabajo diario a las 03:15 UTC,
    nombre `purge-access-log`); si no, nada.
14. Permisos de funciones: `revoke all ... from public, anon, authenticated` en **todas** las nuevas;
    `grant execute on record_view to authenticated`; `grant execute on purge_access_log to service_role`.
    Comprobar que `book_appointment`, `booking_view`, `cancel_booking` y `self_invoice_context`
    conservan `execute` para `anon` y `authenticated`.
15. Comentario de cabecera como en las migraciones anteriores (qué hace, que no hay datos personales
    en la bitácora, que toda tabla nueva con datos del paciente debe agregar el trigger).

**Terminado:** las 6 migraciones aplican limpias en el arnés (`npm run test:db` sigue en verde sin
cambios de pruebas, salvo las listas de tablas/funciones de `rls.db.test.ts`, que actualiza qa);
comprobación manual de los puntos 6, 8, 10 y 11; nota `entregas/T-009-backend-supabase.md` con el
comando para programar la purga si `pg_cron` se activa después.

### T-009.2 · dominio · tipos y consulta pura

Archivo: `src/lib/domain/activity.ts` (nuevo), con el contrato de arriba.

**Terminado:** `queryActivity` puro, sin `Date.now()` ni `APP_CONFIG`; ids comparados como números;
`tsc` y `lint` en verde; firmas anotadas en `entregas/T-009-dominio.md`.

### T-009.3 · backend-supabase · capa de datos

Archivos:
- `src/lib/data/types.ts`: `listActivity` y `recordView` en `DataSource`.
- `src/lib/data/repository.ts`: `listActivity`, `recordView` (con `cache()`); reexportar tipos.
- `src/lib/data/supabase/mappers.ts`: `toActivityEntry(row, currentUserId, names)` que valida
  `action`/`entity`/`origin` (valor desconocido → error en el log y se descarta la línea).
- `src/lib/data/supabase/source.ts`:
  - `listActivity`: `from("access_log").select("id, occurred_at, action, entity, entity_id, patient_id, origin, actor_user_id, changed_fields")`
    con filtros del contrato, `order("id", { ascending: false })`, `limit(limit + 1)`; nombres con un
    segundo `select("id, first_name, last_name").in("id", ids)` en `patients`; usuario con
    `db.auth.getUser()`. `before` y `patientId` se validan (entero / uuid) antes de consultar.
  - `recordView`: si el id no es uuid, no hace nada; si no, `rpc("record_view")`; un error **se lanza**
    (sin lectura sin registro).
- `src/lib/data/mock/activity.ts` (nuevo): `generateSampleActivity(dataset)` determinista (usa
  `random.ts` con semilla fija) para los 30 días antes de `DEMO_NOW`: ficha abierta antes de cada
  consulta completada, cita editada (`status`) al terminar, cobro creado; reservas `marketplace` →
  paciente/cita creados con `public_booking` y vista `booking_link`; facturas → vista `invoice_link` y
  factura creada; algunas cancelaciones por enlace. Ids numéricos crecientes con el tiempo. Máximo
  ~800 líneas. Sin datos fuera del conjunto ficticio.
- `src/lib/data/mock/source.ts`: `listActivity` = `queryActivity(generadas, query)` con `patientName`
  del conjunto; `recordView` no hace nada.

**Terminado:** `tsc`, `lint`, `build` en verde (con T-009.4 si ya cambió las páginas); en demo,
`listActivity({ kind: "all", limit: 50 })` devuelve 50 líneas y cursor; nota
`entregas/T-009-backend-supabase.md` (misma nota que T-009.1, sección aparte).

### T-009.4 · frontend · pantalla y registro de lecturas

Archivos:
- `src/features/settings/settings-tabs.tsx`: quinta pestaña `{ href: "/settings/activity", label: "Actividad" }`.
- `src/app/(doctor)/settings/layout.tsx`: descripción "…los servicios conectados y la actividad".
- `src/app/(doctor)/settings/activity/page.tsx` (nuevo): lee `searchParams`, `getPracticeContext`
  (zona), `listActivity`; si hay `paciente`, título "Actividad de <nombre>" y enlace "Quitar filtro".
- `src/features/activity/activity-params.ts` (nuevo): `parseActivityParams` (`tipo` ∈
  `lecturas|cambios`, `paciente` `^[A-Za-z0-9_-]{1,64}$`, `antes` `^\d{1,19}$`) y `activityHref`,
  como `patient-list-params.ts`.
- `src/features/activity/labels.ts` (nuevo): frases por acción/entidad/origen ("Abriste la ficha",
  "Cita creada por reserva en línea", "El paciente vio su cita", "El paciente abrió la autofactura",
  "Cobro editado: estado"); nombres legibles de columnas (`status` → "estado", `starts_at` → "horario",
  desconocida → "otros datos").
- `src/features/activity/activity-list.tsx` y `activity-filters.tsx` (nuevos): lista agrupada por día
  (encabezado con fecha en la zona del consultorio), icono lucide por acción (`Eye`, `FilePlus2`,
  `Pencil`, `Trash2`) en color neutro (borrar no es un problema: **sin rojo**), paciente en negrita
  con enlace a su ficha si existe, hora con `formatTime`. Filtro de tipo como el de pacientes. "Ver
  anteriores" si hay `nextCursor`; "Volver a lo más reciente" si hay `antes`. Estado vacío con
  `EmptyState`. Nota fija breve: "Se conserva **5 años**. Nadie puede editarla ni borrarla." En demo,
  además: "Es una bitácora de ejemplo: tus visitas no se registran."
- `src/app/(doctor)/patients/[patientId]/page.tsx`: `await recordView("patient", patient.id)` tras
  `notFound()`; enlace "Ver actividad" a `/settings/activity?paciente=<id>`.
- `src/app/(doctor)/appointments/[appointmentId]/page.tsx`: `await recordView("appointment", appointment.id)`.
- `src/app/receipts/[transactionId]/page.tsx`: `await recordView("transaction", transaction.id)`.
- Nunca en `generateMetadata`.
- Opcional recomendado: `src/app/(doctor)/error.tsx` con mensaje breve si falla una página del panel.

**Terminado:** guía de diseño (sin colores fuera de tokens, sin pastillas, una fuente, subrayado solo
en enlaces); escritorio y 390 px sin scroll horizontal; `tsc`, `lint`, `build` en verde; nota
`entregas/T-009-frontend.md`.

### T-009.5 · qa · pruebas

Archivos: `tests/db/access-log.db.test.ts` (nuevo), `tests/db/rls.db.test.ts` (agregar `access_log` a
las listas de tablas y las funciones nuevas a "sin permiso para anon"), `tests/domain/activity.test.ts`
(nuevo), `tests/data/mock-activity.test.ts` (nuevo, si `tests/` admite esa carpeta; si no, junto a las
de dominio).

Casos de base de datos (como A, B, `anon` y dueño; transacción revertida):

| # | Caso | Esperado |
|---|---|---|
| 1 | A inserta, edita (`status`) y borra una cita suya | 3 líneas `create`/`update`/`delete`, `entity = appointment`, `origin = app`, `actor_user_id = A.user`, `changed_fields = {status}` en la edición |
| 2 | `update` que no cambia nada | ninguna línea |
| 3 | A borra un paciente con citas, cobros y facturas | una línea `delete` por cada fila borrada en cascada, todas con `patient_id` del paciente |
| 4 | `book_appointment` (anon) paciente nuevo | `create` de `patient` y de `appointment` con `origin = public_booking`, `actor_user_id` null, `doctor_id` de B |
| 5 | `book_appointment` con paciente existente | `update` de `patient` con `changed_fields = {privacy_consent_at}` + `create` de cita |
| 6 | `cancel_booking` | `update` de cita, `origin = booking_link`, `changed_fields` = `{cancelled_at,status}` |
| 7 | `booking_view` con token válido (anon), dos veces seguidas | 1 sola línea `view` `booking_link` (ventana de 10 min); con token inexistente, ninguna |
| 8 | `self_invoice_context` con token de cobro pagado / pendiente | 1 línea `view` `transaction` `invoice_link` / ninguna |
| 9 | `record_view('patient', <propio>)` como A, dos veces | 1 línea (`view`, `app`); con paciente de B o id inexistente: ninguna y sin error; con entidad `invoice` o `x`: `invalid_entity` |
| 10 | `record_view` como `anon` y como C (sin consultorio) | `permission denied` / ninguna línea |
| 11 | A lee `access_log` | solo filas con `doctor_id` de A; B solo las suyas; C y `anon` 0 filas / `permission denied` |
| 12 | A, B y `anon`: `insert`, `update`, `delete`, `truncate` en `access_log` | `permission denied` |
| 13 | Dueño: `update` de una línea | `access_log_append_only`; `delete` de una línea reciente: `access_log_retention`; `truncate`: `access_log_append_only` |
| 14 | Dueño: línea con `occurred_at` de hace 5 años y 1 día (insert directo en `prepare`) y otra de hace 4 años 364 días; `purge_access_log()` | devuelve 1; queda la reciente |
| 15 | `purge_access_log` como `authenticated`/`anon` | `permission denied` |
| 16 | Catálogo: `booking_view` y `self_invoice_context` tienen `provolatile = 'v'`; las 4 funciones públicas conservan `execute` para `anon`; `access_log_write` y `access_log_public_view` sin `execute` para `anon`/`authenticated` | como se indica |
| 17 | El `check` de `origin`/`action`/`entity` rechaza valores fuera de la lista (como dueño) | error de `check` |
| 18 | Las pruebas existentes de `public-booking`, `time-zone`, `rls` y `cross-references` | siguen en verde |

Casos de dominio y demo:
- `queryActivity`: orden por id numérico (`"10" > "9"`), filtros `views`/`changes`/paciente, cursor
  `before`, `nextCursor` null en la última página, `limit` exacto.
- `generateSampleActivity`: determinista (dos llamadas iguales), ids crecientes con `occurredAt`, todos
  los `patientId` existen en el conjunto ficticio, todas las fechas antes de `DEMO_NOW`.
- Manual (o Playwright cuando exista T-010): pasar el ratón por la lista de pacientes no crea lecturas
  (prefetch); abrir la ficha crea una.

**Terminado:** `npm test` y `npm run test:db` en verde con `MEDICOS_REQUIRE_DB=1`; comprobación por
mutación de al menos: política de lectura abierta, trigger de `update` quitado, ventana de duplicados
quitada; nota `entregas/T-009-qa.md`.

### T-009.6 · seguridad · revisión

- Revisar la migración (definer, `search_path`, permisos, que la bitácora no guarde datos personales,
  que `record_view` no revele existencia de filas ajenas, que el origen no sea falsificable de forma
  útil) y las funciones públicas recreadas.
- `src/app/(public)/privacidad/page.tsx`: agregar una frase al borrador del aviso: se registra cuándo
  se consulta o modifica la información del paciente y cuándo se usan sus enlaces, sin IP, y se conserva
  5 años.
- Hallazgos sensibles solo en el resumen al líder técnico.

### T-009.7 · arquitecto · documentación (después del commit)

`README.md` (sección "Seguridad de los datos" y estructura: `settings/activity`) y enlace al ADR 002.

## Pendiente / riesgos

- **Datos de ejemplo:** cargar ejemplos deja unas miles de líneas de golpe. Aceptado (ADR 002, §5).
- **Prefetch de Next:** si alguna vez se pone `prefetch` explícito o un `loading.tsx` en una ruta de
  detalle, el prefetch podría ejecutar la página y registrar lecturas que nadie hizo. `revisor` debe
  vigilarlo; qa lo comprueba a mano.
- **`recordView` falla cerrado:** si la base no responde, la ficha no se muestra. Es lo correcto para
  un registro de acceso, pero sin `error.tsx` en `(doctor)` el mensaje es genérico.
- **Purga sin activar:** sin `pg_cron` la purga no corre; no borra nada hasta diciembre de 2031.
- **Volumen a escala:** particionar por mes si la tabla pasa de decenas de millones de filas.
- **Cambio de funciones públicas:** `booking_view` y `self_invoice_context` se recrean; la app no
  cambia su llamada, pero la migración debe aplicarse junto con el despliegue.

## Solicitudes a otros agentes

- `backend-supabase`: T-009.1 y T-009.3. En T-014, entidad `document` y registro de descargas.
- `dominio`: T-009.2.
- `frontend`: T-009.4.
- `qa`: T-009.5.
- `seguridad`: T-009.6.
- `revisor`: revisar T-009 completo en un solo cambio; vigilar `recordView` en toda pantalla de
  detalle nueva y la ausencia de `prefetch` en sus enlaces.

## Preguntas para el dueño del producto

1. **IP y navegador:** recomendamos **no** guardarlos (ADR 002). ¿De acuerdo?
2. **Cierre de cuenta:** si un médico borra su cuenta, hoy se borran en cascada sus pacientes y la
   bitácora queda guardada pero invisible hasta que vence. ¿Ofrecemos exportarla antes de cerrar, o
   definimos otro trato (por ejemplo, conservar también el expediente)?
3. **Purga automática:** hay que activar `pg_cron` en Supabase (Database › Extensions) antes del
   lanzamiento; es una acción en el panel con tu sesión. Si tu plan no lo tuviera, la alternativa
   necesita una llave de servicio en una tarea programada: dinos cuál prefieres.
4. **Lecturas registradas:** además de la ficha, registramos el detalle de la cita y el recibo
   (también muestran datos de un solo paciente). ¿Confirmas?
5. **Exportar la bitácora** (por ejemplo, para una auditoría): fuera de T-009; ¿lo anotamos como P2?
