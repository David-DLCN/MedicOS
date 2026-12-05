# T-021 y T-005 · Permisos por columna en `doctors`/`clinics` y pruebas de RLS · seguridad

**Estado:** hecha. Veredicto: **aprobado con observaciones** (ninguna bloquea T-021 ni T-005).
**Archivos cambiados:** esta nota.

**Qué revisé:**
- `20261206000000_restrict_doctor_clinic_updates.sql`: cierra el hallazgo medio de T-001. El rol de
  la app solo actualiza las columnas que escribe Ajustes (16 de `doctors`, 4 de `clinics`); las
  llaves, el vínculo con el consultorio, el usuario, el correo y la fecha de alta quedan fuera. Sin
  alta ni borrado directos en ambas tablas. El trigger `doctors_lock_identity` protege el vínculo
  aunque un permiso futuro lo reabra, y la política de edición de `clinics` valida la fila nueva.
  La lista coincide con lo que mandan `settings/actions.ts` y `settings/website-actions.ts`; el
  alta (`create_my_practice`) y la reserva pública no se ven afectadas.
- Tablas "solo del médico": las llaves foráneas compuestas con `doctor_id` (citas, cobros,
  facturas) impiden que una fila propia apunte a un paciente, tipo de consulta, cita o cobro de
  otro consultorio, al crear y al editar. No hace falta un arreglo para T-021.
- T-005: las pruebas cubren lectura, alta, edición, borrado y cambio de dueño en las ocho tablas,
  los permisos por columna y el trigger. Arnés, stub y semilla: solo datos ficticios, sin llaves;
  el Postgres temporal escucha únicamente en un socket local dentro de una carpeta privada.
- CI: permisos `contents: read`, disparador `pull_request` (sin secretos para forks), sin secretos.
- `pg` y `@types/pg`: sin avisos en `npm audit`.

**Cómo lo verifiqué:** lectura de las cinco migraciones y de las acciones que escriben en
`doctors`/`clinics`; `npm run test:db` (193 en verde); pruebas exploratorias propias contra el
mismo arnés, fuera del repositorio; `npm audit` y `npm audit --omit=dev`.

**Pendiente / riesgos (defensa en profundidad, prioridad baja):**
- Los tokens de los enlaces públicos (cita y autofactura) deberían generarse siempre en la base y
  no poder fijarse ni cambiarse desde la app.
- Una función auxiliar del slug sigue disponible para usuarios con sesión y la app no la usa;
  conviene retirarle el permiso.
- Coherencia dentro del mismo consultorio: el paciente de un cobro o factura debería coincidir con
  el de su cita o cobro.
- Pruebas: agregar casos de referencias cruzadas que faltan (tipo de consulta, cobros y facturas,
  al crear y al editar), probar el `with check` de `clinics` por comportamiento y comprobar el tipo
  de error esperado (permiso denegado) en las pruebas de columnas.
- CI: fijar la versión exacta de npm, `persist-credentials: false` en `checkout`.
- `npm audit`: siguen los avisos previos (PostCSS dentro de Next en producción; ESLint en
  desarrollo). `pg` no agrega ninguno.

**Solicitudes a otros agentes:**
- `backend-supabase` (tarea nueva, P2): tokens públicos generados e inmutables; retirar el permiso
  de la función auxiliar del slug; llaves compuestas para la coherencia paciente-cita-cobro.
  Detalle entregado al líder técnico.
- `qa`: los casos de prueba y ajustes de CI de arriba (pueden entrar en T-005 o T-006).

**Preguntas para el dueño del producto:** ninguna. Esta revisión no es asesoría legal.
