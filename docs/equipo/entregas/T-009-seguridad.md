# T-009.6 · Revisión de seguridad de la bitácora de acceso · seguridad

**Estado:** en revisión. Sin commit.
**Archivo cambiado:** `src/app/(public)/privacidad/page.tsx` (sección "¿Quién ha visto tus datos?").
**Revisé:** `supabase/migrations/20261207000000_access_log.sql`, la capa de datos (`types.ts`,
`repository.ts`, `supabase/source.ts`, `supabase/mappers.ts`, `mock/`), las tres páginas de detalle,
`(doctor)/error.tsx`, la pantalla Ajustes › Actividad y su convivencia con los encabezados de T-007.

Esto no es asesoría legal: lo que depende de interpretar la LFPDPPP va como pregunta al final.

## Veredicto

Aprobado **con un cambio requerido** en la migración (todavía no se aplica en ningún lado, así que
se corrige en el mismo archivo) y dos ajustes menores recomendados.

## Lo que está bien

- **Solo agregar:** ningún rol de la app ni `service_role` puede insertar, editar, borrar ni vaciar la
  tabla, ni usar su secuencia; `update` y `truncate` fallan también para el dueño, y borrar algo con
  menos de 5 años falla. Nadie fuera de las funciones del archivo fija `occurred_at`, así que no se
  puede adelantar el vencimiento de una línea. Límite conocido: el dueño de la tabla (administración de
  la base) puede desactivar triggers; es inherente a Postgres y queda fuera del alcance de la app.
- **RLS:** lectura solo del propio consultorio; `anon` sin acceso. Las funciones nuevas tienen
  `search_path = ''` y `revoke` explícito; `record_view` solo para `authenticated`, `purge_access_log`
  solo para `service_role`, las internas sin `execute` para la app.
- **Minimización:** solo ids, acción, origen, hora y nombres de columnas cambiadas. Sin valores, sin
  nombres, sin IP ni navegador. El mapper descarta líneas desconocidas sin escribir su contenido en el
  registro del servidor.
- **`record_view`:** no distingue entre fila ajena e inexistente (mismo resultado, sin error).
- **Origen por cláusula `SET`** en `book_appointment` y `cancel_booking`: correcta y mejor que el plan,
  porque el valor se restaura al salir de la función (también si falla). La app no puede fijar ese valor
  por su cuenta, y el `check` limita los valores posibles.
- **`booking_view` y `self_invoice_context`:** misma firma y mismo retorno; no exponen nada nuevo y
  registran solo si encontraron la fila. La app las llama por `POST`, así que pasar a `volatile` no la
  rompe.
- **Fallo cerrado:** si `recordView` falla, la página no se muestra y aparece `error.tsx` sin detalles
  del error (comprobado forzando el fallo en un build de producción).
- **Prefetch:** comprobado en Next 15.5 (código del servidor y prueba con build de producción): sin
  `loading.tsx`, la precarga de enlaces a ficha, cita y recibo solo pide la estructura de la ruta y
  **no ejecuta la página** ni `generateMetadata`. Recorrer pacientes, agenda, panel, finanzas y
  actividad (179 precargas) no produjo ninguna lectura; abrir una ficha produjo exactamente una.
  **Regla para el futuro:** agregar un `loading.tsx` en `(doctor)` o en la raíz, o activar PPR, cambia
  esto; en ese caso los enlaces a pantallas de detalle necesitan `prefetch={false}`.
- **CSP (T-007):** la pantalla nueva, la ficha, la cita, el recibo, `error.tsx` y el aviso cargan sin
  violaciones ni errores de consola.

## Cambios pedidos

| Severidad | Dueño | Cambio |
|---|---|---|
| Medio | `backend-supabase` | En `access_log_public_view` (y, por consistencia, en `record_view`), serializar por entidad la comprobación de duplicados con un candado de transacción antes del `exists`, para que la ventana de duplicados se cumpla también con peticiones simultáneas. Agregar una prueba en `test:db` con varias sesiones en paralelo. |
| Bajo | `frontend` | El título de la pestaña de la ficha y del detalle de cita lleva el nombre del paciente y se envía aunque `recordView` falle. Usar un título genérico ("Paciente", "Cita") en `generateMetadata`; además evita que el nombre quede en el historial del navegador. |
| Bajo | `backend-supabase` | `book_appointment`, `cancel_booking`, `booking_view` y `self_invoice_context` siguen con `search_path = public` (heredado). Ya califican todo con `public.`: pasarlas a `search_path = ''` en la misma migración. |
| Seguimiento | `backend-supabase` (T-002/T-023) | Límites de frecuencia para las rutas públicas con token: la bitácora no se puede podar antes de 5 años, así que el abuso de esas rutas pesa más que antes. |

## Aviso de privacidad

Nueva sección breve: se registra cuándo se consultan o modifican los datos y cuándo se usan los
enlaces de cita o factura; el registro no copia la información ni guarda la IP, no se puede editar y
se conserva `ACCESS_LOG_RETENTION_YEARS` años (sin cifra escrita a mano). Revisada en 390 px y
escritorio, sin scroll horizontal.

## Verificación

`npx tsc --noEmit` limpio · `npm run lint` limpio · `npm test` 310/310 ·
`MEDICOS_REQUIRE_DB=1 npm run test:db` 294/294 · `npm run build` correcto. Las sondas temporales
(registros en la fuente demo y una prueba de concurrencia) se borraron; no quedan en el repositorio.

## Preguntas para el dueño del producto (y su abogado)

1. **Plazo de 5 años frente a cancelación (ARCO):** si un paciente pide cancelar sus datos, la
   bitácora conserva su identificador interno (sin nombre) hasta que vence. ¿Basta con explicarlo en
   el aviso o hay que tratarlo como periodo de bloqueo?
2. **Responsable y encargado:** el aviso lo publica la plataforma, pero el responsable es el médico.
   ¿El texto del registro de accesos debe ir también en el aviso propio de cada médico?
