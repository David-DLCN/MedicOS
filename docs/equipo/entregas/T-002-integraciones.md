# T-002.3 · integraciones · punto de extensión (captcha y teléfono)

**Estado:** en revisión. Sin commit.

## Archivos

- `src/lib/integrations/booking-guards.ts` (nuevo, `import "server-only"`).
- `src/lib/integrations/__tests__/booking-guards.test.ts` (nuevo; simula `server-only`).
- `docs/integraciones/verificacion-de-reserva.md` (nuevo).

## API exportada

- Tipos: `HumanCheckResult`, `HumanCheck`, `PhoneCheckStart`, `PhoneVerifier`, `BookingGuards`.
- Adaptadores: `noopHumanCheck`, `noopPhoneVerifier`.
- `getBookingGuards(): { humanCheck; phoneVerifier }` (contrato del ADR 004 §6).

## Proveedor, costos y pendientes del dueño

- Proveedor propuesto: ninguno todavía; costo hoy **$0**. Sin variables de entorno nuevas ni llamadas de red.
- Captcha (T-028): falta elegir proveedor, crear cuenta y llave de servidor (dueño). Obliga a sacar la
  reserva de `anon`. Costos del proveedor: por confirmar.
- Teléfono (T-029): depende de T-013 (cuenta de WhatsApp Business, plantillas aprobadas). Costos por
  mensaje: por confirmar.

## Para T-002.4 (backend-supabase)

Usar `getBookingGuards()` en la action: `humanCheck.verify(humanCheck.formField ? value(formField) : null)`
antes de la base; `phoneVerifier.start({ bookingToken, phone })` tras reservar y antes del `redirect`.
