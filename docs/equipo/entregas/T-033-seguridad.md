# T-033.6 · Revisión de seguridad de la reserva en vivo · seguridad

**Veredicto:** aprobado con condiciones. Sin hallazgos críticos ni altos. Sin cambios en `src/`.
Esto no es asesoría legal: lo que depende de interpretar la LFPDPPP va como pregunta para el dueño y su abogado.

## Cambio
- `playwright.live.config.ts`: la configuración se niega a cargar si no recibe la base temporal que entrega
  `scripts/live-stack.mjs`. Así las pruebas en vivo no pueden correrse a mano contra cualquier app que escuche
  en el puerto 3200. La configuración demo sigue igual (`testIgnore: "live/**"`).

## Revisado y correcto
- **Candados contra producción:** el script aborta con cualquier `.env*` (salvo el de ejemplo); quita del
  entorno de los procesos hijos toda variable de Supabase, `NEXT_PUBLIC_*`, `PG*`, `PGRST_*` y `DATABASE_URL`, y
  fuerza las propias. Antes de las pruebas exige `mode: "live"` y el host local exacto en `/api/health`. El
  acceso de dueño de las pruebas solo acepta un socket local.
- **Solo local:** Postgres sin TCP (socket en carpeta temporal privada), PostgREST, proxy y app en `127.0.0.1`;
  sin servidor de administración de PostgREST. Todo se apaga y se borra al salir.
- **Rol `authenticator`:** sin superusuario, `noinherit`, solo `anon` y `authenticated`; solo en la base temporal.
- **Secretos efímeros:** el secreto JWT solo vive en el entorno de PostgREST; no se escribe ni se imprime. La clave
  anónima de la corrida queda en `.next` y puede aparecer en el reporte de Playwright (dentro de los archivos JS):
  aceptado, porque solo vale 2 h contra una base que ya no existe y su secreto se descarta.
- **Cadena de suministro:** PostgREST de una sola URL oficial, solo HTTPS, sha256 fijado y comprobado en cada
  corrida antes de extraer; se extrae solo el binario en una carpeta nueva. Acciones de CI fijadas por SHA
  (las mismas del job existente). El job `en-vivo` hereda `contents: read`, no usa secretos y no persiste credenciales.
- **Formularios (`submit-without-reset`):** la casilla del aviso empieza desmarcada y solo cambia por la acción del
  paciente; tras un error conserva su propia elección (no la marca el sistema). Sin JS el formulario sigue
  enviándose por `action`. Ningún formulario depende del nombre del botón de envío.
- **Repo público:** nada explotable en los archivos nuevos; solo datos ficticios.

## Condiciones
1. **Antes de fusionar:** contrastar el sha256 de PostgREST con una segunda fuente (el resumen que GitHub publica
   del archivo de la versión). Desde aquí no hubo acceso a la API; hoy el valor viene de una sola descarga.
2. Ver el job `en-vivo` en verde en GitHub (pendiente de `qa`).

## Recomendaciones (no bloquean)
- `.next` queda compilado contra la pila local tras la corrida. Falla cerrado (apunta a un puerto local que ya no
  existe) y los despliegues compilan desde el código, pero conviene recompilar antes de `npm start`, como dice el README.
- Tras "Actualizar y reintentar" por versión del aviso desactualizada, la casilla sigue marcada (ya pasaba antes
  de este cambio). **Pregunta para el dueño y su abogado:** si cambia el texto del aviso, ¿debe el paciente volver a
  marcar la casilla? Si sí, `frontend` puede desmarcarla ante ese error.

## Preguntas para el dueño
La de la casilla tras un cambio de aviso (arriba).
