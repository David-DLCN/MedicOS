# T-010 · Revisión de seguridad de las pruebas punta a punta (T-010.5) · seguridad

**Veredicto:** aprobada con cambios (el cambio ya está hecho; queda una mejora menor para `qa`).

**Archivos revisados:** `e2e/fixtures.ts`, `e2e/csp.spec.ts`, `e2e/booking.spec.ts`, `playwright.config.ts`,
`.github/workflows/ci.yml`, `src/lib/data/mock/directory.ts` (T-010.6), `package.json`, `package-lock.json`,
`.gitignore`, `eslint.config.mjs`.
**Archivo cambiado:** `e2e/fixtures.ts` (lista permitida de la consola).

## Detector de CSP (`e2e/fixtures.ts`)
- Falla de verdad: escucha `securitypolicyviolation` por contexto (pestañas nuevas incluidas), mensajes de
  consola sobre la CSP de cualquier tipo, `pageerror` y `console.error`; comprueba al final de cada prueba.
  El canario demuestra que el evento llega y que `drain()` solo lo vacía en esa prueba.
- **Cambio hecho:** la excepción permitida aceptaba cualquier 404 de recurso, no solo el del favicon. Ahora
  exige además que la URL del recurso sea `/favicon.ico`. Un 404 de cualquier otro archivo hace fallar la prueba.
  Al agregar el favicon (`frontend`), se puede borrar la excepción.
- `csp.spec.ts`: comprueba nonce en `script-src`, `'strict-dynamic'`, ausencia de `'unsafe-eval'` y de
  `'unsafe-inline'` en scripts, `frame-ancestors 'none'`, nonce distinto entre dos peticiones y que cada
  `<script>` ejecutable lleve el nonce del encabezado. Correcto.
- **Mejora menor (para `qa`):** el plan pedía revisar el encabezado también en `/agendar` y en `/cita/…`; hoy solo
  se revisa en el directorio y en el perfil. Esas páginas sí pasan por el detector en `booking.spec.ts`, y la
  política sale del mismo middleware, así que el riesgo es bajo. Basta con leer el encabezado de la respuesta
  en el flujo feliz.

## Ids demo (`src/lib/data/mock/directory.ts`)
- La validación de `booking-input.ts` no cambió: sigue exigiendo uuid. Solo cambian los datos ficticios.
- La fuente Supabase no importa el directorio demo, y sus enlaces siguen exigiendo uuid, así que un enlace
  demo no se acepta en modo real. Sin efecto en producción.

## CI
- Permisos del flujo: `contents: read`; `persist-credentials: false`; sin secretos ni variables de Supabase en
  el job, por lo que la compilación y las pruebas corren en modo demo.
- `actions/upload-artifact` fijada por SHA (v4.6.2), 7 días, solo si algo falla. El reporte y los traces
  contienen únicamente páginas y datos ficticios de la demo.
- `@playwright/test` con versión exacta; el lockfile solo agrega paquetes del registro público de npm.
- `npm audit`: los avisos existentes (PostCSS dentro de Next, minimatch en herramientas de lint) son anteriores
  a esta tarea; Playwright no agrega ninguno.

## Repositorio público
Sin llaves, URLs privadas ni detalles explotables en los archivos nuevos.

## Cobertura que falta (versión del aviso, marca expirada, envío demasiado rápido, límites)
Es aceptable dejarla como tarea P2 **mientras solo exista la demo**: hoy está cubierta por pruebas unitarias y
de base de datos, y agregar un gancho en producto para provocarla en demo sería peor. Condición: la fase en vivo
con Supabase local debe estar hecha **antes de abrir la reserva pública con pacientes reales**, porque son los
controles contra abuso automatizado y el registro del consentimiento. Propongo marcarla como requisito de
lanzamiento en el tablero.

## Verificación
`npx tsc --noEmit`, `eslint e2e` y `npm run test:e2e -- --trace off`: 24 pasadas.

## Preguntas para el dueño del producto
Ninguna nueva. (No es asesoría legal.)
