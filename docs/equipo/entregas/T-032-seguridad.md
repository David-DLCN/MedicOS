# T-032.4 · Alta manual de pacientes · seguridad

**Estado:** en revisión. **Veredicto: aprobada con cambios** (un cambio medio en la interfaz y dos
ajustes bajos; ninguno bloquea el diseño).
**Archivos cambiados:** esta nota y `docs/equipo/TABLERO.md` (T-032.4). No toqué código. Sin commit.

> Este documento no es asesoría legal. Lo que depende de interpretar la LFPDPPP o la NOM-004 queda como
> pregunta para el dueño del producto y su abogado.

**Qué revisé:** el plan `T-032-arquitecto.md`, ADR 002 y 006, `T-031-seguridad.md`, las notas T-032 de
backend-supabase, frontend y qa; la migración `20261211000000_manual_patient_creation.sql`,
`src/features/patients/actions.ts`, `src/lib/domain/patient-input.ts`, `parsePersonFields`, las dos fuentes de
datos, `repository.ts`, la página `/patients/new`, el formulario y la ficha.
**Cómo lo verifiqué:** lectura de código y SQL; `tests/db/manual-patient.db.test.ts` (46) y las pruebas de la
action y la fuente Supabase (25) en verde; `npm audit --omit=dev`.

## Lo que cumple

- **`create_patient` es `security invoker`:** la RLS existente de `patients` aplica a la búsqueda de
  duplicados y al alta; además filtra por el médico de la sesión. `search_path = ''` y nombres calificados.
- **Permisos:** `revoke all` a `public`, `anon` y `service_role`; `execute` solo para `authenticated`. Las dos
  funciones auxiliares son puras y no leen datos.
- **Confirmación de duplicados:** los ids confirmados solo sirven para excluir coincidencias del propio
  consultorio; un id ajeno no tiene efecto. La regla se vuelve a evaluar dentro del candado por médico (el
  mismo de la reserva), así que no hay carrera entre aviso y alta.
- **Validación del lado del servidor:** la action valida y la base vuelve a validar con la zona del consultorio;
  la autorización la decide la base (falla cerrada con `not_allowed`).
- **Minimización en el aviso de duplicado:** solo id, nombre, apellidos y fecha de alta de fichas del mismo
  consultorio; nunca celular, correo, fecha de nacimiento ni datos clínicos. Campos con `autocomplete="off"`.
- **Registros del servidor:** solo códigos de error; nunca nombre, celular ni correo.
- **Bitácora (ADR 002):** el alta deja una línea `create` con actor y origen `app`; el aviso no escribe.
- **Consentimiento:** `create_patient` no tiene parámetro de consentimiento ni escribe en `privacy_consents`;
  la tarjeta Privacidad muestra "Sin consentimiento registrado." y el formulario lo advierte antes de crear.
  El punto donde iría la fase B de T-031 está señalado con un comentario en la action, sin implementar.

## Cambios pedidos

**Medio**

1. **Aviso "Ficha creada. Sin consentimiento registrado" (`?nueva=1`) incondicional** —
   `src/app/(doctor)/patients/[patientId]/page.tsx` (frontend). El aviso depende solo del parámetro de la URL,
   no del estado real: puede contradecir la tarjeta Privacidad (recarga tras una reserva, fase B de T-031).
   Arreglo: mostrar la parte "sin consentimiento" solo si la ficha no tiene eventos de consentimiento (o derivarla
   del estado vigente), y con la fase B, del resultado real del registro.

**Bajo**

2. **Tope del arreglo de confirmaciones en la base** — migración (backend-supabase). La action limita a 20,
   pero la función no. Arreglo: en una migración de seguimiento (o en T-030), rechazar o recortar
   `p_acknowledged` por encima del tope.
3. **`insert` directo en `patients` sigue abierto por RLS** (riesgo aceptado en el plan; solo afecta al propio
   consultorio). Arreglo propuesto: antes de recibir datos reales, mover la carga de ejemplos a una función y
   dejar el alta solo por `create_patient` (tarea aparte).

**Informativo**

4. El aviso de duplicado muestra nombres sin línea de bitácora, igual que la lista de pacientes. Correcto hoy;
   revisarlo si llegan roles de asistente con permisos distintos.
5. `npm audit`: el aviso alto de PostCSS (vía Next) es previo y ya está en T-030.

## Preguntas para el dueño del producto (y su abogado)

1. **Base para capturar datos antes del consentimiento:** ¿se entrega el aviso de privacidad en el consultorio
   al crear la ficha? ¿Cuánto tiempo puede existir una ficha sin consentimiento registrado y qué no debe
   permitirse mientras tanto (notas clínicas, documentos, recordatorios)? Depende de T-031 fase B.
2. **Menores:** el celular suele ser del padre o la madre (dato de un tercero). ¿Cómo se registra quién da el
   consentimiento? (pregunta 5 de T-003).
3. **Celular obligatorio:** desde la minimización conviene que lo sea solo si hay una finalidad (contacto,
   duplicados); la NOM-004 pide ficha de identificación, no necesariamente celular. ¿Se mantiene obligatorio?
4. **Conservación** de fichas creadas a mano que nunca tuvieron consulta: ¿plazo y criterio de baja?
