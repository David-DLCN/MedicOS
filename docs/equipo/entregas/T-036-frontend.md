# T-036 · Aviso de duplicados con el tope alcanzado · frontend

**Estado:** hecha (T-036.2)
**Archivos cambiados:** `src/features/patients/new-patient-form.tsx` y esta nota.
**Qué hice:** con `MAX_DUPLICATE_CANDIDATES` coincidencias (constante de dominio) el aviso dice
"Hay al menos 20 fichas con este celular y fecha de nacimiento. Se muestran las más recientes."
Con menos, el texto no cambia. Sin cambios de API ni de fuente de datos.
**Cómo lo verifiqué:** `npx tsc --noEmit`, `npm run lint`, `npm test` (745) y `npm run build` en
verde; `e2e/patients.spec.ts` 8/8 en escritorio y 390 px.
**Pendiente / riesgos:** ninguna prueba cubre el texto del tope: los datos de demostración no llegan
a 20 coincidencias, así que esa variante no se revisó en pantalla.
**Solicitudes a otros agentes:** ninguna.
**Preguntas para el dueño del producto:** ninguna.
