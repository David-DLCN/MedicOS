# T-033 · Reserva en vivo de punta a punta (Supabase local) · arquitecto

**Estado:** plan listo; implementa `qa`, revisan `backend-supabase` (arnés y datos) y `seguridad`. Sin ADR:
solo pruebas y CI, nada de `src/` ni `supabase/` (sin migración nueva salvo defecto; si aparece uno:
`20261215000000_*`, migración y código en el mismo commit, orden en la nota de quien lo arregle).

## 1. Pila local (desechable, nunca producción)
- `scripts/live-stack.mjs` (Node, sin dependencias nuevas) orquesta y apaga todo al salir (también con error o Ctrl+C):
  1. **Postgres temporal:** extraer de `tests/db/global-setup.ts` a `tests/db/pg-temp.ts`
     (`startTempPostgres({ seeds }) → { conn, stop }`); `global-setup.ts` pasa a usarlo sin cambiar conducta.
     Carga stub + 13 migraciones + `tests/db/seed.sql` + `e2e/live/seed.sql`.
  2. `e2e/live/seed.sql` (ficticio): rol `authenticator` (login, noinherit, con `anon` y `authenticated`),
     horarios de atención todos los días para los médicos de prueba publicados, tipos de consulta de 30 min.
     No se toca `supabase-stub.sql` (lo usa `test:db`).
  3. **PostgREST v12.2.3** linux-static-x64: descarga a caché propia, **sha256 fijado en el script**; si no
     coincide, aborta sin ejecutar. Escucha solo en 127.0.0.1, entra por el socket local como `authenticator`.
  4. **Secreto JWT y clave anon generados en cada corrida** (aleatorios, HS256, `role: anon`); nunca se escriben a disco ni al log.
  5. **Proxy Node** en `127.0.0.1:54321`: `/rest/v1/*` → PostgREST (quita el prefijo); `/auth/v1/settings` → 200 `{}`
     (lo pide `/api/health`); resto de `/auth/v1/*` → 401 JSON y se cuenta. Cualquier otra ruta → 404.
  6. `next build` + `next start -p 3200` con `NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321` y la clave anon.
     El build es por corrida (la clave va incrustada) y **sobrescribe `.next`**: documentarlo.
  7. `playwright test -c playwright.live.config.ts`; código de salida = el de Playwright.
- **Candados contra producción:** el script aborta si existe `.env.local`/`.env*.local` (Next los leería) o si
  alguna variable `SUPABASE_*` del entorno apunta a otro host; fuerza las variables en los procesos hijos.
  Antes de las pruebas, `GET /api/health` debe decir `mode: "live"` y host `127.0.0.1`. Las pruebas llegan a
  la base solo por la conexión local que el script les pasa (variable de entorno con el socket temporal).
- Confirmar al implementar que `auth.getUser()` sin cookie no va a la red: el contador del proxy debe quedar
  en 0 llamadas a `/auth/v1/user` (si no es 0, no es fallo; se anota).

## 2. Playwright
- `playwright.live.config.ts`: `testDir: e2e/live`, puerto 3200, `workers: 1`, `fullyParallel: false`,
  `retries: 0`, mismos proyectos y `locale`/`timezoneId`; reutiliza `e2e/fixtures.ts` (detector de CSP).
- `playwright.config.ts` (demo): `testIgnore: "live/**"`.
- `e2e/live/db.ts`: cliente `pg` como dueño para preparar y limpiar escenarios (solo la base temporal).
- Cada prueba usa un celular ficticio único y un horario distinto; lo global que cambie se restaura en `finally`.
- El reloj del navegador (`page.clock`) **no sirve**: marca y límites usan `now()` de la base. Se decide así:

| Caso | Cómo se provoca (sin ganchos en producto) | Se espera |
|---|---|---|
| Feliz | Directorio → perfil → horario → datos → esperar 3,5 s → Confirmar | `/cita/<uuid>?nueva=1`, **sin** aviso de demo; reabrir; `.ics` 200; fila en `appointments` y `privacy_consents` |
| Aviso desactualizado | Dueño marca retirada la versión vigente antes de enviar | mensaje `notice_version_invalid` y botón; restaurar versión → "Actualizar y reintentar" → enviar → cita |
| Marca expirada | Dueño rota el secreto de la marca con la página abierta (ADR 004 §1) | `form_expired` y botón; "Actualizar y reintentar" trae marca nueva → esperar → cita |
| Marca vencida por tiempo | Dueño firma una marca de hace 13 h y se pone en el campo oculto | `form_expired` |
| Demasiado rápido | Dueño firma una marca de "ahora" y se envía de inmediato | `too_fast`; esperar 3,5 s y volver a confirmar → cita |
| Límite del médico | Dueño deja el contador `booking_doctor` en el umbral | texto `rate_limited`, sin segundos; nada insertado |
| Límite del enlace | Dueño deja el contador `booking_link` de la cita en el umbral | página "pausada" sin datos; `.ics` 429 con `Retry-After` |
| Topes por contacto (si es barato) | 3 citas pendientes del mismo celular creadas por SQL | texto genérico compartido |

- Textos esperados importados de `booking-errors.ts`/dominio. Umbrales leídos de `BOOKING_LIMITS`, nunca copiados.

## 3. Prueba unitaria
`tests/lib/demo-directory-ids.test.ts`: todo id de `DEMO_DIRECTORY` (médicos y tipos de consulta) cumple
`isUuid` y no se repite en todo el directorio. Corre en `npm test`.

## 4. Scripts y CI
- `package.json`: `"test:e2e:live": "node scripts/live-stack.mjs"`. README, sección Pruebas: requisitos
  (Postgres 16, `xz`, Chromium de Playwright) y que reescribe `.next`.
- **CI: job aparte `en-vivo`** en `ci.yml` (en paralelo a `verificar`, sin `needs`): `npm ci` + instalar Chromium +
  build propio superan 3 min y no debe pisar el `.next` del job demo. `timeout-minutes: 15`, `contents: read`,
  sin secretos, `MEDICOS_REQUIRE_DB=1`; reporte en fallo con la misma acción fijada por SHA. Obligatorio
  desde el inicio (como T-010): un fallo intermitente se investiga, no se reintenta.

## 5. Subtareas
| ID | Qué | Dueño | Depende |
|---|---|---|---|
| T-033.1 | `pg-temp.ts`, `live-stack.mjs`, `e2e/live/seed.sql`, configs, `test:e2e:live` | qa | — |
| T-033.2 | Prueba unitaria de ids demo | qa | — |
| T-033.3 | `e2e/live/*.spec.ts` (tabla §2) | qa | T-033.1 |
| T-033.4 | Revisión del arnés, rol `authenticator` y datos ficticios | backend-supabase | T-033.1 |
| T-033.5 | Job `en-vivo` en CI y README | qa | T-033.3 |
| T-033.6 | Revisión de seguridad (candados, descarga fijada, nada explotable en la nota) | seguridad | T-033.4, T-033.5 |

**Terminado:** `npm run test:e2e:live` en verde en local 3 veces seguidas y en CI; `npm run test:db` y
`test:e2e` siguen igual; sabotaje manual (sin commit) de la validación de la versión del aviso o de la marca hace
fallar su caso; `tsc`, `lint`, `test`, `build` en verde; `git diff src/ supabase/` vacío.

## Riesgos
- Que PostgREST/proxy difieran de Supabase real (formato de error, cabeceras): se compara el mensaje que ve la
  app, no la respuesta HTTP cruda. La sesión del médico (GoTrue) queda **fuera**: pendiente, sin vía barata.
- Esperas reales de 3 s: ~10 casos × 2 proyectos ≈ 1–2 min. Si molesta, el caso móvil solo corre el feliz.
- Rotar el secreto afecta a todo el arnés: va en su propio caso, con las marcas siguientes pedidas de nuevo.
- Puerto 54321 ocupado en local: el script falla con mensaje claro (no busca otro: va incrustado en el build).

## Preguntas abiertas
Ninguna para el dueño (sin cuentas ni pagos). Para `backend-supabase`: confirmar que retirar y restaurar la
versión vigente por SQL no choca con un `check` o disparador de `privacy_notice_versions`.
