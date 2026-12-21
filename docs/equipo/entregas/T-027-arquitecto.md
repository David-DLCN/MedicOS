# T-027 · Protección en el borde · arquitecto

**Estado:** hecha (plan). T-027 queda `en curso`.
**Archivos cambiados:** `docs/equipo/decisiones/007-proteccion-en-el-borde.md`, `docs/equipo/TABLERO.md`,
`README.md` (fila faltante de la migración `20261212000000`), esta nota.
**Qué hice:** revisé ADR 003/004, `next.config.ts`, `src/middleware.ts`, las rutas públicas,
`/api/health`, el `.ics`, `playwright.config.ts`, `e2e/`, `ci.yml`, `.env.example`, el arnés de
`tests/db` y las migraciones (candados por médico, purgas). Escribí el ADR 007 y dividí la tarea.
**Cómo lo verifiqué:** lectura de código y búsquedas (`statement_timeout|alter role`: ninguna;
`pg_advisory_xact_lock`: reserva, alta manual, bitácora). No cambié código. **Documentación de Vercel no
consultada** (bloqueada): nada sobre planes está verificado.

## Lo que encontré

- Ninguna migración fija tiempos de consulta; el arnés crea `anon`/`authenticated` en
  `tests/db/supabase-stub.sql`, así que `alter role` aplica limpio ahí.
- `/api/health` hace una llamada saliente a Supabase Auth por petición (tiempo máximo 8 s): es la ruta
  pública más cara por petición; va en las reglas del firewall.
- El middleware llama a `auth.getUser()` en cada petición en vivo, también en rutas públicas.
- El `.ics` ya responde `private, no-store`. No hay `vercel.json` ni `export const maxDuration`.

## Subtareas, orden y paralelo

```
T-027.1 (backend) ─┐
T-027.2 (seguridad, guía) ─┼─> T-027.4 (qa) ─> revisor ─> 1 commit ─> T-027.7 (docs)
T-027.3 (frontend) ─┘
T-027.5 (seguridad, vercel.json regions) ← respuesta del dueño (región)
T-027.6 (seguridad + dueño, panel y verificación) ← primer despliegue
```

T-027.1, .2 y .3 van en paralelo (archivos distintos). Un solo commit para .1 a .4; .5 y .6 después.

### T-027.1 · backend-supabase · migración

`supabase/migrations/20261214000000_role_statement_timeouts.sql`:
`alter role anon set statement_timeout = '3s'`, `alter role authenticated set statement_timeout = '8s'`,
`notify pgrst, 'reload config'`; comentario de cabecera que remita al ADR 007. No toca `service_role`,
`postgres` ni `authenticator`.
- Medir en el arnés las funciones legítimas más caras bajo `set local statement_timeout` igual al del
  rol: `book_appointment` (anon), `booking_view`, `self_invoice_context`, `public_doctors`,
  `load_sample_patients` y `create_patient` (authenticated). Anotar tiempos en la nota.
- Línea en `README.md` › Base de datos: aplicar **antes** del primer despliegue público; independiente del
  código (no cambia firmas).

**Terminado:** migraciones limpias en el arnés; `test:db` en verde; tiempos medidos < 25 % del límite;
nota `entregas/T-027-backend-supabase.md`.

### T-027.2 · seguridad · guía y umbrales

- `docs/despliegue/vercel.md` (nuevo), legible en celular (párrafos cortos, listas, sin tablas anchas):
  1. Antes de desplegar: aplicar las migraciones pendientes en orden (remite al README); crear variables
     **solo por nombre**: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (o
     `..._ANON_KEY`), `NEXT_PUBLIC_SITE_URL`; nunca la llave de servicio; las `NEXT_PUBLIC_*` se fijan
     al compilar (cambiarlas exige volver a desplegar). `VERCEL_ENV` y `VERCEL_GIT_COMMIT_SHA` las pone Vercel.
  2. Vistas previas: sin variables de Supabase de producción (quedan en demo) o con protección de
     despliegues; decisión del dueño.
  3. Firewall: una regla por grupo de rutas públicas (bloque entre `<!-- rutas-publicas:inicio -->` y
     `<!-- rutas-publicas:fin -->`, una ruta por línea con formato fijo, para la prueba de qa). Sin
     umbrales: "captura el valor que te pasó el líder técnico".
  4. Modo de desafío: solo durante un ataque, y cómo apagarlo.
  5. Supabase: revisar los límites de Auth (inicio de sesión, correos de restablecer).
  6. Hobby vs Pro: lo que se cree que cambia, marcado **"No verificado: confírmalo en el panel"**, y
     que el uso comercial debe revisarse en los términos de Vercel.
  7. Después del primer despliegue: checklist de T-027.6.
- Decisión de caché anotada (no hay caché en HTML; ADR 007).
- Umbrales del firewall **solo** en el resumen al líder técnico (no en archivos).

**Terminado:** guía revisada a 390 px en el visor de GitHub; ningún umbral ni detalle explotable en el
repo; nota `entregas/T-027-seguridad.md`.

### T-027.3 · frontend · tiempo máximo de función

`export const maxDuration = 15;` en `src/app/layout.tsx` y en cada `route.ts` de `src/app`
(`api/health`, `cita/[token]/calendario`, `auth/callback`). Sin otros cambios.
**Terminado:** `tsc`, `lint`, `build`, `test:e2e` en verde; nota `entregas/T-027-frontend.md`.

### T-027.4 · qa · pruebas

| # | Prueba | Tipo |
|---|---|---|
| 1 | `pg_roles.rolconfig`: `anon` tiene `statement_timeout=3s`, `authenticated` `8s`; `service_role` y `postgres` sin `statement_timeout` | `test:db` |
| 2 | Las funciones de T-027.1 corren bajo `set local statement_timeout` del rol con el seed del arnés | `test:db` |
| 3 | Control: `pg_sleep` mayor al límite bajo ese `statement_timeout` falla con `57014` (la prueba 2 no es vacía) | `test:db` |
| 4 | Cada ruta del bloque `rutas-publicas` de la guía existe en `src/app` y empieza con algún `PUBLIC_PREFIXES` del middleware | unitaria |
| 5 | Si existe `vercel.json`: JSON válido, solo claves `$schema` y `regions`, una región; sin `headers`/`rewrites`/`redirects` | unitaria |
| 6 | `maxDuration` exportado en el layout raíz y en **todo** `route.ts` de `src/app`, entre 1 y 15 | unitaria (lee el código fuente) |

Mutaciones: quitar una línea de la migración; agregar `headers` a `vercel.json`; borrar `maxDuration` de
un `route.ts`; ruta inexistente en la guía. **Terminado:** `npm test` y `MEDICOS_REQUIRE_DB=1 npm run
test:db` en verde; CI sin cambios; nota `entregas/T-027-qa.md`.

### T-027.5 · seguridad · `vercel.json` (bloqueada por la región de Supabase)

`{ "$schema": "https://openapi.vercel.sh/vercel.json", "regions": ["<región>"] }`. La prueba 5 ya lo cubre.

### T-027.6 · seguridad con el dueño · panel y verificación (tras el primer despliegue)

El dueño activa las reglas con la guía. Se verifica: encabezados y CSP en producción (`curl -sI`),
`/api/health` en `live`, tiempo máximo visible en el panel de funciones, regla de frecuencia que responde
al pasarse (prueba manual desde una sola red, sin datos reales).

### T-027.7 · arquitecto · docs (después del commit)

ADR 007 a "aceptada"; `docs/arquitectura.md` (sección de seguridad) y `README.md` (migración, enlace a la guía).

## Pendiente / riesgos

- **Nada de Vercel está verificado.** Si el plan no tiene reglas de frecuencia, la capa 2 no existe y la
  inundación queda como riesgo aceptado (decisión del dueño).
- **API directa de Supabase:** el firewall de Vercel no la cubre; quedan los tiempos por rol y los límites
  de los ADR 003/004.
- **Falsos positivos por IP compartida** (CGNAT, Wi-Fi del consultorio): umbrales generosos y revisión tras
  el piloto.
- **Valores de fábrica de Supabase:** si el proyecto ya tuviera otros, la migración los sobrescribe (es lo
  buscado). Confirmar que `alter role` funciona en el SQL Editor de Supabase al aplicarla.
- `maxDuration` en el layout raíz: confirmar en el panel que Vercel lo respeta (T-027.6).

## Solicitudes a otros agentes

- `backend-supabase`: T-027.1. `frontend`: T-027.3. `qa`: T-027.4. `seguridad`: T-027.2, .5, .6.
- `revisor`: un commit para .1 a .4; vigilar que no entren umbrales ni detalles explotables al repo.

## Preguntas para el dueño del producto

1. **Plan de Vercel:** ¿Hobby o Pro? MedicOS cobrará a médicos: confirma en los términos de Vercel si
   Hobby permite uso comercial (creemos que no; **no verificado**). Confirma en el panel si tu plan
   permite reglas de límite de frecuencia en el firewall.
2. **Región de Supabase:** ¿en qué región está (o estará) el proyecto? Con eso fijamos la región de las
   funciones (T-027.5).
3. **Dominio:** ¿cuál será? Va en `NEXT_PUBLIC_SITE_URL`, en Supabase (URL de redirección) y en el aviso.
4. **Vistas previas:** ¿los despliegues de vista previa usan la demo (recomendado) o un proyecto de
   Supabase de pruebas? Nunca el de producción.
5. **¿Ya existe el proyecto de Supabase en producción?** Si sí, qué migraciones tiene aplicadas.
6. **Almacén compartido para límites por IP en código (Upstash, Vercel KV):** no lo recomendamos hoy
   (cuenta nueva); ¿de acuerdo?
7. **Aviso de privacidad:** el firewall de Vercel procesa la IP del visitante (nosotros no la guardamos).
   ¿Lo revisa tu abogado junto con `seguridad`?
