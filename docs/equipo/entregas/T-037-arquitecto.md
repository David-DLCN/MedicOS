# T-037 · Plan del arquitecto: revisión de 1407ecc (origen de la bitácora) y T-027.5

**Alcance.** Revisar el cambio de `set medicos.access_origin` (cláusula de la función) a
`set_config(..., true)` + restauración de `v_prev_origin` en 20261207–20261213, sin reescribir
migraciones aplicadas (producción tiene hasta 20261214). Corrección, solo si hay hallazgo, en
`supabase/migrations/20261215000000_<nombre>.sql`. Pruebas solo con `npm run test:db`.

**Lo que ya se ve en el código (a confirmar por seguridad).** Único lector: `access_log_write`
(20261207, redefinido en 20261210), solo para la columna `origin` con `nullif(..., '')`. Ninguna
migración conserva un `set <parámetro propio>` en la cabecera. Única función con `exception`:
`load_sample_patients`, que relanza (la transacción se revierte). Comentario viejo en 20261207
(~l. 298) y ADR 006 / planes T-002, T-003, T-031, T-032, T-034 aún describen la cláusula `SET`.

## 1. Lista de verificación (seguridad)

1. **Todas las salidas restauran**: cada `return` (incluidos los tempranos: `not_found`,
   `already_cancelled`, `too_late`, duplicado de `create_patient`, `privacy_consent_revoke` sin
   cambio) va precedido de la restauración, en la versión **vigente** de cada función
   (`book_appointment` 20261210, `cancel_booking` 20261208, `create_patient` y
   `load_sample_patients` 20261213, `privacy_consent_revoke` 20261212). `return query` sin
   restauración posterior cuenta como salida sin restaurar.
2. **Un error no deja la etiqueta pegada**: con `is_local = true` el valor vive en la
   transacción y se revierte al deshacer una subtransacción (savepoint o bloque `exception` del
   llamador). Confirmar que ningún bloque `exception` dentro de las funciones captura el error y
   continúa con la etiqueta puesta.
3. **Sin valor previo**: `v_prev_origin` es NULL si el parámetro nunca se definió; verificar que
   `set_config(..., NULL, true)` no falla y deja un valor que el trigger trata como "sin origen".
4. **Origen correcto por camino**: reserva pública → `public_booking`; enlace de cita →
   `booking_link`; app (`create_patient`, `privacy_consent_revoke`) → `app`; datos de ejemplo
   (`load_sample_patients`) → `app`. Cambios directos por RLS del panel → el valor por omisión
   del trigger. También con un valor distinto ya puesto en la sesión antes de llamar.
5. **Ninguna decisión de seguridad** (permiso, RLS, límite, consentimiento) depende del valor;
   es solo una etiqueta. Confirmar que un cliente de la API no puede alterarlo de forma útil.
6. **Ningún otro `SET` de parámetros propios** en funciones (catálogo y migraciones).

## 2. Pruebas nuevas

| ID | Dónde | Qué |
|---|---|---|
| R1 | `tests/db/access-origin.db.test.ts` | Ninguna función de `public` tiene `medicos.*` en `proconfig` (falla si vuelve la cláusula) |
| R2 | `tests/deploy/migrations-origin.test.ts` (corre en `npm test`, sin Postgres; comprobar que la config por omisión lo incluye) | Escaneo de `supabase/migrations/*.sql`: sin `set medicos.` en cabeceras; en cada función que llama `set_config('medicos.access_origin'`, cada `return` va precedido de la restauración |
| C1 | `tests/db/access-origin.db.test.ts` | Tras cada RPC, en cada salida (normal y temprana), `current_setting` vuelve al previo: sin valor, `''` y otro origen |
| C2 | idem | RPC que falla dentro de un savepoint, `rollback to savepoint`: el valor es el de antes |
| C3 | idem | Origen en bitácora por camino (punto 1.4), con y sin valor previo en la sesión |

Las 4 pruebas cambiadas en 1407ecc (que buscan el texto `set_config` en `prosrc`) se quedan, pero
el comportamiento lo cubren C1–C3. Mutación ligera (qa): quitar una restauración, quitar el
`set_config` de entrada, volver a poner la cláusula `SET` → al menos una prueba falla en cada caso.

## 3. Reparto y orden

1. **T-037.1 seguridad**: revisión con la lista de arriba; nota `T-037-seguridad.md` (hallazgos
   sin detalle explotable: el repo es público).
2. **T-037.2 backend-supabase**: R1, C1–C3 en `tests/db`; migración 20261215 **solo si** 037.1
   encuentra algo (redefinir la función afectada con el mismo patrón, sin cambiar firmas ni grants).
3. **T-037.3 qa**: R2, revisar C1–C3 y la mutación ligera. Puede ir en paralelo con 037.2.
4. **T-027.5 seguridad** (independiente): `vercel.json` = `{"regions": ["iad1"]}` y nada más;
   pasa `tests/deploy/edge-protection.test.ts`; en `docs/despliegue/vercel.md` marcar respondidas
   la pregunta 2 (us-east-1 → `iad1`) y la 5 (DraftProject es producción con las 13 migraciones).
5. **T-037.4 revisor**: aprobación final. **T-037.5 arquitecto**: comentario de 20261207 se
   documenta (no se edita la migración) y ADR 002 / 006 con el patrón real, después del commit.

**Despliegue si hay migración 20261215:** commit aprobado → `npm run test:db` en CI en verde →
el dueño aplica la migración en DraftProject (nadie del equipo se conecta) → despliegue de la app
(la app no cambia por esta migración, así que el orden con Vercel no importa). Sin migración:
solo commit de pruebas, `vercel.json` y docs.

## Riesgos y preguntas

- Si una salida no restaura, el efecto es una etiqueta de origen equivocada en la bitácora dentro
  de la misma transacción (integridad del registro, no de acceso). Prioridad según 037.1.
- 1407ecc entró sin qa/seguridad/revisor: el líder decide si añade una regla de rama protegida.
- Pregunta al dueño solo si hay migración: cuándo la aplica en producción.
