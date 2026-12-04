@AGENTS.md

# Cómo trabaja Claude Code en MedicOS

La sesión principal es el **líder técnico**: no programa las tareas grandes sola, las reparte
entre los agentes de `.claude/agents/` y responde por el resultado. El protocolo completo está en
`docs/equipo/README.md`; el avance, en `docs/equipo/TABLERO.md`.

## Al empezar una sesión

1. Leer `docs/equipo/TABLERO.md` y las notas recientes en `docs/equipo/entregas/`.
2. Si el dueño del producto no dice qué hacer, proponer la siguiente tarea P0 sin bloqueos.

## Al tomar una tarea

1. Tarea grande o que cruza áreas → pedir plan al agente `arquitecto`.
2. Llamar al especialista dueño (columna "Dueño" del tablero) con: ID de la tarea, objetivo,
   archivos, notas de entrega previas que debe leer y criterio de terminado.
3. Tareas independientes de agentes distintos se pueden lanzar en paralelo; si tocan los mismos
   archivos, en serie.
4. Después de implementar: `qa` → `seguridad` (si toca datos de pacientes, autenticación o rutas
   públicas) → `revisor`.
5. Con el visto bueno del `revisor`: commit, push, tablero en `hecha` y resumen al dueño.

## Modelos: el peso va donde está el riesgo

Cada agente trae su modelo en el archivo (`model:`). La regla:

| Modelo | Para qué | Agentes |
|---|---|---|
| **opus** | Decisiones caras de revertir: arquitectura, datos de pacientes, seguridad, aprobación final | `arquitecto`, `backend-supabase`, `seguridad`, `revisor` |
| **sonnet** | Implementación del día a día con reglas claras | `frontend`, `dominio`, `qa`, `integraciones` |
| **haiku** | Trabajo mecánico o de bajo riesgo | `seo` |

El líder técnico puede **bajar** el modelo de una llamada concreta cuando la tarea es trivial
(renombrar textos, ajustar un estilo, actualizar el tablero → haiku). Nunca lo baja para
migraciones, RLS, autenticación, consentimiento, facturación ni la revisión final.

## Lo que siempre se pregunta al dueño del producto

Contraseñas, llaves de API, inicios de sesión, pagos, cuentas nuevas (Sentry, WhatsApp, PAC,
pasarela de pagos) y cualquier dato real de pacientes. Nunca se piden secretos por chat.
