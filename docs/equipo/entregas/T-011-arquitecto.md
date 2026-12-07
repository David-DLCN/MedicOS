# T-011 y T-009.7 · README y docs a la arquitectura actual · arquitecto

**Estado:** hecha (en revisión). Sin commit.
**Archivos cambiados:** `README.md` (reescrito), `docs/arquitectura.md` (nuevo),
`docs/equipo/TABLERO.md` (filas T-009.7 y T-011), esta nota.

**Qué hice:**
- `README.md`: estado real, dos modos y cómo se elige, mapa de `src/`, fachada de datos, zona horaria
  (ADR 001), bitácora (ADR 002), encabezados y CSP con nonce, las 6 migraciones en orden, RLS y permisos
  por columna, cómo aplicarlas, `pg_cron`, comandos, variables por nombre, CI y equipo.
- `docs/arquitectura.md`: tabla de rutas, flujo de datos, detalle de zona horaria, bitácora (con las
  reglas para código nuevo), encabezados, funciones del producto y temas pendientes.
- Quité del README lo que ya no era cierto: "no hay backend ni autenticación", "/ redirige a
  /dashboard", hora fija Monterrey UTC−6, "zonas por consultorio llegarán con el backend", paleta de 4
  colores, autenticación como decisión abierta.

**Cómo lo verifiqué:** cada comando documentado existe en `package.json` (`dev`, `build`, `lint`,
`test`, `test:coverage`, `test:db`); variables tomadas de `process.env` en `src/` y `tests/db/`; rutas
y archivos citados comprobados con búsqueda en el repositorio; CI contra `.github/workflows/ci.yml`.
Sin secretos, URLs privadas ni detalles explotables.

**Pendiente / riesgos:**
- El README no da conteos de pruebas (cambian con cada tarea).
- Cuando T-026 agregue límites de frecuencia, sumar una línea en "Encabezados de seguridad" o en
  la sección de rutas públicas de `docs/arquitectura.md`, y la migración nueva a la tabla del README.
- `docs/guia-de-diseno.md` y `docs/integraciones/doctoralia.md` no se tocaron (no citan nada obsoleto
  de la arquitectura).

**Corrección pedida por `revisor` (incluye T-026.6):**
- `README.md`: `tests/lib` en el mapa de pruebas; fila de `20261208000000_link_rate_limit` en la tabla
  de migraciones; aplicar después de `access_log` y en el mismo despliegue que el código de T-026.
- `docs/arquitectura.md`: límite por enlace en las funciones con token (enlace al ADR 003) y ventana
  de duplicados de los enlaces a 60 min en la bitácora.
- ADR 003 pasa a **aceptada**. `TABLERO.md`: T-026.6 en revisión.
- Comprobado: la migración, `tests/lib/rate-limit.test.ts`, `PublicLinkResult` y el 429 del `.ics`
  existen; ventanas de 1 min (app) y 60 min (enlaces) tomadas de las migraciones. Sin comandos nuevos.

**Solicitudes a otros agentes:** `revisor`: revisar textos.
**Preguntas para el dueño del producto:** ninguna nueva (sigue pendiente activar `pg_cron`).
