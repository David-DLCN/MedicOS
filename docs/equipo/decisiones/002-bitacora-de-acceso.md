# 002 · Bitácora de acceso a pacientes y expedientes

**Fecha:** 2026-12-05 · **Estado:** aceptada (T-009) · **Afecta a:** backend-supabase, dominio, frontend, qa, seguridad

## Contexto

- El dueño del producto decidió (T-009): registrar **lecturas y cambios** (quién y cuándo abrió la
  ficha de un paciente; altas, ediciones y borrados de pacientes, citas, cobros y facturas; accesos
  por los enlaces públicos `booking_view`, `cancel_booking` y `self_invoice_context`), **conservar
  5 años** (NOM-004) con borrado automático de lo más antiguo, y que **cada médico vea la bitácora
  de su consultorio en solo lectura**. Nadie la edita ni la borra desde la app.
- Hoy cada consultorio tiene un solo usuario (el médico), pero la bitácora debe distinguir usuarios
  para cuando haya personal.
- Quién escribe hoy en las tablas de pacientes: `book_appointment` y `cancel_booking` (funciones
  `security definer` llamadas por `anon`), la carga de datos de ejemplo (`onboarding/sample-data.ts`,
  `insert` como `authenticated`) y los borrados en cascada (`on delete cascade` desde `patients` y
  `doctors`). Las altas y ediciones manuales desde la app llegarán después: lo que se elija debe
  cubrirlas sin cambiar la app.
- Lecturas: Postgres no tiene triggers de `select`. Las páginas llaman a `getPatient` dos veces por
  petición (`generateMetadata` y la página), así que registrar dentro de `getPatient` duplicaría.
- `booking_view` y `self_invoice_context` son `stable`: PostgREST las ejecuta en una transacción de
  solo lectura y no podrían insertar.
- En Supabase, toda tabla y función nueva en `public` recibe permisos por defecto para `anon` y
  `authenticated` (el stub de pruebas lo imita). Hay que revocarlos de forma explícita, como en T-021.
- `pg_cron` puede no estar activado en el proyecto y no existe en el arnés de pruebas.

## Opciones

**Cambios**

1. **Registro desde la app** (cada server action escribe su línea). Se olvida fácil, no cubre las
   funciones SQL públicas ni las cascadas, y un fallo de red deja cambios sin registro. Descartada.
2. **Triggers `after insert/update/delete` por fila** en `patients`, `appointments`, `transactions` e
   `invoices`, con una función `security definer`. Cubre la app, las funciones públicas, las cascadas y
   lo que venga (WhatsApp, PAC), en la misma transacción que el cambio. **Elegida.**
3. Triggers por sentencia con tablas de transición. Más eficientes en cargas masivas, pero más
   complejos (el diff de columnas exige unir `old_table` con `new_table`). Innecesario con el volumen
   actual. Descartada por ahora.
4. Extensiones de auditoría (`pgaudit`, `supa_audit`). `pgaudit` escribe al log del servidor (no
   consultable por el médico con RLS); `supa_audit` copia la fila completa (datos personales y
   clínicos en la bitácora). Descartadas.

**Lecturas**

1. Registrar en `getPatient`/`getAppointment`. Duplica (metadata + página) y registra lecturas
   internas que no son "abrir la ficha". Descartada.
2. **Función `record_view` (`security definer`) llamada una vez por la página de detalle**, a través
   de `recordView` en `repository.ts` (memoizada por petición con `cache()`). En los enlaces públicos
   el registro va **dentro** de las funciones `booking_view` y `self_invoice_context` (pasan a
   `volatile`). **Elegida.**

## Decisión

### 1. Tabla `public.access_log` (append-only)

| Columna | Tipo | Nota |
|---|---|---|
| `id` | `bigint generated always as identity` (PK) | Creciente: orden y cursor de paginación |
| `doctor_id` | `uuid not null` | **Sin llave foránea**: la bitácora sobrevive al borrado de lo que registra |
| `occurred_at` | `timestamptz not null default now()` | UTC |
| `action` | `text` + `check` | `view`, `create`, `update`, `delete` |
| `entity` | `text` + `check` | `patient`, `appointment`, `transaction`, `invoice` |
| `entity_id` | `uuid not null` | Sin llave foránea |
| `patient_id` | `uuid` | Paciente afectado (para filtrar por paciente) |
| `origin` | `text` + `check` | `app` (sesión del médico), `public_booking` (reserva en línea), `booking_link` (enlace de cita), `invoice_link` (autofactura), `system` (sin sesión ni enlace: tareas, migraciones) |
| `actor_user_id` | `uuid` | `auth.uid()`; null en enlaces públicos y sistema. Sin llave foránea |
| `changed_fields` | `text[]` | Solo en `update`: **nombres** de columnas que cambiaron, nunca valores |

**Sin datos clínicos ni personales:** ni nombres, ni teléfonos, ni valores anteriores o nuevos. El
nombre del paciente se resuelve al mostrar la bitácora, con RLS, desde `patients` (si el paciente
fue borrado se muestra "Paciente eliminado").

**IP y user agent: no se guardan.** Razones: (a) LFPDPPP, principios de proporcionalidad y
minimización: en los enlaces públicos serían datos del paciente que habría que declarar en el aviso
de privacidad y conservar 5 años; (b) la base de datos ve la IP del servidor de Next, no la del
usuario: habría que pasarla desde un encabezado (`x-forwarded-for`), fácil de falsear fuera del
proveedor; (c) el médico ya queda identificado por `actor_user_id`, y los inicios de sesión con IP
ya los registra Supabase Auth en su propia bitácora. Si el dueño del producto lo pide para
investigar incidentes, se agrega en una migración posterior con aviso de privacidad actualizado.

**Permisos:** `revoke all` a `anon` y `authenticated`; `grant select` solo a `authenticated`. RLS de
lectura `doctor_id = current_doctor_id()`. Sin políticas de `insert`, `update` ni `delete`: solo
escriben las funciones `security definer`. Defensa en profundidad (aplica también al dueño de la
tabla y a `service_role`):

- trigger `before update` que siempre falla (`access_log_append_only`);
- trigger `before delete` que falla si la fila tiene **menos de 5 años** (`access_log_retention`);
- trigger `before truncate` que siempre falla; `truncate` revocado también a `service_role`.

### 2. Cambios: triggers por fila

- Función `public.access_log_write()` (`security definer`, `search_path = ''`, sin `execute` para
  `public`, `anon` ni `authenticated`), en triggers `after insert or update or delete ... for each row`
  sobre las cuatro tablas. En `update` usa `when (old is distinct from new)` y calcula
  `changed_fields` comparando `to_jsonb(old)` y `to_jsonb(new)`; si no cambió nada, no escribe.
- **Origen:** las funciones públicas fijan, al empezar, un valor local a la transacción:
  `set_config('medicos.access_origin', '<origen>', true)` (`book_appointment` → `public_booking`,
  `cancel_booking` → `booking_link`). El trigger usa ese valor si existe; si no, `app` cuando hay
  `auth.uid()` y `system` cuando no. El `check` de la columna rechaza cualquier otro valor. Desde
  PostgREST no se puede llamar a `set_config` (no está en un esquema expuesto); aun si alguien lo
  lograra, solo cambiaría la etiqueta de origen de sus propias filas: `actor_user_id` sigue siendo
  `auth.uid()`.
- Las cascadas se registran fila por fila (borrar un paciente deja una línea por cada cita, cobro y
  factura borrados). Es lo correcto para un expediente.
- **No se registran** `consultation_types`, `calendar_events`, `doctors` ni `clinics` (no son datos del
  paciente). Los documentos del expediente se agregan en T-014 (nueva entidad `document`, migración que
  amplía el `check`).

### 3. Lecturas: qué cuenta y cómo se registra

**Cuenta como lectura** abrir una pantalla de detalle de **un** paciente:

| Pantalla | `entity` | Cómo |
|---|---|---|
| Ficha del paciente `/patients/[id]` | `patient` | `recordView("patient", id)` en la página |
| Detalle de cita `/appointments/[id]` | `appointment` | `recordView("appointment", id)` |
| Recibo `/receipts/[id]` | `transaction` | `recordView("transaction", id)` |
| Enlace de cita `/cita/[token]` y su `.ics` | `appointment` | dentro de `booking_view` (`booking_link`) |
| Autofactura `/facturar/[token]` | `transaction` | dentro de `self_invoice_context` (`invoice_link`) |

**No cuentan los listados** (pacientes, agenda, finanzas, panel): muestran datos administrativos
mínimos de muchos pacientes a la vez, el médico los abre decenas de veces al día y registrarlos
multiplicaría el volumen (una línea por paciente visible, o una línea sin paciente que no responde
"quién vio a X"). La pregunta que la bitácora debe responder, "quién abrió el expediente de este
paciente y cuándo", la responden las pantallas de detalle. Tampoco cuentan las funciones públicas sin
datos de pacientes (`public_doctors`, `public_doctor`, `public_busy`) ni los tokens que no existen
(no hay consultorio al que atribuirlos; el abuso de tokens es tema de T-002/T-023).

- `public.record_view(p_entity text, p_id uuid) returns void` (`security definer`, `volatile`,
  `execute` solo para `authenticated`): comprueba que la fila es del consultorio del usuario
  (`doctor_id = current_doctor_id()`); si no lo es o no existe, no escribe nada y no avisa (no revela
  existencia). Toma `patient_id` de la fila.
- `booking_view` y `self_invoice_context` pasan a `plpgsql` **`volatile`** (`create or replace`,
  misma firma y mismo tipo de retorno: los permisos se conservan) y registran solo si encontraron la
  fila.
- **Duplicados:** no se escribe otra lectura de la misma entidad con el mismo origen y el mismo
  usuario dentro de una ventana: **1 minuto** en la app (recargas, ir y volver) y **10 minutos** en
  enlaces públicos (limita el relleno de la bitácora por quien tiene un enlace).
- **Sin lectura sin registro:** en la app, `recordView` se espera (`await`) antes de mostrar datos; si
  falla, la página falla. En los enlaces, el registro va en la misma transacción que la lectura.

### 4. Retención de 5 años

- Plazo en un solo lugar: función SQL `public.access_log_retention()` → `interval '5 years'`, usada
  por el trigger de borrado y por la purga. Constante espejo en `src/lib/domain/activity.ts` (texto
  de la pantalla).
- `public.purge_access_log(p_limit integer default 10000) returns integer` (`security definer`,
  `execute` solo para `service_role`): borra por lotes las filas con más de 5 años y devuelve
  cuántas borró. Idempotente; el trigger de borrado garantiza que nunca toque filas recientes.
- **Quién la dispara:** `pg_cron` diario. La migración programa el trabajo **solo si la extensión ya
  está activa** (`if exists (select 1 from pg_extension where extname = 'pg_cron')`); si no, no hace
  nada (así corre en el arnés de pruebas). Si `pg_cron` se activa después, se programa con el comando
  documentado en la nota de entrega de T-009.1. Alternativa si el plan no tuviera `pg_cron`: una
  tarea programada externa que llame la función con la llave de servicio (necesita un secreto: lo
  decide el dueño del producto).
- **Dependencia sin urgencia:** las primeras filas vencen en diciembre de 2031. Hasta entonces la
  purga no borra nada; la tarea queda anotada para activar `pg_cron` antes del lanzamiento.

### 5. Volumen e índices

- Estimación: ~100 líneas por médico y día (lecturas y cambios) → ~36 000 al año → ~180 000 en 5 años
  por médico (~120 bytes por fila más índices). Con 1 000 médicos, unos 180 millones de filas: en ese
  punto se particiona por mes (decisión futura, no ahora).
- Índices: `(doctor_id, id desc)` (pantalla), `(doctor_id, patient_id, id desc)` (filtro por
  paciente), `(entity_id, occurred_at desc)` (ventana de duplicados), **BRIN** en `occurred_at` (purga;
  barato porque la tabla solo crece).
- `book_appointment` agrega 2 inserts de una fila (paciente creado o consentimiento actualizado, y
  cita) dentro de su transacción: costo de microsegundos frente al candado por médico. No se agrega
  ninguna consulta a las validaciones.
- La carga de datos de ejemplo genera unas miles de líneas una sola vez (origen `app`). Se acepta: es
  lo que pasó. La pantalla permite filtrar.

### 6. Capa de datos y modo demo

- `DataSource` gana `listActivity(query)` y `recordView(entity, id)`; `repository.ts` las expone
  (`recordView` envuelta en `cache()`). Tipos en `src/lib/domain/activity.ts`.
- Paginación por cursor: `id` de la última línea (`before`), 50 por página, orden `id desc`.
- **Demo:** `mock/activity.ts` genera una bitácora determinista a partir del mismo conjunto ficticio
  (fichas abiertas antes de cada consulta, citas completadas, cobros, reservas en línea y vistas de
  enlaces, facturas). `recordView` en demo **no hace nada**: el servidor de la demo es compartido entre
  visitantes y guardar en memoria mezclaría visitas y crecería sin límite. La pantalla lo dice.

### 7. Pantalla

- **Ajustes › Actividad** (`/settings/activity`), quinta pestaña de Ajustes. El menú principal no
  cambia (sigue en 5 secciones).
- Lista de solo lectura agrupada por día (no tabla: cabe en 390 px). Cada línea: qué pasó ("Abriste
  la ficha", "Cita creada por reserva en línea", "Cita editada: estado"), paciente y hora en la zona
  del consultorio.
- Filtros mínimos en la URL: tipo (`?tipo=lecturas|cambios`, por defecto todo) y paciente
  (`?paciente=<id>`, al que se llega desde el enlace "Ver actividad" de la ficha). Botón "Ver
  anteriores" (`?antes=<id>`). Nota fija: se conserva 5 años y nadie puede editarla ni borrarla.

## Consecuencias

- Toda escritura en las cuatro tablas queda registrada sin tocar la app, incluidas las futuras
  (formularios de alta, WhatsApp, PAC). Una tabla nueva con datos del paciente debe agregar el trigger.
- Cada pantalla de detalle nueva con datos de un paciente debe llamar a `recordView` (lo revisa
  `revisor`). T-014 debe registrar la descarga de documentos.
- `booking_view` y `self_invoice_context` dejan de ser `stable`: no se pueden llamar por `GET` en
  PostgREST (la app usa `rpc`, que es `POST`).
- Borrar un médico (cascada desde `auth.users`) deja su bitácora huérfana e invisible para todos
  salvo el dueño de la base, hasta que venza. Qué hacer al cerrar una cuenta es pregunta abierta.
- El dueño de la base de datos puede, en teoría, quitar los triggers: la protección es contra la app y
  la llave de servicio, no contra un administrador. Si se requiriera inmutabilidad verificable
  (NOM-024), se evaluaría en T-020.
- Este documento no es asesoría legal.
