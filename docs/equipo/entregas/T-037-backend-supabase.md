# T-037.2 · backend-supabase: pruebas R1, C1, C2 y C3 del origen de la bitácora

**Archivo nuevo:** `tests/db/access-origin.db.test.ts` (114 pruebas). No hay migraciones nuevas ni
cambios en las existentes. Solo datos ficticios (semilla de `tests/db/seed.sql` y fichas inventadas).

## Qué cubre

- **R1 (3 pruebas).** Ninguna función fuera de los esquemas del sistema tiene una entrada `medicos.*`
  en `proconfig`. Además, una prueba confirma que la consulta lee `proconfig`: las 5 funciones solo
  tienen `search_path=""`. Otra crea dentro de una transacción revertida una función con
  `set medicos.access_origin` y confirma que la consulta la detecta.
- **C1 (40).** Los casos son 10 salidas: `book_appointment`; `cancel_booking` en `not_found`,
  `already_cancelled`, `too_late` y `cancelled`; `create_patient` en `created` y `duplicate`;
  `privacy_consent_revoke` nueva e idempotente; `load_sample_patients`. Cada salida se prueba con 4
  valores previos: nunca puesto, `''`, `'system'` y otro origen distinto del de la función. Tras
  cada llamada (en la revocación idempotente, tras las dos), el valor de la sesión vuelve al previo.
- **C2 (31).** Siete errores capturados con savepoint × 4 valores previos:
  - `book_appointment` en `consent_required` y en `invalid_name`.
  - `cancel_booking` en `rate_limited`, con el contador ya lleno.
  - `create_patient` con un error de validación.
  - `privacy_consent_revoke` en `patient_not_found`.
  - `load_sample_patients` en `sample_not_empty` y en `invalid_sample` (este lo relanza el bloque
    interno).

  Se suman 3 pruebas con un bloque `exception` del llamador (`do $$ … exception when others`).
  En todas se comprueban 3 cosas: el valor vuelve al previo, no queda ninguna línea en la
  bitácora y la siguiente escritura lleva el origen por omisión.
- **C3 (40).** La misma matriz que C1. Cada camino deja en la bitácora exactamente las líneas
  esperadas, todas con el origen de la función:
  - `public_booking` en la reserva.
  - `booking_link` en la cancelación.
  - `app` en `create_patient`, `privacy_consent_revoke` y `load_sample_patients`.

  Las salidas que no escriben no dejan líneas. Después, una escritura directa en la misma
  transacción lleva el origen previo o el valor por omisión del trigger (`system` sin usuario,
  `app` con usuario), no el de la función.

Cada caso abre una **conexión nueva** para que "nunca puesto" sea real: una conexión de la pool
podría tener ya definida la variable. La prueba comprueba que vale NULL al empezar.

## Resultado

- `npm run test:db`: **14 archivos, 938 pruebas, todas pasan** (0 fallan).
- `npx tsc --noEmit` y `npm run lint`: sin errores.
- Mutación manual (copia de las migraciones en una carpeta temporal, con `MEDICOS_MIGRATIONS_DIR`):
  se quitó la restauración de `cancel_booking` en `not_found` y la de `create_patient` en
  `duplicate`. Fallan 14 pruebas, en C1 y C3. R1 se valida con la función de prueba.

## Defectos encontrados

Ninguno. Todas las salidas de las versiones vigentes restauran el valor, y los errores no dejan la
etiqueta puesta. **No hace falta la migración 20261215.**

**Observación (no es defecto).** Si el valor nunca se puso, `current_setting(..., true)` devuelve
NULL antes de la llamada y `''` después. Postgres deja definida la variable al primer
`set_config`, incluso tras revertir. `set_config(..., NULL, true)` no falla. El trigger trata `''`
y NULL igual (`nullif(..., '')`), así que el origen por omisión no cambia. C1 y C2 aceptan `''` o
NULL solo en ese caso, y C3 lo confirma con la escritura posterior.

## Migraciones para el dueño del producto

Ninguna.
