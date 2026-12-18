# T-031 · Consentimiento en consultorio y revocación desde el panel · seguridad

## T-031.1 · Revisión del ADR 006 (diseño)

**Estado:** hecha (revisión de diseño). **Veredicto: aprobado con cambios.** El ADR 006 puede pasar a
"aceptada (pendiente de implementar)" cuando el `arquitecto` incorpore los cambios requeridos de abajo
(R1 a R9). Ninguno cambia la regla elegida; son precisiones del contrato.
**Archivos cambiados:** esta nota. No toqué el ADR, el plan, el aviso ni código. Sin commit.
**Qué hice:** leí `AGENTS.md`, ADR 005 y 006, `entregas/T-031-arquitecto.md`, `entregas/T-003-seguridad.md`
(parte 2), la migración `20261210000000_privacy_consents.sql` (incluida `book_appointment`),
`record_view` y `current_doctor_id` en las migraciones previas, `src/lib/domain/privacy.ts`, el mapper de
Supabase y el aviso `/privacidad`. Revisé la regla de estado, la ruta pública, las funciones
`security definer`, la purga, la bitácora, las políticas legales y las opciones de las preguntas 3 y 5.
**Cómo lo verifiqué:** lectura de diseño y código, y una comprobación a mano de la invariante de la purga
(abajo). No hay código que probar en esta entrega.

> Este documento no es asesoría legal. Lo que depende de interpretar la ley queda como pregunta para el
> dueño del producto y su abogado.

### Lo que cumple

- **Requisito de T-003 (parte 2):** cumplido. El estado vigente y la purga ponderan la confianza de cada
  evento; ya no cuenta solo el más reciente. Con la política provisional (`in_clinic`), una reserva en línea
  sin verificar no restablece una revocación y un evento de menor confianza no sustituye a uno de mayor
  confianza como prueba.
- **Revocar siempre surte efecto:** dirección conservadora, correcta.
- **Empates:** a igual hora la revocación prevalece; desempate final por `id`, igual en SQL y en TypeScript
  (la comparación de uuid en Postgres coincide con la de texto en minúsculas).
- **Carreras:** el candado por médico serializa revocación y reserva; la comprobación de "ya revocó" va
  después del candado. El resultado de la carrera descrita en "Riesgos aceptados" es el conservador.
- **Funciones del panel:** `recorded_by = auth.uid()`, médico desde `current_doctor_id()`, canal, evento,
  fecha y verificación fijos; solo el paciente y la versión vienen de parámetros, y ambos se validan. Mismo
  error para paciente inexistente y de otro consultorio. Idempotentes. `search_path = ''`, `revoke all` a
  todos y `grant execute` solo a `authenticated` (necesario: el arnés reproduce los privilegios por defecto
  de Supabase).
- **Funciones internas** (confianza, políticas, `privacy_consent_current`): sin `execute` para ningún rol de
  la app ni `service_role`. Importante porque `privacy_consent_current` recibe el médico como parámetro.
- **Purga:** comprobé que la invariante "purgar no cambia el estado" se cumple con la regla de §3 al quitar
  cualquier conjunto de eventos que no sean el que decide ni el más reciente. La prueba depende de que
  **todas las revocaciones tengan la misma resistencia** (ver R6).
- **Bitácora:** sin cambio de esquema; etiqueta neutra; actor y origen `app`. Sin datos nuevos.
- **Datos mínimos:** sin texto libre, sin motivo de revocación, sin nombres ni IP. Bien así: no se debe
  agregar un campo de motivo.
- **Preguntas legales:** cada una en una función de política con valor conservador y falla cerrada;
  `revocation_erases` solo admite `false` y no borra nada por accidente.
- **Aviso:** sigue siendo coherente con la fase A (revocar en el consultorio; revocar no borra; se conserva
  el más reciente: la purga nueva conserva igual o más).

### Hallazgos

**Alto**

1. **Errores de evaluación que dependen del historial de un paciente.** El recorrido falla cerrado
   (`invalid_consent_trust`, `invalid_consent_policy`), y eso está bien, pero el diseño debe garantizar que
   esos errores solo puedan venir de la configuración global y nunca de las filas de un paciente concreto,
   tanto en la reserva pública como en la purga (una fila inválida no debe detener la purga de todos).
   Arreglo en R1 y R2.
2. **La revocación se liga a una ficha, no a la persona.** La reserva reutiliza la ficha solo con
   coincidencia exacta (ADR 004 §8); si la misma persona termina con otra ficha, la revocación no se ve en
   ella y el médico vería "consiente". El ADR afirma la garantía sin esta salvedad. Arreglo en R3 (riesgo
   aceptado explícito y aviso en el panel, nunca en la ruta pública).

**Medio**

3. **Precisión de la hora distinta en SQL y TypeScript.** `occurred_at` guarda microsegundos; el mapper de
   Supabase la convierte con `Date` (milisegundos). Dos eventos en el mismo milisegundo pueden ordenarse
   distinto en la base y en la tarjeta, y el juego de casos compartido no lo detecta. Arreglo en R4.
4. **Solo el consultorio debe poder revocar, también en el esquema.** Hoy solo lo garantiza que la única
   función que escribe `revoked` fija `in_clinic`. Una vía futura de revocación (enlace, WhatsApp) sin
   verificar sería una forma de sabotaje del consentimiento de otra persona. Arreglo en R5.
5. **Relajar la política es retroactivo.** Pasar de `in_clinic` a `verified` o `any_booking` restablecería
   de golpe revocaciones que el médico vio con reservas "sin efecto". Endurecerla es retroactivo y
   conservador (aceptable); relajarla no. Arreglo en R6.
6. **Efectos de la revocación sin definir.** El ADR registra la revocación pero no dice qué deja de pasar
   (recordatorios, expediente, nuevas reservas). Sin eso, "revocó" es solo una etiqueta. Arreglo en R7.
7. **En la fase A una revocación es irreversible desde el panel** (hasta la fase B, solo con una migración).
   Un paciente que revoca y luego quiere volver a consentir no tiene cómo hacerlo. Es una decisión del dueño,
   no un defecto de seguridad. Arreglo en R8.
8. **Opciones de las preguntas 3 y 5 con requisitos de seguridad no escritos.** Arreglo en R9.

### Cambios que pido al ADR 006 y al plan (para el `arquitecto`)

- **R1 · Fallas cerradas, globales.**
  - `privacy_consent_needs_new` valida `privacy_consent_restore_policy()` **al inicio**, junto con
    `privacy_consent_policy()` y antes de cualquier salida temprana (paciente nuevo o `per_booking`). Así un
    valor inválido hace fallar todas las reservas por igual, no según el paciente.
  - `purge_privacy_consents` valida las políticas al inicio (falla toda la purga, de forma visible).
  - Agregar a la migración de la fase A restricciones `check` en `privacy_consents` para que ninguna fila
    guardada pueda hacer fallar `privacy_consent_trust`: `in_clinic` no admite versión `legacy`; e
    `in_clinic` solo con `verification = 'unverified'` (así `verification` sigue significando solo la
    verificación del celular, como dice §1). Las filas actuales las cumplen.
  - Caso de qa: con una política inválida, la reserva da el mismo error para paciente nuevo y existente.
- **R2 · Ruta pública.** Escribir en §5 como regla: ningún error, salida temprana ni rama de
  `book_appointment` depende del estado o de la confianza del historial de un paciente; con
  `reuse_previous`, el único efecto del estado es insertar o no un evento, y la respuesta es la misma.
  Cualquier función pública futura que lea `privacy_consents` (recordatorios, enlaces) pasa por revisión de
  `seguridad`.
- **R3 · Ficha, no persona.** Agregar a "Riesgos aceptados": la revocación aplica a la ficha; si la misma
  persona tiene otra ficha, no se refleja. Mitigación propuesta como tarea aparte (panel, con sesión): en la
  ficha, aviso discreto cuando otra ficha del mismo consultorio con el mismo celular y fecha de nacimiento
  tiene una revocación vigente. Nunca en la ruta pública. Pregunta al dueño si la quiere antes de datos
  reales.
- **R4 · Misma precisión.** El orden único de §3 compara la hora **truncada a milisegundos** en SQL
  (`date_trunc('milliseconds', occurred_at)`), luego `revoked` después de `granted`, luego `id`; el dominio
  usa el mismo orden. Aplica a `privacy_consent_current`, la purga y `sortConsents`. Caso de qa: dos eventos
  con distinta hora dentro del mismo milisegundo dan el mismo resultado en SQL y en el dominio.
- **R5 · Revocar solo en consultorio.** `check (event <> 'revoked' or channel = 'in_clinic')` en la migración
  de la fase A. Cualquier canal nuevo de revocación requiere su propio ADR con verificación y revisión de
  `seguridad`; quitar el `check` forma parte de esa tarea.
- **R6 · Cambiar la política.** En §2: endurecer (hacia `in_clinic`) puede ser retroactivo; relajar exige su
  propia tarea con efecto solo hacia adelante (fecha de vigencia) y repetir la prueba de la invariante de la
  purga, que hoy depende de que todas las revocaciones tengan la misma resistencia. Lo mismo para la opción
  5B y la subpregunta de los 18 años (ver R9). Las pruebas A19/A20 deben seguir corriendo con las tres
  políticas.
- **R7 · Efectos de la revocación.** Sección nueva en el ADR, como pregunta para el dueño y su abogado,
  con valor provisional: la fase A solo registra y muestra el estado; no bloquea reservas ni la lectura del
  expediente. Cuando existan recordatorios (integraciones), se decidirá si se suspenden para un paciente
  revocado, consultándolo **en el servidor** y sin cambiar nada visible en la ruta pública. Preguntar
  también si la revocación puede ser parcial (por finalidad); si sí, la variante de casilla separada (`scope`)
  aplica también a las revocaciones.
- **R8 · Fase A sin forma de corregir.** Dejar como pregunta explícita para el dueño (fase A sola implica que
  una revocación no se puede deshacer desde el panel hasta la fase B) y, en el plan, el procedimiento: la
  corrección por migración la hace solo el dueño de la base, con registro en la nota de entrega y sin datos
  del paciente en el repositorio.
- **R9 · Requisitos de las opciones 3 y 5** (no eligen nada; se agregan a la tabla de §8):
  - **3B:** `privacy_consent_health_ok` no recibe el médico como parámetro si la ejecuta `authenticated`
    (lo toma de `current_doctor_id()`), o queda interna; si no, un médico podría consultar el estado de
    pacientes de otro consultorio. Pregunta legal: si el bloqueo aplica a crear datos clínicos o también a
    leer el expediente ya existente (la conservación del expediente puede ser obligatoria aunque se revoque).
  - **3C-2:** la función valida que el documento sea del mismo médico y paciente; el documento no se puede
    borrar mientras exista el evento que lo cita (si no, se pierde la prueba); su lectura deja línea en la
    bitácora. Pregunta legal: si la imagen de una firma es un dato sensible.
  - **Variante `scope`:** cambia la firma de `book_appointment`; se borra la anterior, como en ADR 004 §7.
  - **5A:** valores de catálogo validados en la base; sin nombres del representante; la respuesta pública no
    cambia según lo elegido.
  - **5B:** `subject_was_minor` se fija al insertar y la confianza la lee de la fila, nunca recalculada.
  - **5C:** tabla nueva con RLS por consultorio, trigger de bitácora, permisos explícitos y cambio del aviso.
  - **Subpregunta de los 18 años:** el estado pasaría a depender del reloj; exige revisar de nuevo la
    invariante de la purga y el espejo (que hoy es puro).
- **Menores (no bloqueante):** en `privacy_consent_revoke`, bloquear la fila del paciente (`for share`)
  junto a la validación, y fijar el origen de la bitácora en la propia función (`set medicos.access_origin =
  'app'`) en lugar de depender de que no esté puesto. Escribir en el ADR la expresión exacta del candado
  (la misma de `book_appointment`). `currentConsent` sin política debe usar
  `PRIVACY_CONSENT_RESTORE_POLICY`, nunca "el más reciente".

### Aviso de privacidad

- **Fase A:** no hace falta cambiarlo.
- **Fase B (lo ajusta `seguridad` en T-031.11):** hoy se dirige a "pacientes que agendan en línea" y describe
  solo el registro en línea. Borrador para el abogado, sin aplicar:
  > Si aceptas o revocas tu consentimiento en el consultorio, guardamos un registro con la fecha, la versión
  > del aviso y el usuario del consultorio que lo registró. Revocar también queda registrado.
- Habrá que decidir cómo se muestra el aviso a quien nunca reservó en línea (impreso o en pantalla en el
  consultorio) y qué versión se registra.

**Pendiente / riesgos:** la implementación sigue sin empezar. Al revisar la fase A (T-031.7) comprobaré R1 a
R5 en la migración y las pruebas, y correré `npm audit --omit=dev`.
**Solicitudes a otros agentes:**
- `arquitecto`: incorporar R1 a R9 al ADR 006 y al plan (casos de qa nuevos de R1 y R4).
- `qa`: además de A1–A24, los casos de R1 (misma respuesta con política inválida), R4 (mismo milisegundo) y
  R5 (el `check` rechaza una revocación fuera del consultorio); la mutación "quitar el `check` de R5" debe
  romper una prueba.
- `backend-supabase` y `dominio`: no empezar hasta que el ADR tenga R1, R4 y R5.

**Preguntas para el dueño del producto** (con su abogado; no es asesoría legal):
1. ¿Qué deja de pasar cuando un paciente revoca (recordatorios, nuevas reservas, uso del expediente)? ¿La
   revocación puede ser solo para algunas finalidades? (R7)
2. ¿Acepta lanzar la fase A sabiendo que, hasta la fase B, una revocación no se puede corregir ni deshacer
   desde el panel? (R8)
3. ¿Quiere el aviso en el panel cuando otra ficha de la misma persona tiene una revocación, antes de recibir
   datos reales? (R3)
4. Si se elige 3B: ¿el consentimiento en consultorio condiciona crear datos clínicos, o también leer el
   expediente ya existente? (R9)

## T-031.7 · Revisión de la fase A

**Estado:** hecha. **Veredicto: aprobada.** Sin hallazgos críticos ni altos en el cambio; dos puntos
medios que no bloquean (uno anterior a T-031) y dos menores.
**Archivos cambiados:** esta nota. Sin commit.
**Qué revisé:** la migración `20261212000000_privacy_consent_trust.sql`, `revokePrivacyConsent` en
`src/features/patients/actions.ts`, `privacy-consents-card.tsx`, `revoke-consent-form.tsx`,
`src/lib/domain/privacy.ts`, `mock/consents.ts`, `mock/activity.ts`, el cambio de la ficha y las notas
`T-031-backend-supabase.md` y `T-031-qa.md`, contra el ADR 006, el plan y R1 a R9.
**Cómo lo verifiqué:** lectura del código y de las migraciones anteriores (`book_appointment`, permisos de
`privacy_consents`, `create_patient`); `npm audit --omit=dev`. Las suites (tsc, lint, 696 de unidad, 755 de
base, build, 40 e2e) las corrió el líder; las mutaciones M1 a M7 de qa cubren R1, R4 y R5.

> Este documento no es asesoría legal.

### Lo que cumple

- **R1:** `privacy_consent_needs_new` valida las dos políticas antes de cualquier salida temprana; la purga
  y la revocación también, al inicio. Los cuatro `check` impiden guardar una fila que haga fallar el cálculo
  de confianza, así que los errores de evaluación solo vienen de la configuración global.
- **R2:** `book_appointment` no cambia; el estado solo decide si se inserta un evento y la respuesta es la
  misma. Ninguna función nueva se puede llamar con la llave pública.
- **R4:** el mismo orden (hora truncada a milisegundos, la revocación después en empate, luego id) en el
  estado, la purga y el dominio.
- **R5:** `check` que limita la revocación al consultorio, con prueba que falla si se quita.
- **Revocación:** `security definer`, `search_path = ''`, origen `app` fijado en la función, solo
  `authenticated`; médico desde la sesión; paciente bloqueado `for share` y comprobado en su consultorio,
  mismo error si no existe o es de otro; versión validada; candado igual al de la reserva y comprobación de
  "ya revocó" después del candado; idempotente. Orden de candados compatible con la reserva y el alta manual.
- **Funciones internas** (confianza, políticas, estado vigente): sin `execute` para ningún rol de la app ni
  `service_role`. La purga y `privacy_consent_needs_new` conservan sus permisos.
- **Purga:** conserva el evento que decide y el más reciente de cada paciente que existe; el trigger de
  conservación sigue protegiendo lo reciente.
- **Action:** demo sin tocar la base; id validado en el servidor; la versión la pone el servidor; la
  casilla se exige en el servidor; al log solo el código, nunca ids ni mensajes libres.
- **Decisiones de backend fuera del contrato:** las tres son conservadoras y las acepto (exigir `unverified`
  también en consultorio; la purga valida la política de borrar; id mal formado = paciente desconocido).
- **Tarjeta y demo:** sin datos reales ni campos nuevos; la reserva posterior a la revocación se marca "sin
  efecto"; el formulario solo aparece si el estado no es "revocó".

### Hallazgos

**Medio (no bloquean)**

1. **Dependencias:** `npm audit --omit=dev` reporta una vulnerabilidad alta en `postcss` incluida dentro de
   `next` (y la moderada de `next` que depende de ella). Es anterior a T-031 y afecta al procesamiento de CSS
   en el build, no a entradas de usuarios en tiempo de ejecución. Arreglo: tarea aparte para subir `next` a
   una versión corregida, con build y e2e completos.
2. **Costo de la purga:** calcula el estado vigente por cada fila candidata. Con el lote acotado y la
   ejecución solo por `service_role` es aceptable hoy; si crece el volumen, calcular el estado una vez por
   paciente dentro del lote (tarea de `backend-supabase`, sin cambiar el resultado).

**Menor**

3. La tarjeta lanza un error si encontrara una combinación de confianza inválida; los `check` lo impiden,
   así que es una falla cerrada aceptable.
4. Recordatorio para la fase B: cualquier nueva función que lea `privacy_consents` desde una ruta pública o
   que permita consentir desde el panel pasa por revisión de `seguridad` (R2, R5).

### Preguntas legales que siguen abiertas (para el dueño y su abogado; letras del tablero)

- **(a)** ¿Qué restablece un consentimiento tras una revocación? Provisional: solo uno en consultorio.
- **(b)** ¿Quién revoca o consiente por un menor o representado, y se registra? Provisional: no se registra.
- **(d)** ¿Qué deja de pasar al revocar y se puede revocar solo una finalidad? Provisional: solo se registra
  y se muestra.
- **(e)** ¿Acepta lanzar la fase A sabiendo que una revocación no se deshace desde el panel hasta la fase B?
- **(f)** ¿Quiere un aviso en el panel cuando otra ficha de la misma persona tiene una revocación vigente?

**Aviso de privacidad:** la fase A no lo cambia; el ajuste queda para T-031.11 (fase B).
**Solicitudes a otros agentes:** líder técnico: crear la tarea de actualizar `next` (hallazgo 1).
