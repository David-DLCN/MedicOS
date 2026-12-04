# Equipo de agentes de MedicOS

MedicOS se trabaja con un **líder técnico** (la sesión principal de Claude Code) y nueve agentes
especialistas en `.claude/agents/`. Este archivo es el protocolo que todos siguen.

## Cómo se comunican

Los agentes **no se hablan directamente**: un agente no puede llamar a otro. Se coordinan de dos
maneras:

1. **El líder técnico reparte el trabajo.** Lee el tablero, llama al agente que toca, recibe su
   resumen y decide el siguiente paso (otro agente, revisión, pruebas o preguntarte a ti).
2. **Archivos compartidos en `docs/equipo/`.** Todo lo que un agente necesita saber de otro
   está escrito aquí:

| Archivo | Para qué |
|---|---|
| `TABLERO.md` | Lista de tareas: ID, dueño, estado y dependencias. Fuente de verdad. |
| `entregas/T-XXX-<agente>.md` | Nota de entrega al terminar una tarea (formato abajo). |
| `decisiones/NNN-titulo.md` | Decisiones de arquitectura (ADR) que todos deben respetar. |

## El equipo

| Agente | Se encarga de | Archivos que le pertenecen |
|---|---|---|
| `arquitecto` | Diseña soluciones, divide tareas, escribe ADR y mantiene el tablero | `docs/equipo/`, `README.md`, `docs/` |
| `frontend` | Pantallas del paciente y del médico, accesibilidad, guía de diseño | `src/app/**` (páginas), `src/components/**`, `src/features/**/*.tsx` |
| `backend-supabase` | Esquema, migraciones, RLS, funciones SQL, fuentes de datos, server actions | `supabase/**`, `src/lib/data/**`, `src/features/**/actions.ts` |
| `dominio` | Reglas del negocio puras: disponibilidad, fechas, dinero, métricas | `src/lib/domain/**` |
| `seguridad` | Revisión de seguridad, LFPDPPP, NOM-004/024, encabezados HTTP | `next.config.ts`, `src/middleware.ts`, `src/app/(public)/privacidad/**` |
| `qa` | Pruebas unitarias, de RLS y de punta a punta; integración continua | `tests/**`, `e2e/**`, `.github/workflows/**`, configs de pruebas |
| `integraciones` | WhatsApp, PAC para CFDI, pagos, calendarios externos | `src/lib/integrations/**`, `docs/integraciones/**` |
| `seo` | SEO técnico y contenido del directorio | `src/lib/seo/**`, `src/app/robots.ts`, `src/app/sitemap.ts` |
| `revisor` | Puerta de calidad: revisa cada cambio antes del commit. Solo lee. | — |

Si un agente necesita cambiar un archivo de otro, **no lo toca**: escribe una solicitud en su
nota de entrega ("Solicitud a `backend-supabase`: …") y el líder técnico la asigna.

## Flujo de una tarea

```
arquitecto (plan) → especialista(s) (implementan) → qa (pruebas) → seguridad (si toca datos o entrada pública) → revisor → commit
```

1. El líder técnico elige la tarea del tablero y, si es grande, pide un plan al `arquitecto`.
2. Cada especialista cambia el estado a `en curso`, hace su parte y deja su nota de entrega.
3. `qa` agrega o actualiza pruebas.
4. `seguridad` revisa si la tarea toca datos de pacientes, autenticación o rutas públicas.
5. `revisor` aprueba o devuelve con hallazgos. Sin su aprobación no hay commit.
6. El líder técnico hace el commit, marca la tarea `hecha` y avisa al dueño del producto.

## Formato de la nota de entrega

```markdown
# T-XXX · <título> · <agente>

**Estado:** hecha | bloqueada | parcial
**Archivos cambiados:** lista
**Qué hice:** 2 a 5 líneas
**Cómo lo verifiqué:** comandos que corrí y su resultado
**Pendiente / riesgos:** lo que no se resolvió
**Solicitudes a otros agentes:** `agente`: qué necesita
**Preguntas para el dueño del producto:** decisiones, cuentas, llaves o pagos que solo él puede dar
```

## Reglas para todos

- Leer `AGENTS.md` (reglas de diseño y código) antes de empezar. Son obligatorias.
- **El repositorio es público.** Nunca escribir en él cómo explotar una vulnerabilidad, llaves,
  secretos, URLs privadas ni datos de pacientes reales. Los hallazgos de seguridad sensibles se
  reportan solo en el resumen al líder técnico, no en archivos.
- Nada que necesite contraseña, llave de API, inicio de sesión o pago: se anota como pregunta para
  el dueño del producto y la tarea queda `bloqueada`.
- Antes de entregar código: `npx tsc --noEmit`, `npm run lint`, `npm run build` (y `npm test`
  cuando exista).
- Ningún agente hace `git commit` ni `git push`: eso lo hace el líder técnico tras la revisión.
