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

## Parte 2 · T-003.7 · Revisión de seguridad de T-003

**Estado:** en revisión. **Veredicto: aprobado con cambios** (el único cambio obligatorio dentro de
T-003 ya está hecho en el aviso; lo demás son requisitos para T-031/T-029 y antes de datos reales).
Sin commit mío.
**Archivos cambiados:** `src/app/(public)/privacidad/page.tsx` (plazo de conservación), esta nota,
`docs/equipo/TABLERO.md` (T-003.7).
**Revisé:** `git diff origin/main...HEAD` completo: la migración `20261210000000_privacy_consents.sql`,
`src/lib/data/**` (tipos, repositorio, las dos fuentes, mapper), `features/booking/{actions,booking-errors,booking-form}`,
la tarjeta y etiquetas de la ficha, `features/activity/labels.ts`, el aviso y las pruebas nuevas.
Leí ADR 005 y las notas `T-003-*`.

> Este documento no es asesoría legal.

### Lo que se comprobó

- **Migración:** todas las funciones nuevas con `search_path = ''` y nombres calificados. Permisos
  explícitos para cada objeto nuevo (el arnés reproduce los privilegios por defecto de Supabase, así que
  las pruebas de permisos son representativas). Las funciones internas (política, versión aceptada,
  decisión de evento nuevo, rechazos) no son ejecutables por `anon`, `authenticated` ni `service_role`;
  la purga solo por `service_role`; la reserva solo por `anon` y `authenticated`.
- **Append-only:** `update` y `truncate` fallan siempre, `delete` de filas recientes falla, también para
  el dueño; `service_role` solo lee. La purga nunca borra el evento vigente de un paciente que existe.
- **Firma:** solo queda `book_appointment` de 11 parámetros (comprobado en el catálogo por `test:db`).
- **Versión del aviso:** la base solo acepta versiones publicadas y no retiradas de su catálogo; `null`,
  vacío, `legacy` y texto libre se rechazan. La app la manda desde la constante del servidor; el
  formulario no la lleva.
- **Política:** vive solo en `privacy_consent_policy()` (`per_booking`); ningún rol de la app puede
  cambiarla ni ejecutarla, y un valor desconocido hace fallar la reserva.
- **Backfill:** antes del trigger de la bitácora, con comprobación de conteo; la columna vieja ya no se
  usa en ningún código vigente.
- **Bitácora:** entidad `consent` solo en altas y borrados; `record_view` no la acepta.
- **Datos personales:** las tablas nuevas solo guardan ids, fechas y catálogos; ni IP ni navegador. Los
  logs nuevos no incluyen datos personales (el mapper que lanza nombra solo la columna; los errores
  esperados de la reserva no se registran).
- **Capa de datos:** lectura de consentimientos solo con la sesión del médico; RLS es la barrera; ids
  con formato inválido no consultan la base.
- **UI:** la tarjeta muestra siempre "Sin verificar" cuando aplica; la casilla sigue desmarcada y
  obligatoria, con mención expresa de datos de salud.
- `MEDICOS_REQUIRE_DB=1 npm run test:db`: 536/536. `npm test`: 429/429. `tsc` y `lint`: limpios.
  `npm audit --omit=dev`: sin cambios respecto a `main` (el aviso de PostCSS dentro de Next, ya registrado
  en T-001).

### Cambio hecho en esta revisión

- Aviso, "Registro de tu consentimiento": decía que el registro se conserva 5 años, pero la purga
  conserva siempre el más reciente de un paciente que sigue existiendo. Ahora dice que cada registro se
  conserva 5 años y el más reciente mientras el médico tenga el expediente.

### Requisitos para tareas siguientes (no bloquean T-003)

- **T-031 (revocación y consentimiento en consultorio):** definir en el ADR de T-031 cómo se calcula el
  estado vigente cuando hay eventos de distinto nivel de confianza (con sesión del médico o verificados
  frente a reservas en línea sin verificar), tanto en `currentConsent` como en la purga. Lo revisa
  seguridad antes de implementar.
- **Antes de datos reales:** el aviso promete revocar en el consultorio; hasta T-031 el panel no puede
  registrarlo.

### Preguntas para el dueño del producto y su abogado

Siguen abiertas las de la parte 1 y las del ADR 005. Se agrega: ¿es correcto conservar indefinidamente
el último registro de consentimiento mientras exista el expediente?
