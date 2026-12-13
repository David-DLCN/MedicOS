# T-002.2 · Validación estricta de la reserva · dominio

**Estado:** en revisión.
**Archivos:** `src/lib/domain/booking-input.ts` (nuevo), `src/lib/domain/ids.ts` (nuevo, `isUuid`),
`tests/domain/booking-input.test.ts` (nuevo, 68 casos), `docs/equipo/TABLERO.md`.
**Verificación:** `npx tsc --noEmit`, `npm run lint` y `npm test` en verde.

## API (como el contrato de `T-002-arquitecto.md`)

`BOOKING_LIMITS`, `BookingField`, `BookingInput`, `BookingInputResult`, `normalizePersonName`,
`isValidPersonName`, `isValidBookingEmail`, `isPlausibleMxPhone`, `parseBookingInput(raw, todayIso)`.
Claves de `raw`: `slug`, `typeId`, `startsAt`, `firstName`, `lastName`, `birthDate`, `phone`, `email`,
`consent` (`"on"`), `stamp`. Sin cambios de firma en código existente.

## Decisiones de implementación

- `parseBookingInput` devuelve `{ ok: false, slot: true }` si slug, `typeId` (uuid) o `startsAt` están mal
  formados, o si `startsAt` trae segundos o milisegundos. Devuelve `startsAt` en `toISOString()`.
- La rejilla de horarios (`slotStep`) **no** se valida aquí: necesita el horario del médico; la decide SQL.
- Fecha de nacimiento: aritmética de calendario puro (sin zona); el límite es `todayIso` y 120 años antes
  (un 29 de febrero cae al 28 si el año no es bisiesto). La action pasa el día UTC.
- `stamp` se recorta a 100 caracteres y no se valida (lo valida SQL: `form_expired`).
- Textos de campo: los de hoy; nombre/apellidos con caracteres raros dicen "Usa solo letras en tu nombre."
  / "...tus apellidos.".

## Avisos

- **backend-supabase (T-002.4):** `lib/data/ids.ts` tiene el mismo `isUuid` que `lib/domain/ids.ts`. Para no
  duplicar, que `lib/data/ids.ts` reexporte el del dominio (no lo toqué: no es mi área).
- **frontend:** el texto del error de nombre cambió para caracteres no válidos (campos `firstName`, `lastName`).
- **qa (T-002.6):** las pruebas ya están en `tests/domain/booking-input.test.ts` (Vitest conectado).
  Reutiliza la tabla de abajo en SQL.
- La migración `20261209000000_booking_abuse_guards.sql` aún no existía al terminar: **no pude comparar**.
  Puntos a confirmar con backend: (1) espacios: aquí solo se juntan los espacios U+0020; tabuladores y
  saltos de línea se rechazan, no se convierten; (2) el correo se recorta y baja a minúsculas antes de
  validar, y no se prohíbe `..` ni guion al borde de una etiqueta (el ADR no lo pide); (3) 120 años =
  `today - interval '120 years'` inclusive; (4) largo en caracteres, no bytes.

## Tabla de casos (misma para SQL)

| Dato | Válido | Inválido |
|---|---|---|
| Nombre | "María José", "O'Connor", "O’Connor", "De la Garza-Ruiz", "Ma. Guadalupe", "Núñez", "  Ana   Sofía " (→ "Ana Sofía"), 80 letras | "Ana2", "<b>Ana", "ana@x", "a/b", "Ana\nLópez", "A", 81 letras, "   ", "-Ana", ".Ana", "'Ana", "李雷", "Ana😀" |
| Celular | `+528112345678` | `+520123456789`, `+521111111111`, `+52812345678`, `+5281123456789` |
| Correo | `ana@example.com`, `a.b+c_d%e-f@mail.example.mx`, local de 64 | local de 65, `ana@example`, con espacio, `ana@@example.com`, `@example.com`, `ana@example..com`, mayúsculas (SQL las baja antes), total > 254 |
| Nacimiento (hoy = 2026-12-13) | `2026-12-13`, `1906-12-13`, `1990-05-17` | `2026-12-14`, `1906-12-12`, `2001-02-30`, `17/05/1990` |
| Hora | `2026-12-20T15:00:00.000Z` | `...T15:00:30Z`, `...T15:00:00.500Z`, "mañana" (la rejilla: solo SQL) |
| Consentimiento | `on` | vacío, `true` |
