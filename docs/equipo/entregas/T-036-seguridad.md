# T-036.4 · Citas, cobros y facturas con el criterio de `patients` · seguridad

**Estado:** hecha. **Veredicto final: aprobada** (tras la re-revisión; ver al final). La primera
pasada fue "aprobada con cambios": un medio y dos bajos, ya aplicados por backend-supabase.
**Archivos cambiados:** solo esta nota. No toqué código. Sin commit.

> Este documento no es asesoría legal. Lo que depende de interpretar la LFPDPPP, la NOM-004 o las
> reglas fiscales queda como pregunta para el dueño del producto y su abogado.

**Qué revisé:** `T-036-arquitecto.md`, `-backend-supabase.md`, `-frontend.md`, `-qa.md`; la migración
`20261215000000_sample_data_and_record_permissions.sql` frente a `20261115`, `20261201`, `20261207`,
`20261213` y `20261214`; `sample-data.ts`, `sample-rows.ts`, `scripts/live-stack.mjs`,
`e2e/live/sample-data.spec.ts` y `playwright.live.config.ts`.
**Cómo lo verifiqué:** lectura de SQL y código; `npm run test:db` 1006 en verde; consulta local (no
agregada al repositorio) de privilegios de tabla, de columna y de funciones sobre la base temporal
con todas las migraciones; `npm audit --omit=dev`. Nada contra producción.

## Lo que cumple

- **`load_sample_data`:** `security definer`, `search_path = ''`, nombres calificados; médico siempre
  de `current_doctor_id()`, nunca de la entrada; ids, `doctor_id`, paciente de cobros y facturas y
  tokens los pone la base. `execute` solo para `authenticated` (comprobado en el catálogo).
- **Candado y consultorio vacío:** mismo candado por médico que `create_patient` y la reserva
  pública; `sample_not_empty` revisa las cuatro tablas dentro del candado.
- **Todo o nada y errores genéricos:** validación completa antes de escribir, comprobación final de
  conteos, bloque interno que reduce cualquier falla a `invalid_sample`. La app no reenvía mensajes
  de la base. Un tiempo agotado no se convierte en `invalid_sample` (no lo atrapa `others`).
- **Marcas del juego ficticio:** celular de la central `0000`, correos vacíos o de `example.com`,
  RFC receptor con prefijo demo, folio externo nulo o con forma demo. Sin columnas `unique` en
  esos campos que pudieran servir para saber qué existe en otro consultorio.
- **Origen de la bitácora:** `set_config(..., true)` al entrar y restauración antes de la única
  salida; nada de `set medicos.*` en la cabecera. Cubierto por `access-origin` y la mutación M12.
- **Insert y update:** sin política ni privilegio de `insert` en citas, cobros y facturas; `update`
  solo por columna. Fuera quedan ids, médico, paciente, referencias, `channel`,
  `external_booking_id`, `booking_token`, `invoice_token`, moneda y fechas de alta (comprobado en
  el catálogo; M10 lo cubre). Facturas sin columnas editables.
- **`current_doctor_id()`:** misma firma y cuerpo, `search_path = ''`, permisos reafirmados.
- **Datos existentes:** la migración solo toca políticas, privilegios y funciones; la prueba de
  actualización compara el contenido de las filas antes y después y la reserva y la autofactura
  siguen funcionando. Si fallara a la mitad, las tablas quedan cerradas, no abiertas.
- **Pila en vivo:** la sesión `authenticated` de prueba se firma con un secreto aleatorio por
  corrida, caduca en 2 h, va solo al proceso de Playwright (no al build de Next) y no sirve fuera
  de esa pila. El script sigue abortando con `.env` o variables de Supabase que apunten a otro host.

## Hallazgos

### Medio

**M1. Privilegios de tabla sobrantes en `patients`, `appointments`, `transactions` e `invoices`.**
`anon` y `authenticated` conservan privilegios por defecto que la app no usa y que no pasan por las
políticas ni por los triggers de la bitácora. No es alcanzable por la API de datos, pero contradice
la regla "las filas solo las tocan las políticas o funciones `definer`" y el criterio ya aplicado en
`doctors` y `clinics` (20261206).
**Arreglo (backend-supabase, en esta misma migración, que aún no se aplica):**
`revoke truncate, references, trigger on public.patients, public.appointments, public.transactions,
public.invoices from public, anon, authenticated;` y `revoke select, delete` en las cuatro a `anon`
(ninguna política es para `anon`). Agregar el caso a `column-permissions` o `rls` (privilegios de
tabla esperados por rol) y, si qa quiere, una mutación que lo quite.

### Bajo

**B1. Aplicación manual en una sola transacción.** Al aplicar en producción, envolver el archivo en
`begin; … commit;` (o confirmar que la herramienta lo hace) para que no quede a medias. Lo peor a
medias es una interrupción del panel, no una fuga. Agregar la línea al paso 2 de despliegue.

**B2. Candado de host en `e2e/live/sample-data.spec.ts`.** La prueba confía en la URL que recibe por
entorno. Comprobar que su host sea local (`127.0.0.1`, `localhost` o `[::1]`) antes de enviar nada,
igual que hace `live-stack.mjs`.

### Informativo (sin cambio pedido)

- Las trazas de Playwright en fallas guardan cabeceras con la sesión de prueba; `test-results/` está
  ignorado y esa sesión no vale fuera de la corrida.
- `npm audit`: sigue el aviso conocido de PostCSS dentro de Next (ya en T-030/T-035); este cambio no
  toca dependencias.
- Un médico puede cargar ejemplos, borrarlos y repetir; cada vuelta deja ~3 500 líneas de bitácora
  que no se pueden borrar antes de su plazo. Ya era posible antes y ahora está acotado por los topes
  y el tiempo del rol. Si el uso real lo pide, un límite de cargas por médico.
- Cuando exista timbrado o cancelación con PAC, excluir las facturas de ejemplo (RFC demo).

## Preguntas para el dueño del producto (con su abogado)

1. **Borrado de facturas.** El médico sigue pudiendo borrar facturas (y, en cascada, cobros y citas
   al borrar una ficha). ¿Qué plazo de conservación aplica a los CFDI y a los registros de cobro, y
   debe impedirse el borrado de facturas reales mientras corre?
2. **Ejemplos y datos reales.** Sigue abierta la de T-034: ¿una cuenta con ejemplos debe borrarlos
   antes de registrar pacientes reales?
3. **Ventana de despliegue.** ¿Cuándo se aplica la migración en producción? Debe ir justo antes de
   la app nueva, en el mismo despliegue.

## Solicitudes a otros agentes

- **backend-supabase:** M1 y B1 (migración, nota de despliegue y prueba de privilegios).
- **qa:** B2 y, tras M1, la prueba o mutación de privilegios de tabla.

## Re-revisión (tras "Cambios tras seguridad" de backend-supabase)

- **M1, cerrado.** La migración quita `truncate`, `references` y `trigger` de las cuatro tablas a
  `public`, `anon` y `authenticated`, y `select` y `delete` a `public` y `anon`. En el catálogo de
  la base temporal: `anon` sin privilegios de tabla; `authenticated` solo `select` y `delete`, más
  el `update` por columna ya revisado. Todas las funciones de `public` que `anon` puede ejecutar y
  que tocan estas tablas son `definer` (reserva, enlace de cita, cancelación, autofactura,
  directorio), así que los caminos de visitantes no dependen de los privilegios quitados. Lo fijan
  pruebas nuevas en `column-permissions` y `rls`.
- **B1, cerrado.** El paso de despliegue pide aplicar el archivo dentro de una transacción.
- **B2, cerrado.** La prueba en vivo se detiene si la URL de la API no es local.
- **Verificación:** `npm run test:db`, 1011 pruebas en verde; consulta local del catálogo (no
  agregada al repositorio). Nada contra producción.

Las preguntas para el dueño siguen abiertas; no bloquean esta tarea.
