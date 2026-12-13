# T-003 · Consentimiento para datos de salud · seguridad

## Parte 1 · T-003.4 · Aviso de privacidad y texto de la casilla

**Estado:** en revisión. Sin commit mío. Hay un commit `wip(T-003.4)` (`aa5de4d`) con un borrador
intermedio de la página; los ajustes finales están en el árbol de trabajo, sin commit.
**Archivos cambiados:** `src/app/(public)/privacidad/page.tsx`, esta nota, `docs/equipo/TABLERO.md`
(T-003.4 en revisión).
**Leí:** `AGENTS.md`, `docs/guia-de-diseno.md`, ADR 005, `entregas/T-003-arquitecto.md` (T-003.4),
`src/lib/domain/privacy.ts`, `src/features/booking/booking-form.tsx` (solo lectura).

> Este documento no es asesoría legal. El aviso sigue siendo un **borrador** que debe revisar un
> abogado antes de recibir datos reales.

### Qué cambió en el aviso

- Encabezado: "**Versión {PRIVACY_NOTICE_VERSION}**, vigente desde {noticeVersionLabel(...)}". Ambos
  importados de `lib/domain/privacy.ts`; se quitó la fecha escrita a mano ("Última actualización").
  Hoy se ve "Versión 2026-12, vigente desde diciembre de 2026".
- Sección nueva **Datos de salud**: el médico registra en el expediente datos de salud (motivo,
  diagnóstico, tratamiento); son sensibles y los trata para atender al paciente y solo con su
  consentimiento expreso. Se mantiene "al agendar no te pedimos datos sobre tu salud", que sigue
  siendo cierto.
- Sección nueva **Registro de tu consentimiento**: se guarda fecha, versión del aviso, canal y cita;
  sin IP ni copia de datos; se conserva **{PRIVACY_CONSENT_RETENTION_YEARS} años** (constante
  importada); se puede revocar en el consultorio y revocar no borra los registros anteriores.
- **Cambios a este aviso**: la versión nueva lleva otro número y se pide aceptarla en la siguiente
  reserva (cierto: la casilla se exige siempre, ADR 005 §5).
- Dice "**cuando** aceptas" y no "cada vez", para que el texto siga siendo cierto si la política
  pasa a `reuse_previous`.
- Sin colores, pastillas ni subrayados nuevos; cifras y versión en negrita (guía de diseño).

### Texto propuesto para la casilla (lo aplica frontend en T-003.5)

Reemplaza el texto después del enlace en `booking-form.tsx`. La casilla sigue **desmarcada por
defecto** y obligatoria; el enlace sigue abriendo `/privacidad` en otra pestaña.

> Leí el **aviso de privacidad** y acepto que el médico use mis datos para agendar y recordarme mi
> cita, y que trate mis **datos de salud** para atenderme en la consulta.

- "aviso de privacidad" es el enlace actual (sin cambios de estilo).
- Nombra los datos de salud de forma explícita: así el consentimiento no queda implícito en "acepto
  el aviso".
- No promete nada que no diga ya el aviso: ni verificación, ni plazos, ni revocación en línea.
- Opcional, a decidir con el abogado: mostrar la versión junto al enlace ("aviso de privacidad,
  versión 2026-12") con `PRIVACY_NOTICE_VERSION`, nunca escrita a mano.

### Preguntas para el dueño del producto y su abogado

1. ¿Basta una casilla en línea, sin verificar la identidad (antes de T-029), como consentimiento
   **expreso** para datos de salud, o se recaba en el consultorio con firma? (ADR 005, pregunta 3.)
2. ¿Hace falta una casilla **separada** para datos de salud, distinta de la del aviso? El diseño la
   admite sin cambiar el esquema, pero cambia el formulario y la action.
3. Plazo de conservación del registro del consentimiento (hoy 5 años) y su relación con la
   conservación del expediente clínico.
4. ¿Es correcto decir que revocar no borra los registros anteriores?
5. Menores y representantes (ADR 005, pregunta 5): el aviso aún no lo menciona.

### Pendiente fuera de esta tarea

- El aviso dice que se puede revocar en el consultorio. Hoy el panel no tiene cómo registrar la
  revocación: se hace a mano hasta T-031. Conviene que el médico lo sepa antes de recibir pacientes
  reales.
- Las líneas 30 y 100 de la página ya pasaban de 120 columnas antes de este cambio; no las toqué.

### Verificación

- `npx tsc --noEmit`: único error, `consent` falta en `src/features/activity/labels.ts` (esperado,
  lo arregla frontend en T-003.5).
- `npm run lint`: limpio.
