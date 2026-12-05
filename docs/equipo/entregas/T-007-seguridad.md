# T-007 · Encabezados de seguridad (CSP, HSTS, frame-ancestors, Referrer-Policy) · seguridad

**Estado:** hecha (en revisión).
**Archivos cambiados:** `next.config.ts`, `src/middleware.ts`, `src/app/layout.tsx` (cambio mínimo de
`frontend`, explicado abajo), esta nota y la fila de T-007 en el tablero.

**Qué hice:**
- `next.config.ts`, para toda respuesta (archivos estáticos incluidos): `Strict-Transport-Security`
  (2 años, `includeSubDomains`, sin `preload`; solo en producción), `X-Content-Type-Options: nosniff`,
  `X-Frame-Options: DENY` (respaldo de `frame-ancestors`), `Referrer-Policy: same-origin`,
  `Permissions-Policy` que apaga cámara, micrófono, ubicación, captura de pantalla, pagos, USB, serie,
  HID, MIDI, sensores y Topics, y `Cross-Origin-Opener-Policy: same-origin`. Se quita `X-Powered-By`.
- `src/middleware.ts`: `Content-Security-Policy` con un nonce nuevo por petición. Scripts: solo los que
  llevan el nonce (Next.js lo pone en los suyos) y lo que estos cargan (`'strict-dynamic'`).
  Estilos: `'self' 'unsafe-inline'`. Imágenes: `'self' data: blob:`. Fuentes: `'self'` (Inter se
  sirve localmente con `next/font`). Red: `'self'` más el origen del proyecto de Supabase cuando está
  configurado. Sin plugins (`object-src 'none'`), sin `<base>`, formularios solo al propio sitio,
  sin marcos y `frame-ancestors 'none'`. En `next dev` se agregan `'unsafe-eval'` y websockets para
  la recarga en caliente; nunca en producción. La política se pone también en las redirecciones.
- `src/app/layout.tsx`: `await connection()` en el layout raíz para que todas las páginas se generen
  por petición. Sin esto, las páginas prerenderizadas salen sin nonce y el navegador bloquea sus
  scripts (comprobado: `/privacidad` quedó sin hidratar en una compilación intermedia).

**Por qué así:**
- Nonce y no hashes: los scripts en línea de Next.js llevan los datos de cada página y cambian con
  cada respuesta en las páginas dinámicas, que ya eran la mayoría. Los hashes solo servirían para las
  pocas páginas estáticas y obligarían a calcularlos después de cada compilación.
- `'unsafe-inline'` en estilos: los atributos `style` que se generan en el servidor (componentes y
  gráficas de `recharts`) no pueden llevar nonce. El riesgo de inyectar estilos es mucho menor que el
  de scripts, que siguen estrictos.
- `Referrer-Policy: same-origin`: los enlaces de cita y de factura llevan un token en la ruta; ningún
  sitio externo (por ejemplo, el mapa) recibe la dirección de origen.
- Supabase en `connect-src`: hoy el navegador no habla con Supabase (todo pasa por el servidor); se
  deja el origen del proyecto para los documentos en Storage (T-014). No se agrega `wss:` porque no se
  usa realtime.
- No hay widget pensado para incrustarse en otros sitios: el de reserva vive en la página del médico.
  Por eso `frame-ancestors 'none'`.

**Impacto en el build:** 10 rutas pasan de estáticas (○) a dinámicas (ƒ): `/_not-found`, `/dashboard`,
`/onboarding`, `/privacidad`, `/restablecer`, `/settings` y sus cuatro subpáginas. Las del panel y
`/onboarding` solo eran estáticas en modo demo; con Supabase dependen de la sesión y ya eran
dinámicas. El costo real son 3 páginas de contenido fijo, que se generan en milisegundos. Siguen
estáticos `/robots.txt` y `/opengraph-image`. El tamaño de JavaScript no cambia.

**Cómo lo verifiqué:**
- `npx tsc --noEmit` y `npm run lint` sin errores; `npm test`: 280 en verde; `npm run build` correcto
  antes y después (comparación de rutas arriba).
- `npm run start` y Playwright (escritorio y 390 px): inicio, directorio, perfil de un médico,
  reserva demo completa hasta la página de la cita, privacidad, panel, citas, pacientes y ficha,
  finanzas (gráfica y tooltip), ajustes (perfil, sitio web, integraciones), importación de un `.ics`
  ficticio, subir y abrir un documento local en pestaña nueva, página 404. Todas hidratan; **cero**
  violaciones de CSP y cero errores de consola, salvo los 404 esperados (ruta inexistente y el
  `favicon.ico`, que no existe desde antes).
- `next dev`: cero violaciones (HMR funciona); sin HSTS.
- Compilación con una URL de Supabase ficticia: la política incluye su origen, las redirecciones a
  `/login` llevan CSP y `/login` carga sin violaciones.
- `curl -sI` en páginas y en archivos de `/_next/static`: encabezados presentes; el nonce no se
  filtra en otros encabezados.
- `npm audit --omit=dev`: sigue el aviso de PostCSS dentro de Next (ya registrado en T-001).

**Pendiente / riesgos:**
- Probar con un proyecto real de Supabase (inicio de sesión, cookies de sesión) cuando exista.
- Sin reporte de violaciones (`report-to`): conviene agregarlo con el monitoreo de T-008.
- Al integrar captcha (T-002), pagos (T-017) o Storage (T-014) habrá que ampliar la política
  (`script-src`/`frame-src`/`connect-src`/`img-src` y `payment` en `Permissions-Policy`) en este
  mismo archivo; pídanlo a `seguridad`.
- Abrir un PDF subido en pestaña nueva hereda la política; Chromium sin interfaz no muestra PDF, así
  que conviene revisarlo a mano en un navegador de escritorio.

**Solicitudes a otros agentes:**
- `frontend`: revisar el cambio de una línea en `src/app/layout.tsx` (no quitar `connection()`
  mientras la CSP use nonce). Opcional: agregar un `favicon` (hoy responde 404).
- `qa`: en T-010 (punta a punta), fallar la prueba ante cualquier evento `securitypolicyviolation`.

**Preguntas para el dueño del producto:**
- `includeSubDomains` en HSTS obliga a HTTPS en todos los subdominios del dominio final. ¿Habrá algún
  subdominio sin HTTPS? Si no, más adelante se puede pedir la lista `preload`.
- ¿Se quiere ofrecer un widget de reserva para incrustar en el sitio propio del médico? Hoy no existe
  y la política lo impide; habilitarlo sería una decisión de producto.

Esta nota no es asesoría legal.
