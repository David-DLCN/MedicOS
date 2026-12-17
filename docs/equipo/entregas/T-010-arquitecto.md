# T-010 · Punta a punta de la reserva pública con Playwright · arquitecto

**Estado:** plan listo; implementa `qa`. Sin ADR: todo es reversible y no toca producto.

## 1. Modo: demo
- La reserva demo **no guarda nada** (`demo-token.ts`: el enlace lleva los datos en base64url) y
  `getNow()` = `DEMO_NOW` fijo; el widget recibe `now` del servidor. Sin estado: las pruebas son
  deterministas sin reiniciar el servidor ni limpiar datos. `workers: 1` en CI de todos modos (pocos casos).
- Supabase local exigiría Docker y la pila completa (PostgREST, auth) en CI; no cabe en esta tarea.
- El navegador usa `locale: "es-MX"` y `timezoneId: "America/Monterrey"` (no influye hoy; evita sorpresas).
- Protección: la prueba feliz exige el aviso "Es una demostración" en `/cita/...`; si alguien compila con
  variables de Supabase en `.env.local`, la prueba falla en vez de reservar en vivo.

## 2. Servidor: producción (`next build` + `next start`)
- CSP real sin `'unsafe-eval'` ni websockets (las violaciones que importan solo aparecen así).
- `webServer: { command: "npm run start -- -p 3100", url: "http://localhost:3100/api/health",
  reuseExistingServer: !process.env.CI, timeout: 60_000 }`. Puerto 3100 para no chocar con `next dev`.
- Script `"test:e2e": "next build && playwright test"`. En CI se reutiliza el build del paso anterior
  (`npx playwright test` directo).

## 3. Casos (`e2e/booking.spec.ts`), selectores por rol y etiqueta
1. **Flujo feliz:** `/medicos` → enlace del médico ficticio → perfil (`h1`) → tipo por defecto, primer
   día abierto (ya elegido), primer horario → "Continuar · …" → `/agendar` → `getByLabel` en Nombre(s),
   Apellidos, Fecha de nacimiento, Celular, Correo → casilla del aviso → "Confirmar cita" → URL
   `/cita/demo-…?nueva=1`, título "¡Listo, …!" y aviso de demo → abrir el mismo enlace sin `?nueva=1`
   ("Tu cita, …") → `GET …/calendario` responde 200 con `text/calendar`.
2. **Campo trampa lleno:** `input[name=BOOKING_HONEYPOT_FIELD]` (importar la constante de
   `src/features/booking/form-fields.ts`, archivo puro) con `fill(…, { force: true })` → alerta con
   `BOOKING_GENERIC_ERROR`; la URL no cambia.
3. **Datos inválidos** (tabla): nombre con dígitos, celular que empieza con 0 y 10 dígitos iguales, correo
   sin punto en el dominio → "Revisa los datos marcados.", `aria-invalid="true"` en el campo, el foco va al
   primero inválido y lo escrito se conserva. Textos esperados importados del dominio, no copiados.
4. **Casilla sin marcar** → "Necesitamos tu autorización para agendar."
5. **Versión del aviso desactualizada: no se puede provocar en demo, y no se agrega gancho.** La versión
   no viaja en el formulario (ADR 005 §5: la action manda la constante del servidor) y la demo no la
   valida; alterar el DOM no tiene efecto. Simular la respuesta de la server action (formato RSC) es
   frágil; una variable de prueba en producto sería una puerta en un repo público. Igual con
   `form_expired`, `too_fast` y `rate_limited` (la demo no revisa la marca ni limita; T-026).
   Cobertura actual: `tests/lib/booking-errors.test.ts` (texto y botón) y `tests/db/privacy-consents`.
   Pendiente: fase en vivo con Supabase local (tarea nueva propuesta abajo).
6. **Móvil:** el flujo feliz corre también en un proyecto de 390 px y comprueba que no hay scroll
   horizontal (`scrollWidth <= clientWidth`).

## 4. Detección de CSP (`e2e/fixtures.ts`, fixture automática)
- Por **contexto** (cubre la pestaña nueva del aviso de privacidad): `context.exposeBinding("__csp", …)` +
  `context.addInitScript` que escucha `securitypolicyviolation` en `document` (captura) y reporta
  directiva, URI bloqueada y archivo de origen.
- `context.on("console")`: todo mensaje que mencione `Content Security Policy`; `page.on("pageerror")`;
  otros `console.error` también fallan, con una lista permitida mínima y explícita (404 de `favicon.ico`
  si sigue existiendo).
- Tras `use()`, `expect(violaciones).toEqual([])`: la prueba falla con el detalle.
- `e2e/csp.spec.ts`: (a) en perfil, `/agendar` y `/cita/…` el encabezado trae `'nonce-…'` y
  `'strict-dynamic'`, sin `'unsafe-eval'`; el nonce cambia entre dos peticiones; los `<script>` ejecutables
  tienen `script.nonce` igual al del encabezado. (b) **Canario:** insertar una imagen de
  `https://example.invalid/` y comprobar que el detector la registra (si el detector se rompe, esto falla).

## 5. Archivos y configuración
- Nuevos: `playwright.config.ts` (proyectos `escritorio` y `movil-390`, Chromium; `retries: 0`;
  `trace: "retain-on-failure"`; `forbidOnly: !!process.env.CI`), `e2e/fixtures.ts`, `e2e/booking.spec.ts`,
  `e2e/csp.spec.ts`.
- `package.json`: `@playwright/test` en devDependencies con versión fija; script `test:e2e`. Instalar con
  npm 11 (nota de T-004).
- `.gitignore`: `/test-results/`, `/playwright-report/`, `/blob-report/`. `eslint.config.mjs`: ignorar
  esas carpetas. Vitest ya solo incluye `tests/**`: sin cambios. `tsconfig` ya incluye `**/*.ts`: los
  archivos de `e2e/` se revisan con `tsc` (bien; sin `any`).

## 6. CI: paso en el job existente, después de "Build"
- `npx playwright install --with-deps chromium` y `npx playwright test` (reutiliza `.next`; ahorra otro
  `npm ci` y otro build). Costo estimado: ~1.5 min de instalación + < 1 min de pruebas; cabe en los 20 min.
- Caché de `~/.cache/ms-playwright` con llave de la versión de Playwright: opcional (las dependencias del
  sistema se instalan igual). Si falla, subir `playwright-report/` como artefacto (acción fijada por SHA,
  como las demás). Solo hay datos ficticios.
- Criterio: obligatorio desde el primer día; si en 10 corridas seguidas hay un fallo no reproducible, se
  investiga, no se agregan reintentos (una violación de CSP no es intermitente).

## 7. Subtareas
| ID | Qué | Dueño | Depende |
|---|---|---|---|
| T-010.1 | Dependencia, config, fixture CSP, `csp.spec.ts` con canario | qa | — |
| T-010.2 | `booking.spec.ts` (casos 1-4 y móvil) | qa | T-010.1 |
| T-010.3 | Solo si los horarios no se pueden ubicar por rol: agrupar los botones de hora en `role="group"` con nombre accesible ("Horarios disponibles"). Nada de `data-testid` | frontend | T-010.2 |
| T-010.4 | Paso en `ci.yml` (y artefacto en fallo) | qa | T-010.2 |
| T-010.5 | Revisión (`seguridad`: fixture CSP; `revisor`) y README "Pruebas" | seguridad, revisor, arquitecto | T-010.4 |

Propuesta de tarea nueva (P2, no se agrega aún): punta a punta **en vivo** con Supabase local
(`notice_version_invalid` retirando la versión en la base de prueba, `form_expired`, `too_fast`,
`rate_limited`, cancelación real).

**Terminado:** `npm run test:e2e` en verde en local y CI; el canario demuestra que el detector funciona;
quitar el nonce de un script (prueba manual, sin commit) hace fallar la suite; `tsc`, `lint`, `test` y
`build` en verde; sin cambios en `src/` salvo T-010.3 si hace falta.
