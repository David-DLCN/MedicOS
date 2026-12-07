# T-026.3 · Límites de frecuencia en enlaces públicos · frontend

**Estado:** en revisión.
**Archivos:** `src/features/public-links/link-paused.tsx` (nuevo), `src/app/(public)/cita/[token]/page.tsx`,
`src/app/(public)/cita/[token]/calendario/route.ts`, `src/app/facturar/[token]/page.tsx`.

**Qué hice**
- `LinkPaused`: aviso "Este enlace está pausado" con icono `Clock`, fondo `info-soft` (aqua de avisos, sin rojo),
  `role="status"`, sin datos de médico, paciente ni cita.
- `/cita/[token]` y `/facturar/[token]`: `not_found` -> `notFound()`; `rate_limited` -> `LinkPaused` (200; en
  facturar dentro del contenedor `data-palette="patient"` con logo); `ok` como antes.
- `.ics`: `rate_limited` -> 429, `Retry-After`, `Cache-Control: no-store`, texto plano.
- Cancelar: `CancelBooking` ya muestra `state.error` (rojo, `role="alert"`); sin cambios.

**Verificación:** `tsc`, `lint`, `build` en verde. Build + start en demo con Playwright (390 y 1280 px):
`/cita/<token demo>` y `/facturar/txn_00001` dan 200, token inventado 404, sin scroll horizontal, sin errores de
consola ni violaciones de CSP (solo los "Failed to load resource 404" esperados de las páginas 404). El aviso se vio
con una página temporal ya borrada (el mock nunca limita); el 429 del `.ics` y el flujo real quedan para Supabase local.
**Pendiente:** probar `rate_limited` real y el 429 contra Supabase local (qa / T-010).
