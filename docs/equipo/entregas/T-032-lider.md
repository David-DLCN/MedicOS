# T-032 · Alta manual de pacientes · líder técnico

**Estado:** hecha
**Archivos cambiados:** `src/features/patients/actions.ts` (validación del valor completo),
`tests/lib/patients-actions.test.ts` (un caso), `docs/equipo/TABLERO.md`, esta nota y la sección
"Ajustes tras revisión" de `T-032-qa.md`.

**Qué hice:** coordiné el plan (arquitecto), la implementación (backend-supabase, frontend), las pruebas
(qa), la revisión de seguridad (aprobada con cambios, ya aplicados) y la revisión final (aprobada).
Corregí el hallazgo 2 del revisor: la action recortaba cada campo a 254 caracteres **antes** de validar,
y un correo demasiado largo podía quedar cortado en otro correo válido. Ahora se valida el valor con un
carácter de más (así lo largo se rechaza, igual que en la reserva) y solo se recorta lo que vuelve al
formulario.

**Cómo lo verifiqué:** `npx tsc --noEmit`, `npm run lint`, `npm test` (569), `npm run test:db` (584),
`npm run build` y `npx playwright test e2e --trace off` (32, escritorio y 390 px), todo en verde. La
prueba nueva falla sin el arreglo y pasa con él.

**Decisiones (reversibles):**
- `create_patient` es `security invoker` sobre la RLS de `patients` (no `definer`): la búsqueda de
  duplicados y el insert no pueden ver otro consultorio.
- Duplicado probable = mismo celular (10 dígitos) y misma fecha de nacimiento en el consultorio, sin
  mirar el nombre. El médico confirma reenviando los ids que vio; la base vuelve a comprobar con el mismo
  candado por médico que la reserva. Tope de 20 confirmaciones.
- La bitácora la escribe el trigger existente (una línea `create`, origen `app`); un aviso o un error no
  escribe nada.
- El alta no registra consentimiento ni tiene parámetro para ello. La fase B de T-031 se conecta en la
  tarjeta Privacidad (ADR 006 §7); el punto está señalado con un comentario en `actions.ts`.
- La validación SQL es una segunda copia de las reglas (la de `book_appointment` es la primera); las ata
  el juego de casos compartido `tests/fixtures/person-input-cases.ts` hasta T-030.
- El hallazgo 2 de seguridad (tope en la base) se corrigió en la misma migración porque aún no estaba
  desplegada.

**Migración:** `20261211000000_manual_patient_creation.sql`, después de `20261210000000_privacy_consents.sql`.
Solo agrega funciones. Va en el mismo despliegue que la app o antes, nunca después.

**Pendiente / riesgos (T-034):** quitar el `insert` directo de `patients` (hallazgo 3 de seguridad);
el tope de 20 deja sin salida un alta con más de 20 coincidencias (casi imposible en la práctica); falta
la prueba del aviso `?nueva=1` con consentimiento vigente.

**Preguntas para el dueño del producto:**
1. ¿El celular es obligatorio en el alta manual? Provisional: sí, igual que en la reserva.
2. ¿Avisar también de duplicados por correo y fecha de nacimiento? Provisional: no.
3. Menores: su ficha hoy se trata como la de un adulto y el celular suele ser de un tercero (pregunta 5 de T-003).
4. Con su abogado: ¿se entrega el aviso de privacidad al crear la ficha? ¿Cuánto puede existir una ficha
   sin consentimiento y qué se bloquea mientras tanto? ¿Qué plazo de conservación tienen las fichas
   creadas a mano que nunca tuvieron consulta?
