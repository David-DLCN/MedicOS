# Verificación de la reserva pública (captcha y teléfono)

**Estado:** punto de extensión listo, **sin proveedor**. Contrato en el ADR 004 §6; código en
`src/lib/integrations/booking-guards.ts` (solo servidor).

## Contrato

- `HumanCheck.verify(answer)` devuelve `{ ok: true }` o `{ ok: false, reason }` (`missing`, `failed`,
  `unavailable`). `formField` es el campo del formulario con la respuesta del widget (`null` si no hay).
- `PhoneVerifier.start({ bookingToken, phone })` devuelve `not_required`, `code_sent` (con `expiresAt`) o
  `unavailable`.
- `getBookingGuards()` entrega ambos. La action llama a `humanCheck.verify` antes de la base y a
  `phoneVerifier.start` después de reservar y antes de redirigir.

## Hoy

Adaptadores sin efecto (`provider: "none"`): siempre pasan. No hay cuentas, llaves, variables de entorno
ni llamadas a internet, ni en demo ni en vivo. Las defensas reales de la reserva viven en la base
(ADR 004 §1 a §5).

## Qué exigirá cada proveedor al activarse

| | Captcha (T-028) | Teléfono por WhatsApp (T-029) |
|---|---|---|
| Depende de | T-002 | T-002 y T-013 (WhatsApp) |
| Del dueño del producto | Cuenta del proveedor, llave secreta y credencial de servidor en el hosting | Cuenta de WhatsApp Business y plantilla aprobada |
| Cambio de arquitectura | La reserva deja de ser ejecutable por `anon` y pasa por el servidor; si no, se salta llamando directo a la API | La cita nace "por verificar" en la base; función pública que recibe token y código |
| Seguridad | Llave solo en variables de servidor (nunca `NEXT_PUBLIC_*`); CSP abierta al dominio del widget | Código guardado con hash, vida corta, intentos limitados (alcance nuevo de `link_rate_limit`) |
| Consentimiento | — | Registrar el consentimiento del paciente para recibir mensajes; solo plantillas aprobadas |

Cada uno necesita su propio ADR antes de activarse. Una implementación real nunca se activa sin
configuración: si faltan llaves, el adaptador responde `unavailable` y la action decide (falla cerrado
para captcha una vez que se exija).
