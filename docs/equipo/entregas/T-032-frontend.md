# T-032.2 · Alta manual de pacientes (interfaz) · frontend

**Estado:** en revisión. Sigue `entregas/T-032-arquitecto.md` y `entregas/T-032-backend-supabase.md`.
**Archivos cambiados:**
- `src/features/patients/new-patient-form.tsx` (nuevo)
- `src/app/(doctor)/patients/new/page.tsx` (nuevo)
- `src/app/(doctor)/patients/page.tsx` (botón "Nuevo paciente" en el encabezado, acción principal)
- `src/app/(doctor)/patients/[patientId]/page.tsx` (aviso con `?nueva=1`)
- `docs/equipo/TABLERO.md` (T-032.2 en revisión)

**Qué hice:**
- Formulario con `createPatientAction`: etiqueta visible asociada (`htmlFor`), errores por campo con
  `aria-describedby`/`aria-invalid`, controles de 44 px, valores conservados con `state.values`.
- Aviso de duplicado en aqua (no `danger`) con foco, enlaces a las fichas y fecha en la zona del
  consultorio. "Crear de todos modos" reenvía los `acknowledged` ocultos; "Revisar datos" cierra el aviso
  (y deja de enviar los ids) y devuelve el foco al nombre.
- Demo: "Es una demostración: la ficha no se guardó." Línea fija: "La ficha se crea sin consentimiento de
  privacidad registrado." Ficha con `?nueva=1`: "Ficha creada. Sin consentimiento de privacidad registrado."
- La tarjeta Privacidad ya mostraba "Sin consentimiento registrado."; no se tocó.

**Cómo lo verifiqué:** `tsc`, `lint`, `build` y `npm test` (429) en verde. Con `next start` en demo y
Chromium (escala 1): lista, errores, aviso de duplicado con el paciente ficticio `pat_046` y mensaje de
demo, en escritorio (1280) y 390 px; sin scroll horizontal en ambos. Capturas en el scratchpad, no en el repo.

**Selectores para e2e:** `getByRole("link", { name: "Nuevo paciente" })`; `getByLabel("Nombre", { exact: true })`,
`getByLabel("Apellidos")`, `getByLabel("Fecha de nacimiento")`, `getByLabel("Celular")` (10 dígitos, sin +52),
`getByLabel("Correo electrónico")`; `name` de los campos `firstName`, `lastName`, `birthDate`, `phone`, `email`;
botones "Crear ficha" / "Crear de todos modos" / "Revisar datos"; aviso `role="region"` con nombre
"Ya hay 1 ficha con este celular y fecha de nacimiento."; error general `role="alert"` "Revisa los datos
marcados."; demo `role="status"`.

**Pendiente / solicitudes:** ninguna a backend. El campo de fecha usa `type="date"` con `max` = hoy UTC.

## Ajustes tras revisión

- Seguridad, hallazgo 1: en `patients/[patientId]/page.tsx` el aviso con `?nueva=1` dice siempre "Ficha creada." y añade "Sin consentimiento de privacidad registrado." solo si `currentConsent(consents)` es nulo (el mismo dato que usa la tarjeta Privacidad).
- qa, accesibilidad: la región del aviso de duplicado en `new-patient-form.tsx` ahora tiene `aria-label="Posible ficha repetida"`; el texto visible no cambia. `getByLabel("Celular")` y `getByLabel("Fecha de nacimiento")` ya no la encuentran.
- `e2e/patients.spec.ts`: solo se actualizaron los selectores de la región al nombre nuevo.
- Verificación: tsc, lint, `npm test` (566) y e2e de pacientes (8) en verde.
