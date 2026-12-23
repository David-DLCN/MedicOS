# T-033 · Cierre del líder técnico (2026-12-23)

## Resultado

- **Reserva en vivo probada de punta a punta** contra una pila local y desechable: Postgres 16
  temporal con las 13 migraciones, PostgREST v12.2.3 (sha256 fijado) y un proxy Node que imita
  `/rest/v1` y `/auth/v1`. La app corre en modo Supabase (`next build` + `start`).
  `npm run test:e2e:live`: **10/10** (escritorio y 390 px en el camino feliz), unos 50 s de pruebas.
- **Prueba unitaria** `tests/lib/demo-directory-ids.test.ts`: ids demo del directorio son uuid únicos.
- **Defecto encontrado y corregido (frontend):** tras un envío con error, React 19 reiniciaba el
  formulario y desmarcaba la casilla del aviso de privacidad (y listas controladas) aunque el estado
  siguiera marcado. Arreglo: `src/components/ui/submit-without-reset.ts`, en 6 formularios.
- **Sin migración nueva.** Nadie se conectó a la base de producción; el dueño no tiene nada que aplicar.

## Decisiones (reversibles)

- Sin Docker en el entorno: Postgres temporal del arnés de `test:db` + PostgREST descargado de
  GitHub, en vez de `supabase start`. Reproduce el comportamiento de Supabase para estas rutas
  (backend-supabase); la única diferencia es que el proxy no valida `apikey`.
- Los casos se fuerzan por SQL como dueño sobre la base temporal (el reloj del navegador no sirve:
  la marca y los límites usan el reloj de la base). Sin ganchos de prueba en el producto.
- CI: job aparte `en-vivo`, en paralelo con `verificar` (necesita su propio build y Chromium).
  Compara el sha256 fijado con el que publica GitHub (segunda fuente; desde este entorno no se pudo
  consultar esa API).
- `submitWithoutReset` se aplicó a los 6 formularios con el mismo patrón, no solo al de reserva.

## Fuera de la prueba en vivo

- La sesión del médico (Auth/GoTrue) no se levanta en local: el panel en vivo sigue sin cubrir.
- Los otros 5 formularios con `submitWithoutReset` no se probaron a mano en navegador (el e2e demo
  cubre la revocación). Conviene una prueba manual de perfil y página web.
- Datos de cada prueba no se borran (la base es nueva en cada corrida); `--repeat-each` no aplica.

## Pregunta para el dueño (legal, no se decide aquí)

- Si cambia el texto del aviso de privacidad mientras el paciente llena el formulario, tras
  "Actualizar y reintentar" la casilla sigue marcada (ya pasaba antes). ¿Debe volver a marcarla?

## Después del commit

- CI de 8e5f208: `verificar` y `en-vivo` en verde (en vivo 10/10, 0 peticiones a `/auth/v1`).
- GitHub **no publica** el resumen sha256 del archivo de PostgREST v12.2.3 (release anterior a esa
  función): el paso avisa y la segunda fuente queda **pendiente**. Opciones: comprobarlo a mano con
  otra fuente de confianza, o subir a una versión de PostgREST cuyo release sí lo publique.
- No se pudo borrar la rama remota `claude/qa-t033` (GitHub lo rechazó desde este entorno).
