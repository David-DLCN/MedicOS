# T-027.3 · frontend · tiempo máximo de función

**Estado:** hecha (sin commit; tsc y lint en verde).
**Archivos cambiados:** `src/app/layout.tsx`, `src/app/api/health/route.ts`, `src/app/(public)/cita/[token]/calendario/route.ts`, `src/app/auth/callback/route.ts`.
**Qué hice:** `export const maxDuration = 15;` con comentario de una línea que remite al ADR 007 en el layout raíz y en los tres `route.ts` (son los únicos de `src/app`).
**Verificación:** `npx tsc --noEmit` y `npm run lint` sin errores. `npm run build` y `test:e2e` no se corrieron.
**Pendiente:** ninguno para T-027.3; la prueba 6 de qa (`maxDuration` en todo `route.ts`, entre 1 y 15) queda cubierta por esta entrega.
