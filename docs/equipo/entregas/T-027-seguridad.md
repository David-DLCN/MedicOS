# T-027.2 · Guía de despliegue en Vercel · seguridad

**Estado:** hecha (en revisión). T-027.5 y T-027.6 siguen bloqueadas.
**Archivos cambiados:** `docs/despliegue/vercel.md` (nuevo), esta nota. Sin `vercel.json` (T-027.5).

**Qué hice:** guía para el dueño, legible en celular (listas y pasos, sin tablas): orden de
migraciones con `20261214000000_role_statement_timeouts.sql` antes de abrir rutas públicas, variables
solo por nombre y solo en *Production*, vistas previas en demo, reglas del firewall por grupo de rutas,
modo de desafío como interruptor, límites de Auth de Supabase, Hobby vs Pro marcado **NO VERIFICADO**,
lista de comprobación tras el primer despliegue y preguntas abiertas.

**Decisiones:**
- **Umbrales fuera del repositorio** (ADR 007 y tablero): la guía nombra las reglas A a E y el
  criterio (generosos por IP compartida; más estrictos en envíos que en lecturas; nunca por debajo del
  uso de una familia en un consultorio). Los números van solo en el resumen al líder técnico y el dueño
  los captura en el panel.
- Acción de las reglas: denegar con 429, empezando en modo registro unos días. Nunca desafío permanente.
- Se agrega `/login` (envíos de inicio de sesión, registro y restablecer) al bloque de rutas públicas,
  además de las cinco del ADR 007.
- Bloque `<!-- rutas-publicas:inicio -->` / `<!-- rutas-publicas:fin -->`: una ruta por línea dentro de
  un bloque `text`, `*` = un segmento dinámico. Para la prueba 4 de T-027.4.
- Sin caché en el borde para HTML (ADR 007): nonce por petición y enlaces con datos de un paciente.
- Variables de Supabase solo en *Production*; vistas previas en demo salvo proyecto de pruebas con
  protección de despliegues.

**Cómo lo verifiqué:** lectura de ADR 003/004/007, T-007, `src/middleware.ts` (`PUBLIC_PREFIXES`),
`src/lib/supabase/env.ts`, `/api/health`, `.env.example` y el README. Cada ruta del bloque existe en
`src/app` y empieza con un prefijo público. Documentación de Vercel **no consultada** (bloqueada).

**Pendiente / riesgos:** nada de Vercel verificado (planes, nombres de menús, modo registro, dónde se ve
`maxDuration`). Revisar la guía a 390 px en GitHub. Aviso de privacidad y encargados: pregunta legal.

**Solicitudes:** `qa`: leer el bloque de rutas como se describe arriba (incluye `/login`). `arquitecto`
(T-027.7): enlazar la guía desde el README.

**Preguntas para el dueño:** las de la sección 9 de la guía. Esto no es asesoría legal.
