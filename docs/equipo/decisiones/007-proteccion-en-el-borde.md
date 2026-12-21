# 007 · Protección en el borde contra peticiones masivas

**Fecha:** 2026-12-21 · **Estado:** aceptada (T-027) · **Afecta a:** backend-supabase, seguridad, frontend,
qa y el dueño del producto (panel de Vercel y de Supabase). Completa los ADR 003 y 004.

## Contexto

- Hosting elegido por el dueño: **Vercel** (2026-12-21). El plan (Hobby o Pro) **no está decidido**.
- La documentación de Vercel **no se pudo consultar** desde el entorno de trabajo. Todo lo que este ADR
  y la guía dicen sobre qué ofrece cada plan es **no verificado** y el dueño lo confirma en el panel.
- Rutas públicas sin sesión: `/medicos/[slug]/agendar` (página y su server action, que llega por
  `POST`), `/cita/[token]`, `/cita/[token]/calendario` (`.ics`), `/facturar/[token]` y `/api/health`
  (además del directorio, `/privacidad`, `/login`, `/restablecer` y `/auth/callback`).
- Los ADR 003 y 004 ya limitan **dentro de la base** (por enlace, por médico y por contacto, sin IP).
  Lo dicen ellos mismos: eso acota el daño por petición, pero **no** evita que una inundación ocupe
  funciones de Vercel y conexiones de la base. Eso solo se frena antes de llegar a la app.
- La API de Supabase es alcanzable directo con la llave pública: el borde de Vercel **no la cubre**.
- Todas las páginas se generan por petición (nonce de la CSP, T-007): no hay caché que absorba tráfico.
- Ninguna migración fija `statement_timeout`. Supabase trae valores por rol de fábrica, pero no están
  en el repositorio ni en el arnés de pruebas, y se pueden cambiar en el panel sin dejar rastro.
- El repositorio es público: aquí van capas y criterios, **no** umbrales exactos ni huecos conocidos.

## Opciones

1. **Límite por IP en el middleware de Next.** Memoria por instancia, se reinicia en frío (ADR 003,
   opción 1). **Descartada.**
2. **Almacén compartido (Upstash, Vercel KV) desde el middleware.** Cuenta nueva y posible costo.
   **No se elige** (decisión del dueño; ver preguntas).
3. **Capas sin código nuevo de producto:** firewall de la plataforma configurado en el panel, tiempos
   máximos de función, tiempos máximos de consulta por rol en Postgres, y los límites de los ADR 003/004
   que ya existen. **Elegida.**

## Decisión

Cinco capas, de afuera hacia adentro:

| # | Capa | Qué frena | Dónde vive |
|---|---|---|---|
| 1 | Protección de la plataforma de Vercel (mitigación automática de ataques volumétricos) | Inundaciones gruesas | Vercel, sin configuración nuestra |
| 2 | **Reglas del firewall de Vercel**: límite de frecuencia por IP en las rutas públicas y, durante un ataque, el modo de desafío | Ráfagas desde pocas IP contra las rutas públicas | **Panel de Vercel** (lo activa el dueño con la guía) |
| 3 | **Tiempo máximo por función**: 15 s | Que una petición lenta ocupe una función y facture tiempo | **Repo**: `export const maxDuration` en el layout raíz y en cada _route handler_ |
| 4 | **`statement_timeout` por rol en Postgres**: `anon` **3 s**, `authenticated` **8 s** | Consultas largas que acaparan conexiones, vengan de Next o de la API directa | **Repo**: migración |
| 5 | Límites por enlace, médico y contacto (ADR 003/004) | Abuso de datos (bitácora, agenda llena, fichas basura) | Repo, ya existen |

### Qué vive en el repo y qué en el panel

| En el repo (revisado y probado) | En el panel (lo configura el dueño) |
|---|---|
| Migración de `statement_timeout` por rol | Reglas del firewall y umbrales exactos |
| `maxDuration` en código | Modo de desafío en caso de ataque |
| `vercel.json` **solo** con `regions` (cuando se sepa la región de Supabase) | Plan, dominio, variables de entorno |
| Guía `docs/despliegue/vercel.md`: qué reglas, en qué rutas, en qué orden | Límites de Auth de Supabase |

- Los **umbrales exactos** del firewall no se escriben en el repo: `seguridad` los da al líder técnico en
  su resumen y el dueño los captura en el panel. El criterio sí es público: generosos, porque los
  pacientes comparten IP (Wi-Fi del consultorio, CGNAT de redes móviles); más estrictos en el `POST` de
  la reserva que en las lecturas; nunca más bajos que el uso legítimo de una familia en un consultorio.
- El firewall cuenta IP **en Vercel**; nosotros no la guardamos (ADR 002/003 se mantienen). `seguridad`
  confirma si el aviso de privacidad debe mencionar al proveedor de hosting como encargado.
- El **modo de desafío** no se deja activo siempre: puede romper la descarga del `.ics` y las server
  actions (no verificado). Es un interruptor para un ataque en curso.
- Encabezados: siguen en `next.config.ts` y `src/middleware.ts`. `vercel.json` **no** define `headers`,
  `rewrites` ni `redirects` (no se duplica ni se pisa la CSP de T-007).

### Tiempos máximos de consulta

- `alter role anon set statement_timeout = '3s'` y `alter role authenticated set statement_timeout = '8s'`,
  seguido de `notify pgrst, 'reload config'`. Son los valores de fábrica de Supabase según lo que se
  conoce (no verificado desde aquí): la migración los vuelve **explícitos, versionados y probados**.
- PostgREST aplica la configuración del rol al cambiar de rol en cada petición; un `set role` en el
  arnés de pruebas **no** la aplica sola. Por eso las pruebas revisan el catálogo y corren las funciones
  legítimas con ese tiempo fijado a mano.
- No se toca `service_role`, `postgres` ni `authenticator`: migraciones y purgas de `pg_cron` corren como
  `postgres` y no quedan limitadas.
- La espera de candados (`pg_advisory_xact_lock` por médico en la reserva y el alta) **cuenta** dentro del
  tiempo. Con estos valores sobra margen; si una función legítima se acerca a la mitad del tiempo en el
  arnés, se optimiza la función, no se sube el límite.
- Un `statement_timeout` dentro de una función (`alter function … set`) no limita la sentencia que la
  llama: por eso va por rol.

### Caché de páginas públicas

**No** se agrega caché en el borde a ninguna página HTML: la CSP lleva un nonce por petición, los
enlaces con token muestran datos de un paciente y el `.ics` ya responde `private, no-store`. Se
reevalúa solo si la CSP deja el nonce (fuera de alcance).

### Región

Funciones en la región de Vercel más cercana a la base de Supabase (cada página hace varias consultas;
la distancia a la base pesa más que la distancia al paciente). Se fija en `vercel.json` cuando el dueño
diga la región de Supabase.

## Consecuencias

- Sin código de producto nuevo, sin cuentas nuevas y sin datos personales nuevos en nuestra base.
- La capa 2 depende del plan y del panel: si el plan no permite reglas de frecuencia, quedan las capas
  1, 3, 4 y 5, y el riesgo de inundación de las rutas públicas queda **aceptado** hasta subir de plan.
- La API directa de Supabase sigue protegida solo por las capas 4 y 5 y por lo que Supabase ofrezca en
  su plataforma. Cerrarla del todo exige quitar `execute` a `anon` y llamar desde el servidor con una
  credencial (ADR 004, opción 3; llega con T-028).
- Un pico legítimo detrás de una sola IP (un hospital, una universidad) podría toparse con la regla del
  firewall: por eso los umbrales son generosos y se revisan con las métricas del panel tras el piloto.
- Cambiar `statement_timeout` es una migración nueva; cambiarlo en el panel de Supabase sin migración
  queda prohibido (el repo es la fuente de verdad).
- Este documento no es asesoría legal.
