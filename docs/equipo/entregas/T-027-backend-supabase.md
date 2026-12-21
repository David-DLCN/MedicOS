# T-027.1 · Tiempo máximo por consulta por rol · backend-supabase

**Estado:** hecha (sin commit; va en el commit único de T-027.1 a .4).
**Archivos:** `supabase/migrations/20261214000000_role_statement_timeouts.sql` (nueva), `README.md`
(fila de la migración y orden de despliegue), esta nota.

## Qué hice

- Migración: `alter role anon set statement_timeout = '3s'`, `alter role authenticated set
  statement_timeout = '8s'` y `notify pgrst, 'reload config'`, con cabecera que remite al ADR 007.
  No toca `service_role`, `postgres` ni `authenticator`. Idempotente (`alter role … set` sobrescribe).
- Sin cambios de firmas, tablas ni permisos; nada nuevo expuesto al público.

## Verificación

- `npm run test:db`: 12 archivos, **817 pruebas en verde** con la migración aplicada por el arnés.
- `npx tsc --noEmit`: sin errores.
- Catálogo en el arnés: `anon` → `statement_timeout=3s`, `authenticated` → `statement_timeout=8s`,
  `postgres` y `service_role` sin configuración.

## Mediciones

Prueba temporal (borrada) con el seed del arnés: cada función 5 veces dentro de la transacción de
`as()` con el rol real y `set local statement_timeout` igual al del rol; peor tiempo de pared
medido desde Node (incluye ida y vuelta del socket local).

| Función | Rol | Peor tiempo | % del límite |
|---|---|---|---|
| `book_appointment` | anon | 9,1 ms | 0,30 % |
| `public_doctor` | anon | 7,4 ms | 0,25 % |
| `booking_view` | anon | 3,4 ms | 0,11 % |
| `self_invoice_context` | anon | 3,4 ms | 0,11 % |
| `public_busy` (30 días) | anon | 1,8 ms | 0,06 % |
| `public_doctors` | anon | 1,6 ms | 0,05 % |
| `cancel_booking` | anon | 1,3 ms | 0,04 % |
| `booking_form_stamp` | anon | 0,6 ms | 0,02 % |
| `load_sample_patients` (150 fichas) | authenticated | 20,1 ms | 0,25 % |
| `create_patient` | authenticated | 2,8 ms | 0,04 % |

Todas muy por debajo del 25 %. Límite del arnés: datos mínimos, sin carga concurrente, sin latencia
de red ni espera de candados ajenos; en producción el margen será menor, pero sigue siendo de dos
órdenes de magnitud.

## Orden de despliegue

Aplicar en Supabase › SQL Editor **antes del primer despliegue público**. Independiente del código y
de las demás migraciones: en cualquier momento después de `20261213000000`.

## Riesgos

- Si el proyecto de Supabase ya tiene otros valores por rol, se sobrescriben (es lo buscado).
- Confirmar al aplicarla que el SQL Editor permite `alter role` sobre `anon`/`authenticated` (Supabase lo
  documenta así; no verificado desde aquí).
- Hallazgo aparte (no es de esta tarea): en el arnés, `pgcrypto` queda en `public` y sus funciones son
  ejecutables por `anon`. En Supabase la extensión vive en `extensions` y el `create extension if not
  exists` de la migración inicial no la mueve, así que probablemente sea solo del arnés; que `seguridad`
  lo confirme en el proyecto real.
