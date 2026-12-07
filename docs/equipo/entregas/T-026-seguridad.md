# T-026.5 · Revisión de seguridad de los límites de frecuencia en enlaces públicos · seguridad

**Estado:** hecha (en revisión). Aprobado con ajustes menores. Sin commit.
**Archivos cambiados:** esta nota, `docs/equipo/TABLERO.md` (T-026.5 en revisión).
**Revisé:** `git diff main` de la rama `claude/t011-t026` (T-026 y T-011): migración
`20261208000000_link_rate_limit.sql` contra `20261207000000_access_log.sql`, capa de datos
(`types.ts`, `repository.ts`, `supabase/source.ts`, `supabase/rate-limit.ts`, `mock/source.ts`),
`features/booking/actions.ts`, las tres rutas con token, `link-paused.tsx`, pruebas nuevas, ADR 003,
notas de T-026, `README.md`, `docs/arquitectura.md` y la nota de T-011.

## Qué confirmé

- **Permisos:** la tabla de contadores tiene RLS sin políticas y ningún permiso para `anon` ni
  `authenticated`; `service_role` sin escritura. Las dos funciones nuevas son `security definer`,
  `search_path = ''` y sin `execute` para la app. Las tres funciones públicas conservan firma,
  retorno, `security definer`, `search_path = ''`, permisos y candados de la versión anterior
  (`cancel_booking` conserva su origen de bitácora).
- **Atomicidad:** un solo `insert … on conflict do update`; las pruebas de concurrencia real
  confirman que nunca pasan más de 30 por ventana.
- **Solo tokens existentes:** el límite se toma después de encontrar la fila; tokens inventados y
  cobros no pagados no escriben nada.
- **Al exceder:** la función falla y se revierte todo (sin lectura en la bitácora, sin cancelación,
  sin incremento). Espera acotada a 1–600 s en la base y otra vez en la app.
- **Orden de candados:** sin ciclos entre la vista, la cancelación y la bitácora.
- **Purga perezosa:** por lotes, con índice y `skip locked`; no espera filas en uso ni genera picos
  relevantes.
- **Existencia del token:** el aviso "pausado" no revela nada que la página no revele ya; un token
  inventado sigue dando 404. El aviso no muestra datos del médico, del paciente ni de la cita.
- **Respuestas:** el `.ics` responde 429 con `Retry-After` y `no-store`; las páginas conservan
  `noindex`. `next.config.ts` y `src/middleware.ts` sin cambios (CSP de T-007 intacta).
- **Datos personales:** la tabla guarda un id interno, una hora y un contador, sin IP; vive como
  máximo unos días. Ventana de duplicados de 60 min en los enlaces: aceptable desde seguridad.
- **Documentación (T-011):** sin secretos, llaves, URLs privadas ni detalles explotables; las
  variables de entorno se nombran sin valores.

## Ajustes pedidos (no bloquean el commit)

- `backend-supabase`: en `cancelBooking`, validar el token con la misma expresión estricta de uuid
  que usa `supabase/source.ts` (hoy usa una más laxa y un valor mal formado llega a la base y se
  escribe en el log del servidor).
- `backend-supabase` (opcional, bajo): que la cancelación tenga un cupo propio y no dependa del
  cupo de lectura del enlace, para que el paciente siempre pueda cancelar en línea.
- `revisor`: toda función pública futura que llame a `link_rate_limit_take` debe **fallar** (no
  regresar) al exceder, para que el contador y los efectos se reviertan.

## Tareas propuestas (no implementadas)

- Protección en el borde de la plataforma para tráfico masivo (tokens inventados y peticiones en
  paralelo): depende de la respuesta del dueño del producto sobre el proveedor y plan.
- T-002 (reserva pública) sigue siendo la entrada abierta más importante: debe reutilizar
  `link_rate_limit` con su propio alcance además de verificación del teléfono.

## Cómo lo verifiqué

- `npx tsc --noEmit`: sin errores. `npm run lint`: sin errores. `npm test`: 318 de 318.
- `MEDICOS_REQUIRE_DB=1 npm run test:db`: 333 de 333. `npm run build`: correcto.
- `npm audit --omit=dev`: solo el aviso conocido de PostCSS dentro de Next (registrado en T-001);
  esta rama no cambia dependencias.

## Preguntas para el dueño del producto (no es asesoría legal)

- ¿El aviso de privacidad debe mencionar los registros técnicos de seguridad (contadores sin IP,
  de vida corta)? A mi juicio no hace falta, pero es interpretación: confirmarlo con su abogado.
- Siguen abiertas las del plan: proveedor y plan de producción (protección en el borde), bitácora
  de enlaces a una lectura por hora y no usar límite por IP.
