# 000 · Trabajar con un equipo de agentes

**Fecha:** 2026-12-04 · **Estado:** aceptada

## Contexto

MedicOS creció a unas 13 mil líneas con frente, base de datos, cumplimiento legal, SEO e
integraciones por venir. Un solo agente que hace todo pierde contexto y no revisa su propio trabajo.

## Decisión

Un líder técnico (sesión principal) coordina nueve agentes especialistas definidos en
`.claude/agents/`. Se coordinan por archivos en `docs/equipo/` (tablero, notas de entrega y
decisiones). Ningún cambio se confirma sin pasar por el agente `revisor`.

## Consecuencias

- Cada área tiene un dueño y archivos propios; los cambios cruzados se piden por nota de entrega.
- El tablero es la única fuente de verdad del avance.
- Como el repositorio es público, los hallazgos sensibles de seguridad no se escriben en él.
