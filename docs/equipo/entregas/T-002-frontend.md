# T-002.5 · Frontend · formulario de reserva

**Estado:** en revisión.
**Archivos:**
- `src/app/(public)/medicos/[slug]/agendar/page.tsx`: pide `getBookingFormStamp(slug)`; si es `null`, mismo `redirect` al perfil del médico. Se añadió `export const dynamic = "force-dynamic"` para que la marca sea fresca por petición (la página ya era dinámica por `searchParams`; ahora es explícito y la ruta sale como `ƒ` en el build).
- `src/features/booking/booking-form.tsx`: prop `stamp` en `<input type="hidden" name="stamp">`; campo trampa `mc_referencia_extra` (no controlado, vacío, `tabIndex={-1}`, `autoComplete="off"`, contenedor `aria-hidden`, fuera de pantalla con clases de Tailwind, sin etiqueta); usa los nombres de `form-fields.ts`.
- Marca vencida (`form_expired`): el formulario conserva lo escrito (estado en cliente) y junto al error muestra el botón "Actualizar y reintentar", que llama a `router.refresh()`: la página del servidor entrega una marca nueva sin perder los campos. El botón mide 44 px.
- Errores de horario: `invalid_time` ya estaba en `SLOT_CODES`, así que sale el enlace "Elegir otro horario" como con los demás. Los textos de nombre vienen de la action y se muestran tal cual.

**Verificación:** `tsc`, `lint`, `build`, `npm test` (402) en verde. Demo en 1280 y 390 px: sin scroll horizontal, marca `demo` presente, sin cambios visuales. Con Tab, el foco salta del campo de apellidos al resto sin pasar por el campo trampa; el contenedor es `aria-hidden`.
**Pendiente para qa/seguridad:** probar `form_expired` con Supabase real (en demo la marca no se valida). Nota: el texto "Esta página ya expiró. Recárgala..." de `booking-errors.ts` sigue diciendo "Recárgala"; con el botón nuevo conviene que dominio/backend lo cambie a "Actualiza para confirmar tu cita" (no lo toqué, fuera de mi área). El botón se activa comparando con `BOOKING_ERRORS.form_expired`.
