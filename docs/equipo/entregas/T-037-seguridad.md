# T-037.1 · Revisión de seguridad de 1407ecc (origen de la bitácora) · seguridad

**Veredicto: aprobada.** No hace falta migración `20261215000000`.
**Archivos cambiados:** esta nota. En T-027.5 (abajo): `vercel.json` (nuevo) y
`docs/despliegue/vercel.md`.

**Qué revisé:** el cambio de 1407ecc (merge 28bdd16) en la versión **vigente** de cada función:
`book_appointment` (20261210), `cancel_booking` (20261208), `create_patient` y
`load_sample_patients` (20261213) y `privacy_consent_revoke` (20261212). Lectura del código y
comprobación en un Postgres 16 local temporal con el stub de Supabase, las 13 migraciones y la
semilla de pruebas. Sin conexión a ninguna base remota.

## Lista del plan (§1)

1. **Todas las salidas restauran el valor previo.** Cada `return` (también `not_found`,
   `already_cancelled`, `too_late`, el duplicado de `create_patient` y la revocación ya hecha) va
   precedido de la restauración. En `create_patient` la restauración va antes del `return query`
   final, que solo devuelve variables locales (no escribe). En `load_sample_patients` la restauración
   va después del alta, dentro del bloque, y la función termina ahí. Comprobado en las 5 funciones
   sin valor previo y con otro origen válido ya puesto (la reserva, también con valor vacío).
2. **Un error no deja la etiqueta puesta.** El valor es local a la transacción: al deshacer un
   *savepoint* o al capturar el error en un bloque `exception` del llamador vuelve al valor previo
   (comprobado en PG16). La única función con bloque `exception` (`load_sample_patients`) relanza el
   error; ninguna lo captura y sigue.
3. **Sin valor previo.** `set_config` no es estricta en PG16: con valor nulo deja el parámetro en su
   valor por omisión (vacío), sin error. El trigger lo trata como "sin origen" (`nullif`).
4. **Origen por camino.** Reserva pública → `public_booking` (ficha, cita y consentimiento);
   cancelación por enlace → `booking_link`; `create_patient`, `privacy_consent_revoke` y
   `load_sample_patients` → `app`; cambios directos del panel → el valor por omisión del trigger.
   Igual con un valor distinto ya puesto en la sesión antes de llamar.
5. **Solo es una etiqueta.** Ninguna política RLS, permiso, límite ni regla de consentimiento lee
   este valor; solo `access_log_write` lo usa para la columna `origin` (con su `check`). La ventana
   de duplicados de lecturas compara `origin` de filas `view`, que no vienen de este valor. Ningún
   cliente de la API (`anon` o `authenticated`) puede fijarlo: no hay función expuesta que lo
   cambie ni SQL dinámico, y cada petición corre en su propia transacción.
6. **Ningún `SET` de parámetros propios** en funciones: el catálogo no tiene `medicos.*` en
   `proconfig` ni en ajustes por rol o base. Firmas, `security definer`, `search_path` y permisos de
   ejecución quedan como estaban.

Las pruebas de base de las funciones tocadas pasan (`access-log`, `booking-guards`,
`manual-patient`, `privacy-consent-trust`, `sample-patients`, `link-rate-limit`).

## Hallazgos

Sin hallazgos críticos, altos ni medios.

- **Bajo · mantenimiento.** La restauración se escribe a mano antes de cada salida: una salida nueva
  sin ella pondría una etiqueta equivocada en escrituras posteriores de la misma transacción (registro,
  no acceso). Lo cubren las pruebas R2 y C1–C3 del plan (T-037.2 y T-037.3).
- **Informativo · documentación.** El comentario de `20261207000000_access_log.sql` (sección 7) y
  los ADR 002, 006 y ADR 007 (región) describen el patrón anterior o la región como pendiente. No se
  edita la migración aplicada; se documenta en T-037.5.
- **Informativo · proceso.** 1407ecc entró sin qa, seguridad ni revisor. Decide el líder técnico.
- **Informativo · ya existente.** El trigger confía en el valor de la transacción, que solo pueden
  fijar roles con acceso directo de SQL (administración), no la app. Sin cambio.

## Despliegue

Sin migración nueva: nada que aplicar en producción por esta revisión.

---

# T-027.5 · `vercel.json` con la región · seguridad

**Estado:** hecha (en revisión).
**Archivos:** `vercel.json` (nuevo, solo `{"regions": ["iad1"]}`), `docs/despliegue/vercel.md`.

- Región `iad1` (Washington D.C.), la más cercana a Supabase en `us-east-1`. Sin `headers`,
  `rewrites` ni `redirects`: la CSP y demás encabezados siguen saliendo de `src/middleware.ts` y
  `next.config.ts` (T-007).
- Guía: preguntas 2 (región) y 5 (DraftProject es producción con las 13 migraciones hasta
  `20261214000000`) marcadas como respondidas; paso 6 de la sección 1 dice que la región ya viene
  fijada; la pregunta legal 8 menciona que hosting y base están en Estados Unidos.
- `npx vitest run tests/deploy/edge-protection.test.ts`: 20 de 20, la prueba de `vercel.json` ya
  no se omite.
- **Pendiente (arquitecto):** el ADR 007 aún dice "cuando se sepa la región de Supabase".
