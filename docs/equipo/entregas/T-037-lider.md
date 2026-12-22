# T-037 y T-027.5 · Cierre del líder técnico (2026-12-22)

## Resultado

- **T-037 (revisión de 1407ecc, merge 28bdd16): aprobada, sin migración nueva.** Seguridad, qa y el
  revisor coinciden: en la versión vigente de las 5 funciones cada salida restaura el origen
  previo, un error no deja la etiqueta puesta (se revierte con la transacción o el savepoint) y la
  etiqueta solo alimenta la columna `origin` de la bitácora; ninguna regla de acceso depende de ella.
- **T-027.5: hecha.** `vercel.json` = `{"regions": ["iad1"]}` (Washington D.C., junto a Supabase
  `us-east-1`), sin headers ni rewrites. Guía `docs/despliegue/vercel.md` con las preguntas 2 y 5
  respondidas.

## Base de producción

- **DraftProject (Supabase, `us-east-1`) ya tiene las 13 migraciones**, hasta
  `20261214000000_role_statement_timeouts.sql` (dato del dueño). Nadie del equipo se conectó a ella.
- **No hay migración `20261215000000`**: el dueño no tiene nada que aplicar por esta tarea.

## Qué cambia

- `tests/db/access-origin.db.test.ts` (114 pruebas): regresión R1 (ninguna función con `medicos.*` en
  `proconfig`), restauración por salida y por valor previo (C1), errores capturados (C2) y origen en
  la bitácora por camino (C3).
- `tests/deploy/migrations-origin.test.ts` (en `npm test`, sin Postgres): ningún `SET medicos.*` en
  cabeceras de función y restauración antes de cada `return`.
- `vercel.json`, `docs/despliegue/vercel.md`, tablero y notas de T-037.

## Decisiones (reversibles)

- Sin migración correctiva: no hubo defecto. El patrón manual de restauración se protege con pruebas
  (R2 estática y C1–C3 dinámicas) en lugar de reescribir funciones.
- R2 no exige restaurar antes de `return query` (no sale de la función); sí antes de cada `return`
  y al final del cuerpo (propuesta de qa).
- El nombre del proyecto de producción queda en la guía porque el dueño pidió anotarlo; no es un
  secreto ni la referencia del proyecto.

## Preguntas para el dueño

1. Confirmar desde el panel de Supabase (sin que el equipo se conecte) que ninguna función de
   `public` en DraftProject tiene `medicos.*` en su configuración, para asegurar que producción
   recibió las versiones de 1407ecc. Consulta de solo lectura sugerida:
   `select proname from pg_proc where exists (select 1 from unnest(proconfig) c where c like 'medicos.%');`
   (debe devolver cero filas).
2. ¿Proteger la rama `main` (cambios solo por PR con revisión)? 1407ecc entró sin el protocolo y
   reescribió migraciones ya existentes (justificado porque no se podían aplicar en Supabase).
3. Pregunta legal 8 de la guía: hosting y base quedan en Estados Unidos; revisarlo con su abogado.

## Pendiente

- T-037.5 (arquitecto, P2): ADR 002, 006 y 007 con el patrón `set_config` + restauración y la región.
- Fuera de alcance, sin tocar: T-033, T-036, T-028, T-031 fase B y T-027.6.
