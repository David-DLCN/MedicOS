# 003 · Límites de frecuencia en los enlaces públicos

**Fecha:** 2026-12-07 · **Estado:** propuesta (T-026) · **Afecta a:** backend-supabase, frontend, qa, seguridad.
Modifica el ADR 002 (§3, ventana de duplicados de los enlaces públicos).

## Contexto

- Tres rutas abren datos de un paciente sin sesión, solo con un token en la URL: `/cita/[token]`,
  `/cita/[token]/calendario` (`.ics`) y `/facturar/[token]`. Las dos primeras llaman a `booking_view`;
  la tercera, a `self_invoice_context`. La acción "Cancelar" de `/cita/[token]` llama a `cancel_booking`.
  Las tres funciones son `security definer`, ejecutables por `anon`.
- Esas funciones **también se pueden llamar directo** en la API de Supabase con la llave pública
  (`anon`), sin pasar por Next. Un límite que viva solo en Next no las cubre.
- Desde T-009, `booking_view` y `self_invoice_context` escriben una lectura en `access_log`, que no se
  puede borrar en 5 años. Hoy el anti-duplicado (ADR 002 §3) deja **una lectura por entidad cada
  10 minutos**: como máximo 144 líneas por token al día, se pida la página 1 o 100 000 veces.
- Los tokens son `uuid` v4 aleatorios (122 bits): adivinarlos por fuerza bruta no es viable, con o
  sin límite. El endurecimiento de tokens es T-023; la reserva pública (que es la que **crea** tokens
  de cita) es T-002.
- Producción probable: Vercel, sin servidor. Varias instancias, memoria no compartida, arranques en
  frío; el middleware corre en instancias efímeras. Base: Supabase Postgres. Sin `pg_cron` garantizado.
- ADR 002: no se guarda IP (LFPDPPP, minimización). Los pacientes de un consultorio comparten la IP
  de su Wi-Fi y las redes móviles en México usan CGNAT (miles de personas detrás de una IP).
- App Router de Next 15 no permite que una **página** responda con un código distinto de 200, 404,
  redirección o error. Un _route handler_ (el `.ics`) sí.

**Qué cuesta el abuso, en concreto:**

| Ataque | Costo para nosotros | Qué lo frena |
|---|---|---|
| Un token válido pedido sin parar | Una consulta, un candado y un `exists` por petición; ≤ 144 líneas de bitácora al día | Límite por token (esta decisión) + ventana de duplicados |
| Muchos tokens válidos | Líneas de bitácora × tokens, 5 años | Conseguir tokens exige reservar: T-002. Ventana de duplicados más larga (esta decisión) |
| Tokens inventados (no existen) | Una búsqueda por índice único; no escribe nada | Plataforma (protección de Vercel/Supabase); ver preguntas |

## Opciones

**Dónde vive el límite**

1. **Middleware de Next con memoria por instancia.** Cada instancia cuenta por su lado; con N
   instancias el límite real es N veces el nominal y se reinicia en cada arranque en frío. No cubre
   las llamadas directas a la API de Supabase. Sensación de seguridad sin efecto. **Descartada.**
2. **Middleware con almacén compartido (Upstash, Vercel KV, Redis).** Funciona entre instancias, pero
   exige una cuenta nueva y sigue sin cubrir la API de Supabase. **No se elige**: queda como pregunta
   para el dueño del producto si un día se quiere un límite por IP en el borde.
3. **Postgres: tabla de contadores por ventana, actualizada dentro de las funciones públicas.** Un solo
   lugar para todas las instancias, cubre Next y la API directa, misma transacción que la lectura y la
   bitácora, sin servicios nuevos. Costo: una fila bloqueada y actualizada por petición. **Elegida.**
4. Postgres, pero llamada desde la capa de datos antes de la función pública (función "puerta"
   aparte). Dos viajes por petición y se salta llamando directo a la función pública. Descartada.
5. Middleware que consulta la puerta de Postgres para responder 429 real en las páginas. Un viaje más
   a la base en cada visita, acceso a datos fuera de `repository.ts` y lógica duplicada, solo para
   cambiar el código HTTP. Descartada por ahora (ver Consecuencias).

**Clave del límite**

1. **Por token (por entidad).** No necesita ningún dato personal. Frena el martilleo sobre un enlace.
   No frena a quien prueba tokens inventados, pero esos no escriben bitácora y no revelan nada.
2. **Por IP.** Dato personal (habría que declararlo en el aviso), falseable si llega por encabezado
   desde Next, y la base no ve la IP del paciente sino la del servidor. Con CGNAT y Wi-Fi de
   consultorio, un umbral bajo bloquea a gente legítima y uno alto no frena a un atacante con varias
   IP. Aun con hash y sal rotativa, sigue siendo tratamiento de un identificador en línea.
3. Ambas.

**Elegida: solo por token.** Sin IP, como el ADR 002. Si el dueño del producto quisiera un límite por
IP, se hace en el borde de la plataforma (regla del firewall del proveedor, sin código ni datos en
nuestra base) y con un ADR nuevo; nunca en `access_log` ni en esta tabla.

## Decisión

### 1. Tabla `public.link_rate_limit`

| Columna | Tipo | Nota |
|---|---|---|
| `scope` | `text` + `check in ('booking_link', 'invoice_link')` | Mismos nombres que el origen en `access_log` |
| `entity_id` | `uuid not null` | Id de la cita o del cobro (no el token). Sin llave foránea |
| `window_started_at` | `timestamptz not null` | Inicio de la ventana actual |
| `hits` | `integer not null check (hits > 0)` | Peticiones en la ventana |

- Llave primaria `(scope, entity_id)`: **una fila por enlace usado**, nunca una por petición.
- Solo se cuentan **tokens que existen**. Un token inventado no crea fila (si no, quien inventa tokens
  llenaría la tabla).
- RLS activada, sin políticas; `revoke all` a `public`, `anon`, `authenticated` (y escritura a
  `service_role`). Solo la tocan las funciones `security definer` de la migración.
- Sin datos personales: id interno, hora y un contador. No se registra en `access_log` y no cambia el
  aviso de privacidad (lo confirma `seguridad`).

### 2. Función `public.link_rate_limit_take(p_scope text, p_entity uuid) returns integer`

- `security definer`, `volatile`, `search_path = ''`, **sin `execute`** para `anon`, `authenticated`
  ni `service_role`. Devuelve `0` si la petición cabe, o los **segundos que faltan** para que se abra
  la ventana.
- Un solo `insert … on conflict (scope, entity_id) do update` atómico: si la ventana venció, la
  reinicia (`hits = 1`, `window_started_at = now()`); si no, `hits + 1`. El candado de la fila ordena
  las peticiones simultáneas del mismo enlace.
- **Umbrales en un solo lugar** (dentro de esta función):

| Alcance | Cuenta | Límite | Ventana |
|---|---|---|---|
| `booking_link` | `booking_view` (página y `.ics`) y `cancel_booking` del mismo token | **30** | **10 min** (fija) |
| `invoice_link` | `self_invoice_context` (y, cuando exista, el envío de la autofactura de T-016) | **30** | **10 min** (fija) |

  Uso legítimo esperado: abrir la cita, descargar el `.ics`, cancelar (2 llamadas: acción y página a
  la que redirige), recargar, la vista previa del enlace en WhatsApp, un familiar que lo abre: menos
  de 10 en 10 minutos. 30 deja margen amplio. Ventana fija: en el borde se pueden juntar hasta 60
  seguidas; se acepta.

### 3. Dentro de las funciones públicas

- `booking_view`, `self_invoice_context` y `cancel_booking` (`create or replace`, misma firma y mismo
  retorno: conservan permisos): **después** de encontrar la fila y **antes** de registrar la lectura o
  cancelar, llaman a `link_rate_limit_take`. Si devuelve más de 0:
  `raise exception 'rate_limited' using detail = <segundos>`.
- Que falle con excepción es a propósito: se revierte la transacción, así que **no se registra la
  lectura**, no se cancela nada y el contador **no pasa de 30** (el incremento también se revierte).
  La siguiente petición vuelve a fallar hasta que vence la ventana.
- Token inexistente: igual que hoy (null / sin filas / `not_found`), sin tocar el contador.
- `book_appointment` **no cambia**: la reserva es de T-002, que puede reutilizar esta tabla y esta
  función con un alcance nuevo (amplía el `check` en su migración y define su propia clave).

### 4. Limpieza perezosa (sin `pg_cron`)

- `public.purge_link_rate_limit(p_limit integer default 500) returns integer` (`security definer`, sin
  `execute` para la app): borra filas con `window_started_at` de más de **1 día**, por lotes, con
  `for update skip locked` (nunca espera filas en uso).
- `link_rate_limit_take` la llama con probabilidad **1 %** (`random() < 0.01`). La tabla queda
  acotada por los enlaces usados el último día. Si `pg_cron` se activa (ADR 002 §4), se puede
  programar también, pero no es necesario.

### 5. Ventana de duplicados de los enlaces en la bitácora: de 10 a 60 minutos

- Modifica el ADR 002 §3 **solo para** `booking_link` e `invoice_link` (la app sigue en 1 minuto). El
  límite por token protege la base, pero **no** reduce la bitácora: eso lo hace la ventana. Con
  60 minutos, un token martilleado deja como máximo **24 líneas al día** en vez de 144.
- Lo que se pierde: si el paciente abre su enlace a las 10:05 y a las 10:50, la bitácora muestra una
  sola lectura (10:05). Para la pregunta "¿se consultó el enlace y cuándo?" basta.

### 6. Capa de datos y respuesta

- `src/lib/data/types.ts`: resultado explícito en lugar de `null`:

  ```ts
  export type PublicLinkResult<T> =
    | { status: "ok"; value: T }
    | { status: "not_found" }
    | { status: "rate_limited"; retryAfterSeconds: number };
  getBooking(token: string): Promise<PublicLinkResult<BookingView>>;
  getSelfInvoiceView(token: string): Promise<PublicLinkResult<SelfInvoiceView>>;
  ```

  La fuente Supabase traduce el error `rate_limited` (segundos en `details`, acotados a 1–600). La
  fuente demo **nunca** limita (no hay base que proteger).
- **Página** (`/cita/[token]`, `/facturar/[token]`): con `rate_limited` muestra un aviso breve en
  español ("Este enlace recibió demasiadas visitas. Por seguridad lo pausamos unos minutos; intenta
  de nuevo más tarde."), **sin** nombre del médico, del paciente ni datos de la cita. Se conserva el
  `noindex` de `metadata`. Código HTTP 200 por la limitación de App Router.
- **`.ics`**: `429` con `Retry-After: <segundos>`, `Cache-Control: no-store` y texto breve.
- **Cancelar**: la acción devuelve "Demasiados intentos con este enlace. Espera unos minutos e intenta
  de nuevo." (sin redirigir).
- **No se filtra si el token existe más de lo que ya se filtra:** un token inventado sigue dando 404;
  solo un token válido puede llegar a "pausado", y quien lo martillea ya sabe que es válido (vio la
  página). El aviso no muestra ningún dato del enlace.
- El middleware **no cambia** (no hay límite por instancia ni por IP).

## Consecuencias

- Cubre Next y la API directa de Supabase con el mismo contador, sin cuentas nuevas ni datos
  personales.
- Cada visita a un enlace hace un `upsert` de una fila (más WAL y tuplas muertas en una tabla chica;
  `autovacuum` lo absorbe). Las peticiones simultáneas al mismo enlace se ordenan por el candado.
- El límite en la base **no** protege contra una inundación de peticiones: cada una sigue ocupando
  una conexión hasta que la función responde. Contra eso solo sirve el borde (protección del
  proveedor). Queda como pregunta al dueño del producto; no se elige ningún servicio de pago.
- Las páginas responden 200 al estar pausadas, no 429. El efecto protector es el mismo (la base no
  lee ni registra); solo cambia la señal para clientes automáticos. Si se necesitara 429 real en las
  páginas, se reevalúa la opción 5 con `seguridad` (dueño del middleware).
- `getBooking`/`getSelfInvoiceView` cambian de firma: las tres rutas que las usan cambian en el mismo
  commit que la migración (la migración cambia el comportamiento de funciones que usa la app).
- T-002 y T-016 reutilizan `link_rate_limit` con alcances nuevos; T-023, si cambia cómo se guardan los
  tokens, no afecta (la clave es el id de la entidad).
- La bitácora muestra a lo más una lectura por hora por enlace (ADR 002 queda modificado en §3).
- Este documento no es asesoría legal.
